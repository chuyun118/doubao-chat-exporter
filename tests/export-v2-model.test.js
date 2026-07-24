const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');

const Model = require('../export-v2-model.js');

test('v2 protocol is explicit and immutable', () => {
  assert.equal(Model.LOG_PROTOCOL, 2);
  assert.equal(Object.isFrozen(Model.SESSION_STATUS), true);
  assert.deepEqual(Model.SESSION_STATUS, [
    'capturing', 'frozen', 'reconciling', 'verified', 'failed', 'cancelled'
  ]);
});

test('sha256Text returns the standard SHA-256 digest', async () => {
  const digest = await Model.sha256Text('abc', webcrypto);
  assert.equal(
    digest,
    'ba7816bf8f01cfea414140de5dae2223' +
      'b00361a396177a9cb410ff61f20015ad'
  );
});

test('occurrences preserve repeated content as distinct evidence', async () => {
  const hash = await Model.sha256Text('same', webcrypto);
  const base = {
    sessionId: 's1',
    batchId: 'b1',
    contentBlobId: `sha256:${hash}`,
    contentSha256: hash,
    contentLength: 4,
    role: 'user'
  };
  const first = Model.createOccurrence({ ...base, occurrenceId: 'o1' });
  const second = Model.createOccurrence({ ...base, occurrenceId: 'o2' });

  assert.notEqual(first.occurrenceId, second.occurrenceId);
  assert.equal(first.contentSha256, second.contentSha256);
  assert.equal(Object.isFrozen(first), true);
});

test('occurrences persist capture order and neighbor evidence for offline replay', () => {
  const occurrence = Model.createOccurrence({
    occurrenceId: 'o1',
    sessionId: 's1',
    batchId: 'b7',
    batchIndex: 7,
    role: 'assistant',
    previousAnchor: 'previous-safe-fingerprint',
    nextAnchor: 'next-safe-fingerprint',
    orderedAnchorIds: ['anchor-a', 'anchor-b'],
    selected: true
  });

  assert.equal(occurrence.batchIndex, 7);
  assert.equal(occurrence.previousAnchor, 'previous-safe-fingerprint');
  assert.equal(occurrence.nextAnchor, 'next-safe-fingerprint');
  assert.deepEqual(occurrence.orderedAnchorIds, ['anchor-a', 'anchor-b']);
  assert.equal(occurrence.selected, true);
});

test('sessions persist recovery and completeness context', () => {
  const session = Model.createSession({
    sessionId: 's1',
    conversationKey: 'conversation-1',
    baselineUserCount: 612,
    captureDirection: 'newest_to_oldest',
    witnessesVerified: true,
    structuredObserved: true
  });

  assert.equal(session.baselineUserCount, 612);
  assert.equal(session.captureDirection, 'newest_to_oldest');
  assert.equal(session.witnessesVerified, true);
  assert.equal(session.structuredObserved, true);
});

test('export tasks and segment sessions preserve immutable handoff metadata', () => {
  const task = Model.createExportTask({
    taskId: 'task-1',
    conversationKey: 'conversation-1',
    sourceTitle: 'Long chat',
    status: 'capturing',
    segmentIds: ['segment-1'],
    activeSegmentId: 'segment-2',
    handoffStatus: 'none',
    boundaryProofs: [{ overlapTurnCount: 5 }]
  });
  const session = Model.createSession({
    sessionId: 'segment-2',
    conversationKey: 'conversation-1',
    taskId: 'task-1',
    segmentIndex: 1,
    segmentStatus: 'capturing',
    completeTurnCount: 600,
    oldestBoundary: { fingerprints: ['old'] },
    newestBoundary: { fingerprints: ['new'] }
  });

  assert.equal(Object.isFrozen(task), true);
  assert.equal(Object.isFrozen(task.segmentIds), true);
  assert.equal(Object.isFrozen(task.boundaryProofs[0]), true);
  assert.deepEqual(task.segmentIds, ['segment-1']);
  assert.equal(session.taskId, 'task-1');
  assert.equal(session.segmentIndex, 1);
  assert.equal(session.segmentStatus, 'capturing');
  assert.equal(session.completeTurnCount, 600);
  assert.deepEqual(session.oldestBoundary, { fingerprints: ['old'] });
});

test('export tasks reject undocumented lifecycle states', () => {
  assert.throws(() => Model.createExportTask({
    taskId: 'task-1', conversationKey: 'c1', status: 'mystery'
  }), { message: 'invalid_task_status' });
});

test('sessions accept only documented resumable capture phases', () => {
  const session = Model.createSession({
    sessionId: 'phase-session', conversationKey: 'chat-1',
    capturePhase: 'locating_checkpoint'
  });
  assert.equal(session.capturePhase, 'locating_checkpoint');
  assert.throws(() => Model.createSession({
    sessionId: 'bad-phase', conversationKey: 'chat-1', capturePhase: 'scrolling'
  }), { message: 'invalid_capture_phase' });
});

test('session and batch constructors reject invalid protocol data', () => {
  assert.throws(() => Model.createSession({ sessionId: '', conversationKey: 'c1' }), {
    message: 'missing_session_id'
  });
  assert.throws(() => Model.createSession({
    sessionId: 's1', conversationKey: 'c1', status: 'complete'
  }), { message: 'invalid_session_status' });
  assert.throws(() => Model.createBatch({
    batchId: 'b1', sessionId: 's1', sourceKind: 'network'
  }), { message: 'invalid_source_kind' });
});

test('safe summaries expose counts and indexes but never IDs or text', () => {
  const summary = Model.safeClassificationSummary({
    verifiedAnchors: [
      { sourceId: 'secret-one', olderIndex: 4, existingIndex: 0 },
      { sourceId: 'secret-two', olderIndex: 9, existingIndex: 5 }
    ],
    reusedSourceIds: new Set(['private-id']),
    status: 'alignable',
    userInsideSegmentCount: 0,
    assistantInsideSegmentCount: 7
  });

  assert.deepEqual(summary, {
    status: 'alignable',
    verifiedAnchorCount: 2,
    reusedSourceIdCount: 1,
    firstAnchorOlderIndex: 4,
    firstAnchorExistingIndex: 0,
    lastAnchorOlderIndex: 9,
    lastAnchorExistingIndex: 5,
    userInsideSegmentCount: 0,
    assistantInsideSegmentCount: 7
  });
  assert.doesNotMatch(JSON.stringify(summary), /secret|private-id/);
});

test('a single safe anchor is not duplicated as a last-anchor range', () => {
  const summary = Model.safeClassificationSummary({
    verifiedAnchors: [{ sourceId: 'secret', olderIndex: 4, existingIndex: 0 }],
    reusedSourceIds: new Set(['private-id'])
  });

  assert.deepEqual(summary, {
    verifiedAnchorCount: 1,
    reusedSourceIdCount: 1,
    firstAnchorOlderIndex: 4,
    firstAnchorExistingIndex: 0
  });
});
