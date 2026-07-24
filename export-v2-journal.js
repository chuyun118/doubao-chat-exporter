(function attachExportV2Journal(root, factory) {
  const model = root.ColaExportV2Model || (
    typeof module !== 'undefined' && module.exports
      ? require('./export-v2-model.js')
      : null
  );
  const api = factory(model);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaExportV2Journal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createExportV2Journal(Model) {
  'use strict';

  if (!Model) throw new Error('v2_model_unavailable');

  const DATABASE_NAME = 'cola-doubao-export-v2';
  const DATABASE_VERSION = 2;
  const STORES = Object.freeze({
    tasks: 'tasks',
    sessions: 'sessions',
    batches: 'batches',
    occurrences: 'occurrences',
    blobs: 'blobs',
    runs: 'runs'
  });

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('indexeddb_request_failed'));
    });
  }

  function transactionComplete(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(
        transaction.error || new Error('indexeddb_transaction_aborted')
      );
      transaction.onerror = () => {};
    });
  }

  function upgrade(db, oldVersion, transaction) {
    if (oldVersion < 1) {
      const sessions = db.createObjectStore(STORES.sessions, { keyPath: 'sessionId' });
      sessions.createIndex('updatedAt', 'updatedAt');
      const batches = db.createObjectStore(STORES.batches, { keyPath: 'batchId' });
      batches.createIndex('sessionId', 'sessionId');
      const occurrences = db.createObjectStore(STORES.occurrences, { keyPath: 'occurrenceId' });
      occurrences.createIndex('sessionId', 'sessionId');
      occurrences.createIndex('batchId', 'batchId');
      db.createObjectStore(STORES.blobs, { keyPath: 'contentBlobId' });
      const runs = db.createObjectStore(STORES.runs, { keyPath: 'runId' });
      runs.createIndex('sessionId', 'sessionId');
    }
    if (oldVersion < 2) {
      const tasks = db.createObjectStore(STORES.tasks, { keyPath: 'taskId' });
      tasks.createIndex('updatedAt', 'updatedAt');
      const sessions = transaction.objectStore(STORES.sessions);
      if (!sessions.indexNames.contains('taskId')) sessions.createIndex('taskId', 'taskId');
    }
  }

  function createJournal(options = {}) {
    const indexedDB = options.indexedDB;
    const cryptoApi = options.cryptoApi || globalThis.crypto;
    const clock = options.clock || (() => Date.now());
    const databaseName = String(options.databaseName || DATABASE_NAME);
    if (!indexedDB?.open) throw new Error('indexeddb_unavailable');
    let openPromise = null;

    function open() {
      if (openPromise) return openPromise;
      openPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, DATABASE_VERSION);
        request.onupgradeneeded = event => {
          upgrade(request.result, event.oldVersion, request.transaction);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('indexeddb_open_failed'));
        request.onblocked = () => reject(new Error('indexeddb_open_blocked'));
      });
      return openPromise;
    }

    async function createSession(input = {}) {
      const db = await open();
      const now = Number(clock());
      const session = Model.createSession({
        ...input,
        startedAt: input.startedAt ?? now,
        updatedAt: input.updatedAt ?? now
      });
      const storeNames = input.taskId
        ? [STORES.sessions, STORES.tasks]
        : [STORES.sessions];
      const transaction = db.transaction(storeNames, 'readwrite');
      const completion = transactionComplete(transaction);
      if (input.taskId) {
        const tasks = transaction.objectStore(STORES.tasks);
        const task = await requestResult(tasks.get(String(input.taskId)));
        if (!task) {
          transaction.abort();
          try { await completion; } catch (_error) { throw new Error('task_not_found'); }
        }
        if (task.activeSegmentId) {
          transaction.abort();
          try { await completion; } catch (_error) { throw new Error('task_has_active_segment'); }
        }
        tasks.put(Model.createExportTask({
          ...task,
          status: 'capturing',
          activeSegmentId: session.sessionId,
          updatedAt: now
        }));
      }
      transaction.objectStore(STORES.sessions).add(session);
      await completion;
      return session;
    }

    async function createTask(input = {}) {
      const db = await open();
      const now = Number(clock());
      const task = Model.createExportTask({
        ...input,
        startedAt: input.startedAt ?? now,
        updatedAt: input.updatedAt ?? now
      });
      const transaction = db.transaction(STORES.tasks, 'readwrite');
      const completion = transactionComplete(transaction);
      transaction.objectStore(STORES.tasks).add(task);
      await completion;
      return task;
    }

    async function loadTask(taskId) {
      const db = await open();
      const transaction = db.transaction(STORES.tasks, 'readonly');
      const task = await requestResult(
        transaction.objectStore(STORES.tasks).get(String(taskId || ''))
      );
      if (!task) throw new Error('task_not_found');
      return task;
    }

    async function listTasks() {
      const db = await open();
      const transaction = db.transaction([STORES.tasks, STORES.sessions], 'readonly');
      const tasks = await requestResult(transaction.objectStore(STORES.tasks).getAll());
      const sessions = await requestResult(transaction.objectStore(STORES.sessions).getAll());
      const sessionById = new Map(sessions.map(session => [session.sessionId, session]));
      return tasks.map(task => {
        const segmentIds = Array.from(new Set([
          ...Array.from(task.segmentIds || []),
          ...(task.activeSegmentId ? [task.activeSegmentId] : [])
        ]));
        const segments = segmentIds.flatMap(sessionId => {
          const session = sessionById.get(sessionId);
          if (!session) return [];
          return [Object.freeze({
            sessionId: session.sessionId,
            segmentIndex: Number(session.segmentIndex || 0),
            segmentStatus: String(session.segmentStatus || 'capturing'),
            segmentStopReason: session.segmentStopReason || null,
            completeTurnCount: Number(session.completeTurnCount || 0),
            capturePhase: session.capturePhase || null,
            topConfirmationPending: Object.freeze({
              ...(session.topConfirmationPending || {})
            })
          })];
        }).sort((left, right) => left.segmentIndex - right.segmentIndex);
        return Object.freeze({
          taskId: task.taskId,
          conversationKey: task.conversationKey,
          sourceTitle: task.sourceTitle,
          status: task.status,
          handoffStatus: task.handoffStatus,
          activeSegmentId: task.activeSegmentId,
          segmentIds: Object.freeze(Array.from(task.segmentIds || [])),
          segments: Object.freeze(segments),
          segmentCount: Array.from(task.segmentIds || []).length,
          updatedAt: task.updatedAt
        });
      }).sort((left, right) => (
        right.updatedAt - left.updatedAt || left.taskId.localeCompare(right.taskId)
      ));
    }

    async function closeSegment(sessionId, input = {}) {
      const id = String(sessionId || '');
      const db = await open();
      const transaction = db.transaction([STORES.sessions, STORES.tasks], 'readwrite');
      const completion = transactionComplete(transaction);
      const sessions = transaction.objectStore(STORES.sessions);
      const tasks = transaction.objectStore(STORES.tasks);
      const current = await requestResult(sessions.get(id));
      if (!current) {
        transaction.abort();
        try { await completion; } catch (_error) { throw new Error('session_not_found'); }
      }
      if (current.segmentStatus === 'complete') {
        transaction.abort();
        try { await completion; } catch (_error) { throw new Error('segment_already_closed'); }
      }
      if (!current.taskId) {
        transaction.abort();
        try { await completion; } catch (_error) { throw new Error('segment_task_missing'); }
      }
      const task = await requestResult(tasks.get(current.taskId));
      if (!task) {
        transaction.abort();
        try { await completion; } catch (_error) { throw new Error('task_not_found'); }
      }
      if (task.activeSegmentId !== id) {
        transaction.abort();
        try { await completion; } catch (_error) { throw new Error('segment_not_active'); }
      }
      const now = Number(clock());
      const session = Model.createSession({
        ...current,
        updatedAt: now,
        segmentStatus: 'complete',
        segmentStopReason: input.segmentStopReason,
        completeTurnCount: input.completeTurnCount,
        oldestBoundary: input.oldestBoundary,
        newestBoundary: input.newestBoundary
      });
      const segmentIds = Array.from(task.segmentIds || []);
      if (!segmentIds.includes(id)) segmentIds.push(id);
      const updatedTask = Model.createExportTask({
        ...task,
        status: input.taskStatus || 'ready_for_next_segment',
        handoffStatus: input.handoffStatus || task.handoffStatus,
        activeSegmentId: null,
        segmentIds,
        updatedAt: now
      });
      sessions.put(session);
      tasks.put(updatedTask);
      await completion;
      return Object.freeze({ session, task: updatedTask });
    }

    async function replaceTaskSegment(taskId, input = {}) {
      const id = String(taskId || '');
      const replacementId = String(input.replacementSessionId || '');
      const segmentIndex = Number(input.segmentIndex);
      const db = await open();
      const transaction = db.transaction([STORES.tasks, STORES.sessions], 'readwrite');
      const completion = transactionComplete(transaction);
      const tasks = transaction.objectStore(STORES.tasks);
      const task = await requestResult(tasks.get(id));
      const replacement = await requestResult(
        transaction.objectStore(STORES.sessions).get(replacementId)
      );
      if (!task || !replacement) {
        transaction.abort();
        try { await completion; } catch (_error) {
          throw new Error(task ? 'replacement_segment_not_found' : 'task_not_found');
        }
      }
      if (replacement.taskId !== id) {
        transaction.abort();
        try { await completion; } catch (_error) { throw new Error('segment_task_mismatch'); }
      }
      const segmentIds = Array.from(task.segmentIds || []);
      if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= segmentIds.length) {
        transaction.abort();
        try { await completion; } catch (_error) { throw new Error('invalid_segment_index'); }
      }
      segmentIds[segmentIndex] = replacementId;
      const updated = Model.createExportTask({
        ...task,
        segmentIds,
        updatedAt: Number(clock())
      });
      tasks.put(updated);
      await completion;
      return updated;
    }

    async function loadSession(sessionId) {
      const db = await open();
      const transaction = db.transaction(STORES.sessions, 'readonly');
      const session = await requestResult(
        transaction.objectStore(STORES.sessions).get(String(sessionId || ''))
      );
      if (!session) throw new Error('session_not_found');
      return session;
    }

    async function freezeSession(sessionId, evidence = {}) {
      const id = String(sessionId || '');
      const db = await open();
      const transaction = db.transaction(STORES.sessions, 'readwrite');
      const completion = transactionComplete(transaction);
      const sessions = transaction.objectStore(STORES.sessions);
      const current = await requestResult(sessions.get(id));
      if (!current) {
        transaction.abort();
        try {
          await completion;
        } catch (_error) {
          throw new Error('session_not_found');
        }
      }
      const now = Number(clock());
      const frozen = Model.createSession({
        ...current,
        ...evidence,
        status: 'frozen',
        updatedAt: now,
        frozenAt: now,
        topConfirmationPending: {},
        capturePhase: null
      });
      sessions.put(frozen);
      await completion;
      return frozen;
    }

    async function reopenSession(sessionId, input = {}) {
      const id = String(sessionId || '');
      const reasonCode = String(input.reasonCode || '');
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(reasonCode)) {
        throw new Error('invalid_reopen_reason');
      }
      const db = await open();
      const transaction = db.transaction(STORES.sessions, 'readwrite');
      const completion = transactionComplete(transaction);
      const sessions = transaction.objectStore(STORES.sessions);
      const current = await requestResult(sessions.get(id));
      if (!current || current.status !== 'frozen') {
        transaction.abort();
        try {
          await completion;
        } catch (_error) {
          throw new Error(current ? 'session_not_frozen' : 'session_not_found');
        }
      }
      const reopened = Model.createSession({
        ...current,
        status: 'capturing',
        updatedAt: Number(clock()),
        frozenAt: null,
        topEvidence: {},
        topConfirmationPending: {},
        capturePhase: 'locating_checkpoint',
        reopenReasonCode: reasonCode
      });
      sessions.put(reopened);
      await completion;
      return reopened;
    }

    async function markTopPending(sessionId, input = {}) {
      const id = String(sessionId || '');
      if (input.kind !== 'dom_top_requires_confirmation') {
        throw new Error('invalid_top_pending_kind');
      }
      const db = await open();
      const transaction = db.transaction(STORES.sessions, 'readwrite');
      const completion = transactionComplete(transaction);
      const sessions = transaction.objectStore(STORES.sessions);
      const current = await requestResult(sessions.get(id));
      if (!current || current.status !== 'capturing') {
        transaction.abort();
        try {
          await completion;
        } catch (_error) {
          throw new Error(current ? 'session_not_capturing' : 'session_not_found');
        }
      }
      const pending = Model.createSession({
        ...current,
        updatedAt: Number(clock()),
        topConfirmationPending: {
          kind: input.kind,
          batchIndex: Math.max(0, Number(input.batchIndex || 0)),
          observedAt: Number(clock())
        },
        capturePhase: 'awaiting_top_confirmation'
      });
      sessions.put(pending);
      await completion;
      return pending;
    }

    async function setCapturePhase(sessionId, input = {}) {
      const id = String(sessionId || '');
      const phase = input.capturePhase == null ? null : String(input.capturePhase);
      const db = await open();
      const transaction = db.transaction(STORES.sessions, 'readwrite');
      const completion = transactionComplete(transaction);
      const sessions = transaction.objectStore(STORES.sessions);
      const current = await requestResult(sessions.get(id));
      if (!current || current.status !== 'capturing') {
        transaction.abort();
        try {
          await completion;
        } catch (_error) {
          throw new Error(current ? 'session_not_capturing' : 'session_not_found');
        }
      }
      const updated = Model.createSession({
        ...current,
        capturePhase: phase,
        updatedAt: Number(clock())
      });
      sessions.put(updated);
      await completion;
      return updated;
    }

    async function prepareBatch(sessionId, payload = {}) {
      const batchInput = payload.batch || {};
      const occurrences = [];
      const blobs = new Map();
      for (const [index, input] of Array.from(payload.occurrences || []).entries()) {
        const normalizedMarkdown = String(input.contentMarkdown || '').replace(/\r\n?/g, '\n');
        const sha256 = await Model.sha256Text(normalizedMarkdown, cryptoApi);
        const length = normalizedMarkdown.length;
        const contentBlobId = `sha256:${sha256}:${length}`;
        blobs.set(contentBlobId, Object.freeze({
          contentBlobId,
          sha256,
          length,
          normalizedMarkdown
        }));
        occurrences.push(Model.createOccurrence({
          ...input,
          sessionId,
          batchId: batchInput.batchId,
          sourceKind: batchInput.sourceKind,
          contentBlobId,
          contentSha256: sha256,
          contentLength: length,
          batchIndex: batchInput.batchIndex,
          positionInBatch: input.positionInBatch ?? index
        }));
      }
      const batch = Model.createBatch({
        ...batchInput,
        sessionId,
        occurrenceCount: occurrences.length,
        capturedAt: batchInput.capturedAt ?? Number(clock())
      });
      return { batch, occurrences, blobs: Array.from(blobs.values()) };
    }

    async function appendBatch(sessionId, payload = {}) {
      const id = String(sessionId || '');
      const prepared = await prepareBatch(id, payload);
      const db = await open();
      const transaction = db.transaction([
        STORES.sessions,
        STORES.batches,
        STORES.occurrences,
        STORES.blobs
      ], 'readwrite');
      const completion = transactionComplete(transaction);
      const sessions = transaction.objectStore(STORES.sessions);
      const current = await requestResult(sessions.get(id));
      if (!current) {
        transaction.abort();
        await completion;
      }
      if (current.status !== 'capturing') {
        transaction.abort();
        try {
          await completion;
        } catch (_error) {
          throw new Error('session_not_capturing');
        }
      }
      const blobs = transaction.objectStore(STORES.blobs);
      const occurrences = transaction.objectStore(STORES.occurrences);
      prepared.blobs.forEach(blob => blobs.put(blob));
      prepared.occurrences.forEach(occurrence => occurrences.add(occurrence));
      transaction.objectStore(STORES.batches).add(prepared.batch);
      sessions.put({
        ...current,
        updatedAt: Number(clock()),
        lastCommittedCursor: Object.freeze({ ...(payload.cursor || {}) })
      });
      await completion;
      return prepared.batch;
    }

    async function loadEvidence(sessionId) {
      const id = String(sessionId || '');
      const db = await open();
      const transaction = db.transaction([
        STORES.sessions,
        STORES.batches,
        STORES.occurrences,
        STORES.blobs,
        STORES.runs
      ], 'readonly');
      const sessions = transaction.objectStore(STORES.sessions);
      const session = await requestResult(sessions.get(id));
      if (!session) throw new Error('session_not_found');
      const batches = await requestResult(
        transaction.objectStore(STORES.batches).index('sessionId').getAll(id)
      );
      const occurrences = await requestResult(
        transaction.objectStore(STORES.occurrences).index('sessionId').getAll(id)
      );
      const blobIds = new Set(occurrences.map(item => item.contentBlobId).filter(Boolean));
      const allBlobs = await requestResult(transaction.objectStore(STORES.blobs).getAll());
      const runs = await requestResult(
        transaction.objectStore(STORES.runs).index('sessionId').getAll(id)
      );
      return {
        session,
        batches: batches.sort((left, right) => left.batchIndex - right.batchIndex),
        occurrences: occurrences.sort((left, right) => (
          left.batchId.localeCompare(right.batchId) ||
          left.positionInBatch - right.positionInBatch
        )),
        blobs: allBlobs.filter(blob => blobIds.has(blob.contentBlobId)),
        runs: runs.sort((left, right) => (
          Number(left.startedAt || 0) - Number(right.startedAt || 0) ||
          String(left.runId).localeCompare(String(right.runId))
        ))
      };
    }

    async function recordRun(sessionId, input = {}) {
      const id = String(sessionId || '');
      const runId = String(input.runId || '');
      if (!runId) throw new Error('missing_run_id');
      await loadSession(id);
      const now = Number(clock());
      const run = Object.freeze({
        ...input,
        runId,
        sessionId: id,
        startedAt: Number(input.startedAt ?? now),
        completedAt: input.completedAt == null ? now : Number(input.completedAt),
        blockingReasonCodes: Object.freeze(
          Array.from(input.blockingReasonCodes || [], code => String(code))
        )
      });
      const db = await open();
      const transaction = db.transaction(STORES.runs, 'readwrite');
      const completion = transactionComplete(transaction);
      transaction.objectStore(STORES.runs).add(run);
      await completion;
      return run;
    }

    async function listSessions() {
      const db = await open();
      const transaction = db.transaction([
        STORES.sessions,
        STORES.batches,
        STORES.occurrences,
        STORES.blobs,
        STORES.runs
      ], 'readonly');
      const sessions = await requestResult(transaction.objectStore(STORES.sessions).getAll());
      const batches = await requestResult(transaction.objectStore(STORES.batches).getAll());
      const occurrences = await requestResult(
        transaction.objectStore(STORES.occurrences).getAll()
      );
      const blobs = await requestResult(transaction.objectStore(STORES.blobs).getAll());
      const runs = await requestResult(transaction.objectStore(STORES.runs).getAll());
      const blobById = new Map(blobs.map(blob => [blob.contentBlobId, blob]));
      return sessions.map(session => {
        const sessionBatches = batches.filter(batch => batch.sessionId === session.sessionId);
        const sessionOccurrences = occurrences.filter(
          occurrence => occurrence.sessionId === session.sessionId
        );
        const blobIds = new Set(
          sessionOccurrences.map(occurrence => occurrence.contentBlobId).filter(Boolean)
        );
        const latestRun = runs.filter(run => run.sessionId === session.sessionId)
          .sort((left, right) => (
            Number(right.startedAt || 0) - Number(left.startedAt || 0) ||
            String(right.runId).localeCompare(String(left.runId))
          ))[0] || null;
        const byteEstimate = JSON.stringify(session).length +
          JSON.stringify(sessionBatches).length +
          JSON.stringify(sessionOccurrences).length +
          Array.from(blobIds).reduce((total, blobId) => (
            total + JSON.stringify(blobById.get(blobId) || '').length
          ), 0);
        return Object.freeze({
          sessionId: session.sessionId,
          sourceTitle: session.sourceTitle,
          status: session.status,
          capturePhase: session.capturePhase || null,
          startedAt: session.startedAt,
          updatedAt: session.updatedAt,
          batchCount: sessionBatches.length,
          occurrenceCount: sessionOccurrences.length,
          byteEstimate: Math.max(0, Math.round(byteEstimate)),
          latestRunStatus: latestRun?.status || null,
          blockingReasonCodes: Object.freeze(
            Array.from(latestRun?.blockingReasonCodes || [], code => String(code))
          ),
          sequenceHash: latestRun?.sequenceHash || null,
          latestAudit: latestRun?.audit || null,
          topConfirmationPending: session.topConfirmationPending || {}
        });
      }).sort((left, right) => (
        right.updatedAt - left.updatedAt || left.sessionId.localeCompare(right.sessionId)
      ));
    }

    async function deleteSession(sessionId) {
      const id = String(sessionId || '');
      const db = await open();
      const transaction = db.transaction([
        STORES.sessions,
        STORES.batches,
        STORES.occurrences,
        STORES.blobs,
        STORES.runs
      ], 'readwrite');
      const completion = transactionComplete(transaction);
      const sessions = transaction.objectStore(STORES.sessions);
      const current = await requestResult(sessions.get(id));
      if (!current) {
        transaction.abort();
        try {
          await completion;
        } catch (_error) {
          throw new Error('session_not_found');
        }
      }
      const batchesStore = transaction.objectStore(STORES.batches);
      const occurrencesStore = transaction.objectStore(STORES.occurrences);
      const runsStore = transaction.objectStore(STORES.runs);
      const selectedBatches = await requestResult(batchesStore.index('sessionId').getAll(id));
      const selectedOccurrences = await requestResult(
        occurrencesStore.index('sessionId').getAll(id)
      );
      const selectedRuns = await requestResult(runsStore.index('sessionId').getAll(id));
      const allOccurrences = await requestResult(occurrencesStore.getAll());
      const stillReferencedBlobIds = new Set(
        allOccurrences
          .filter(occurrence => occurrence.sessionId !== id)
          .map(occurrence => occurrence.contentBlobId)
          .filter(Boolean)
      );
      selectedBatches.forEach(batch => batchesStore.delete(batch.batchId));
      selectedOccurrences.forEach(occurrence => {
        occurrencesStore.delete(occurrence.occurrenceId);
        if (
          occurrence.contentBlobId &&
          !stillReferencedBlobIds.has(occurrence.contentBlobId)
        ) {
          transaction.objectStore(STORES.blobs).delete(occurrence.contentBlobId);
        }
      });
      selectedRuns.forEach(run => runsStore.delete(run.runId));
      sessions.delete(id);
      await completion;
    }

    return Object.freeze({
      open,
      createTask,
      loadTask,
      listTasks,
      createSession,
      closeSegment,
      replaceTaskSegment,
      appendBatch,
      freezeSession,
      reopenSession,
      markTopPending,
      setCapturePhase,
      loadSession,
      loadEvidence,
      recordRun,
      listSessions,
      deleteSession
    });
  }

  return Object.freeze({ DATABASE_NAME, DATABASE_VERSION, STORES, createJournal });
});
