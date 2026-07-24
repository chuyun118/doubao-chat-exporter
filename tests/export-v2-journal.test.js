const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');

const Journal = require('../export-v2-journal.js');

function createJournal(indexedDB = new IDBFactory()) {
  return Journal.createJournal({
    indexedDB,
    IDBKeyRange,
    cryptoApi: webcrypto,
    clock: () => 1720000000000
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => {};
  });
}

test('tasks own one active segment and close it atomically', async () => {
  const journal = createJournal();
  await journal.createTask({ taskId: 'task-1', conversationKey: 'chat-1' });
  await journal.createSession({
    sessionId: 'segment-1', conversationKey: 'chat-1',
    taskId: 'task-1', segmentIndex: 0, segmentStatus: 'capturing'
  });
  assert.equal((await journal.loadTask('task-1')).activeSegmentId, 'segment-1');

  await journal.freezeSession('segment-1', { topEvidence: { proven: true } });
  const result = await journal.closeSegment('segment-1', {
    segmentStopReason: 'turn_limit',
    completeTurnCount: 600,
    oldestBoundary: { fingerprints: ['older'] },
    newestBoundary: { fingerprints: ['newer'] },
    taskStatus: 'ready_for_next_segment'
  });

  assert.equal(result.session.segmentStatus, 'complete');
  assert.equal(result.session.completeTurnCount, 600);
  assert.deepEqual(result.task.segmentIds, ['segment-1']);
  assert.equal(result.task.activeSegmentId, null);
  assert.equal(result.task.status, 'ready_for_next_segment');
  await assert.rejects(journal.closeSegment('segment-1', {}), {
    message: 'segment_already_closed'
  });
});

test('replaceTaskSegment changes the task chain without deleting old evidence', async () => {
  const journal = createJournal();
  await journal.createTask({ taskId: 'task-1', conversationKey: 'chat-1' });
  await journal.createSession({
    sessionId: 'old-segment', conversationKey: 'chat-1', taskId: 'task-1'
  });
  await journal.freezeSession('old-segment');
  await journal.closeSegment('old-segment', { completeTurnCount: 5 });
  await journal.createSession({
    sessionId: 'replacement', conversationKey: 'chat-1', taskId: 'task-1', segmentIndex: 0
  });
  const task = await journal.replaceTaskSegment('task-1', {
    segmentIndex: 0, replacementSessionId: 'replacement'
  });

  assert.deepEqual(task.segmentIds, ['replacement']);
  assert.equal((await journal.loadSession('old-segment')).sessionId, 'old-segment');
  const summary = (await journal.listTasks())[0];
  assert.equal(summary.segmentCount, 1);
  assert.deepEqual(summary.segments, [{
    sessionId: 'replacement',
    segmentIndex: 0,
    segmentStatus: 'capturing',
    segmentStopReason: null,
    completeTurnCount: 0,
    capturePhase: null,
    topConfirmationPending: {}
  }]);
});

test('database version 2 migrates legacy protocol-2 sessions without data loss', async () => {
  const indexedDB = new IDBFactory();
  const openRequest = indexedDB.open(Journal.DATABASE_NAME, 1);
  openRequest.onupgradeneeded = () => {
    const db = openRequest.result;
    const sessions = db.createObjectStore('sessions', { keyPath: 'sessionId' });
    sessions.createIndex('updatedAt', 'updatedAt');
    const batches = db.createObjectStore('batches', { keyPath: 'batchId' });
    batches.createIndex('sessionId', 'sessionId');
    const occurrences = db.createObjectStore('occurrences', { keyPath: 'occurrenceId' });
    occurrences.createIndex('sessionId', 'sessionId');
    occurrences.createIndex('batchId', 'batchId');
    db.createObjectStore('blobs', { keyPath: 'contentBlobId' });
    const runs = db.createObjectStore('runs', { keyPath: 'runId' });
    runs.createIndex('sessionId', 'sessionId');
  };
  const db = await requestResult(openRequest);
  const transaction = db.transaction('sessions', 'readwrite');
  transaction.objectStore('sessions').add({
    sessionId: 'legacy', conversationKey: 'chat-1', schemaVersion: 2,
    status: 'frozen', updatedAt: 1
  });
  await transactionComplete(transaction);
  db.close();

  const journal = createJournal(indexedDB);
  assert.equal((await journal.loadSession('legacy')).sessionId, 'legacy');
  await journal.createTask({ taskId: 'task-1', conversationKey: 'chat-1' });
  assert.equal((await journal.loadTask('task-1')).taskId, 'task-1');
});

test('appendBatch commits blobs, occurrences, batch, and cursor atomically', async () => {
  const journal = createJournal();
  await journal.createSession({
    sessionId: 's1',
    conversationKey: 'c1',
    sourceUrl: 'https://www.doubao.com/chat/1'
  });

  await journal.appendBatch('s1', {
    batch: { batchId: 'b1', batchIndex: 0, sourceKind: 'dom' },
    occurrences: [
      { occurrenceId: 'o1', role: 'user', contentMarkdown: 'hello' },
      { occurrenceId: 'o2', role: 'user', contentMarkdown: 'hello' }
    ],
    cursor: { batchIndex: 0, scrollTop: 100 }
  });

  const evidence = await journal.loadEvidence('s1');
  assert.equal(evidence.batches.length, 1);
  assert.equal(evidence.occurrences.length, 2);
  assert.equal(evidence.blobs.length, 1);
  assert.equal(evidence.session.lastCommittedCursor.batchIndex, 0);
  assert.notEqual(evidence.occurrences[0].occurrenceId, evidence.occurrences[1].occurrenceId);
  assert.equal(
    evidence.occurrences[0].contentBlobId,
    evidence.occurrences[1].contentBlobId
  );
});

test('a failed append does not advance the cursor or partially commit evidence', async () => {
  const journal = createJournal();
  await journal.createSession({ sessionId: 's1', conversationKey: 'c1' });
  await journal.appendBatch('s1', {
    batch: { batchId: 'b1', batchIndex: 0, sourceKind: 'dom' },
    occurrences: [{ occurrenceId: 'o1', role: 'user', contentMarkdown: 'good' }],
    cursor: { batchIndex: 0 }
  });

  await assert.rejects(journal.appendBatch('s1', {
    batch: { batchId: 'broken', batchIndex: 1, sourceKind: 'dom' },
    occurrences: [{ occurrenceId: '', role: 'user', contentMarkdown: 'bad' }],
    cursor: { batchIndex: 1 }
  }), { message: 'missing_occurrence_id' });

  const evidence = await journal.loadEvidence('s1');
  assert.equal(evidence.session.lastCommittedCursor.batchIndex, 0);
  assert.deepEqual(evidence.batches.map(batch => batch.batchId), ['b1']);
  assert.deepEqual(evidence.occurrences.map(item => item.occurrenceId), ['o1']);
  assert.equal(evidence.blobs.length, 1);
});

test('line ending normalization reuses only the blob and preserves occurrences', async () => {
  const journal = createJournal();
  await journal.createSession({ sessionId: 's1', conversationKey: 'c1' });
  await journal.appendBatch('s1', {
    batch: { batchId: 'b1', batchIndex: 0, sourceKind: 'dom' },
    occurrences: [
      { occurrenceId: 'o1', role: 'user', contentMarkdown: 'hello\r\nworld' },
      { occurrenceId: 'o2', role: 'user', contentMarkdown: 'hello\nworld' }
    ],
    cursor: { batchIndex: 0 }
  });

  const evidence = await journal.loadEvidence('s1');
  assert.equal(evidence.occurrences.length, 2);
  assert.equal(evidence.blobs.length, 1);
  assert.equal(evidence.blobs[0].normalizedMarkdown, 'hello\nworld');
});

test('journals persist when a new journal instance reopens the database', async () => {
  const indexedDB = new IDBFactory();
  const first = createJournal(indexedDB);
  await first.createSession({ sessionId: 's1', conversationKey: 'c1' });
  await first.appendBatch('s1', {
    batch: { batchId: 'b1', batchIndex: 0, sourceKind: 'dom' },
    occurrences: [{ occurrenceId: 'o1', role: 'assistant', contentMarkdown: 'saved' }],
    cursor: { batchIndex: 0 }
  });

  const reopened = createJournal(indexedDB);
  const evidence = await reopened.loadEvidence('s1');
  assert.equal(evidence.occurrences[0].role, 'assistant');
  assert.equal(evidence.blobs[0].normalizedMarkdown, 'saved');
});

test('freeze and reconciliation runs remain auditable', async () => {
  const journal = createJournal();
  await journal.createSession({ sessionId: 's1', conversationKey: 'c1' });
  await journal.freezeSession('s1', {
    topEvidence: { kind: 'stable_top' },
    bottomEvidence: { kind: 'confirmed_bottom' }
  });
  await journal.recordRun('s1', {
    runId: 'r1',
    reconcilerVersion: '2.0-test',
    status: 'failed',
    blockingReasonCodes: ['top_unproven']
  });

  const evidence = await journal.loadEvidence('s1');
  assert.equal(evidence.session.status, 'frozen');
  assert.equal(evidence.session.topEvidence.kind, 'stable_top');
  assert.deepEqual(evidence.runs[0].blockingReasonCodes, ['top_unproven']);
});

test('reopen false top preserves evidence and runs while clearing top certification', async () => {
  const journal = createJournal();
  await journal.createSession({ sessionId: 's1', conversationKey: 'c1' });
  await journal.appendBatch('s1', {
    batch: { batchId: 'b1', batchIndex: 1346, sourceKind: 'dom' },
    occurrences: [{
      occurrenceId: 'o1', role: 'assistant', contentMarkdown: 'saved fragment'
    }],
    cursor: { batchIndex: 1346, scrollTop: 0, oldestFingerprint: 'oldest-hash' }
  });
  await journal.freezeSession('s1', {
    topEvidence: { kind: 'stable_dom_top', proven: true }
  });
  await journal.recordRun('s1', {
    runId: 'verified-run', status: 'verified', blockingReasonCodes: []
  });

  const reopened = await journal.reopenSession('s1', {
    reasonCode: 'false_dom_top_after_page_freeze'
  });
  const evidence = await journal.loadEvidence('s1');

  assert.equal(reopened.status, 'capturing');
  assert.equal(reopened.frozenAt, null);
  assert.deepEqual(reopened.topEvidence, {});
  assert.equal(reopened.reopenReasonCode, 'false_dom_top_after_page_freeze');
  assert.equal(reopened.lastCommittedCursor.batchIndex, 1346);
  assert.equal(evidence.batches.length, 1);
  assert.equal(evidence.occurrences.length, 1);
  assert.equal(evidence.blobs[0].normalizedMarkdown, 'saved fragment');
  assert.equal(evidence.runs[0].status, 'verified');
});

test('top confirmation pending is persisted without freezing or deleting evidence', async () => {
  const journal = createJournal();
  await journal.createSession({ sessionId: 'pending-top', conversationKey: 'chat-1' });
  await journal.appendBatch('pending-top', {
    batch: { batchId: 'pending-b0', batchIndex: 0, sourceKind: 'dom' },
    occurrences: [{
      occurrenceId: 'pending-o0', role: 'user', contentMarkdown: 'pending evidence'
    }],
    cursor: { batchIndex: 0 }
  });

  const pending = await journal.markTopPending('pending-top', {
    kind: 'dom_top_requires_confirmation', batchIndex: 0
  });
  const evidence = await journal.loadEvidence('pending-top');

  assert.equal(pending.status, 'capturing');
  assert.equal(pending.topConfirmationPending.kind, 'dom_top_requires_confirmation');
  assert.equal(evidence.batches.length, 1);
  assert.equal(evidence.occurrences.length, 1);
});

test('capture phase updates atomically without changing raw evidence', async () => {
  const journal = createJournal();
  await journal.createSession({ sessionId: 'phase-journal', conversationKey: 'chat-1' });
  await journal.appendBatch('phase-journal', {
    batch: { batchId: 'phase-b0', batchIndex: 0, sourceKind: 'dom' },
    occurrences: [{ occurrenceId: 'phase-o0', role: 'user', contentMarkdown: 'q' }],
    cursor: { batchIndex: 0 }
  });

  const updated = await journal.setCapturePhase('phase-journal', {
    capturePhase: 'capturing_gap'
  });
  const evidence = await journal.loadEvidence('phase-journal');

  assert.equal(updated.capturePhase, 'capturing_gap');
  assert.equal(evidence.batches.length, 1);
  assert.equal(evidence.occurrences.length, 1);
});

test('listSessions includes failed journals and bounded storage estimates', async () => {
  const journal = createJournal();
  await journal.createSession({
    sessionId: 'failed-session',
    conversationKey: 'c1',
    sourceTitle: 'Long chat',
    status: 'failed'
  });

  const sessions = await journal.listSessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].sessionId, 'failed-session');
  assert.equal(sessions[0].status, 'failed');
  assert.equal(sessions[0].batchCount, 0);
  assert.equal(sessions[0].occurrenceCount, 0);
  assert.equal(Number.isSafeInteger(sessions[0].byteEstimate), true);
  assert.equal(sessions[0].byteEstimate > 0, true);
});

test('listSessions exposes only the latest run status and safe blocking codes', async () => {
  const journal = createJournal();
  await journal.createSession({ sessionId: 's1', conversationKey: 'c1' });
  await journal.freezeSession('s1', {
    topEvidence: { proven: true }, bottomEvidence: { proven: true }
  });
  await journal.recordRun('s1', {
    runId: 'r1', startedAt: 1, status: 'failed',
    blockingReasonCodes: ['coverage_gap']
  });
  await journal.recordRun('s1', {
    runId: 'r2', startedAt: 2, status: 'verified',
    blockingReasonCodes: [], sequenceHash: 'safe-hash',
    audit: { coverage: { uniquePath: true, undisposedOccurrenceCount: 0 } }
  });

  const [summary] = await journal.listSessions();
  assert.equal(summary.status, 'frozen');
  assert.equal(summary.latestRunStatus, 'verified');
  assert.deepEqual(summary.blockingReasonCodes, []);
  assert.equal(summary.sequenceHash, 'safe-hash');
  assert.deepEqual(summary.latestAudit, {
    coverage: { uniquePath: true, undisposedOccurrenceCount: 0 }
  });
});

test('deleteSession cascades only the selected journal and preserves shared blobs', async () => {
  const journal = createJournal();
  for (const sessionId of ['s1', 's2']) {
    await journal.createSession({ sessionId, conversationKey: sessionId });
    await journal.appendBatch(sessionId, {
      batch: { batchId: `b-${sessionId}`, batchIndex: 0, sourceKind: 'dom' },
      occurrences: [{
        occurrenceId: `o-${sessionId}`,
        role: 'user',
        contentMarkdown: 'shared body'
      }],
      cursor: { batchIndex: 0 }
    });
  }

  await journal.deleteSession('s1');
  await assert.rejects(journal.loadSession('s1'), { message: 'session_not_found' });
  const remaining = await journal.loadEvidence('s2');
  assert.equal(remaining.occurrences.length, 1);
  assert.equal(remaining.blobs[0].normalizedMarkdown, 'shared body');
  assert.deepEqual((await journal.listSessions()).map(item => item.sessionId), ['s2']);
});
