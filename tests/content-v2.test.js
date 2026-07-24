const test = require('node:test');
const assert = require('node:assert/strict');

const ContentV2 = require('../content-v2.js');
const StateMachine = require('../capture-state-machine.js');

function createFakeJournal(initialEvidence = null) {
  const calls = [];
  let session = initialEvidence?.session || null;
  const batches = initialEvidence?.batches?.slice() || [];
  const occurrences = initialEvidence?.occurrences?.slice() || [];
  const blobs = initialEvidence?.blobs?.slice() || [];
  let task = null;
  return {
    calls,
    async createSession(input) {
      calls.push(['create', input]);
      session = { status: 'capturing', lastCommittedCursor: {}, ...input };
      if (task && input.taskId === task.taskId) {
        task = { ...task, status: 'capturing', activeSegmentId: input.sessionId };
      }
      return session;
    },
    async appendBatch(sessionId, payload) {
      calls.push(['append', sessionId, payload]);
      batches.push({ ...payload.batch, sessionId });
      payload.occurrences.forEach(item => occurrences.push({
        ...item,
        sessionId,
        batchId: payload.batch.batchId,
        batchIndex: payload.batch.batchIndex
      }));
      session = { ...session, lastCommittedCursor: payload.cursor };
      return payload.batch;
    },
    async freezeSession(sessionId, data) {
      calls.push(['freeze', sessionId, data]);
      session = { ...session, ...data, status: 'frozen' };
      return session;
    },
    async reopenSession(sessionId, data) {
      calls.push(['reopen', sessionId, data]);
      session = {
        ...session,
        status: 'capturing',
        frozenAt: null,
        topEvidence: {},
        reopenReasonCode: data.reasonCode
      };
      return session;
    },
    async markTopPending(sessionId, data) {
      calls.push(['top-pending', sessionId, data]);
      session = {
        ...session,
        topConfirmationPending: data,
        capturePhase: 'awaiting_top_confirmation'
      };
      return session;
    },
    async setCapturePhase(sessionId, data) {
      calls.push(['phase', sessionId, data]);
      session = { ...session, capturePhase: data.capturePhase };
      return session;
    },
    async loadEvidence(sessionId) {
      calls.push(['load', sessionId]);
      return { session, batches, occurrences, blobs, runs: [] };
    },
    async recordRun(sessionId, run) {
      calls.push(['run', sessionId, run]);
      return run;
    },
    async createTask(input) {
      calls.push(['create-task', input]);
      task = { status: 'capturing', segmentIds: [], activeSegmentId: null, ...input };
      return task;
    },
    async loadTask(taskId) {
      calls.push(['load-task', taskId]);
      return task;
    },
    async listTasks() { return task ? [task] : []; },
    async closeSegment(sessionId, data) {
      calls.push(['close-segment', sessionId, data]);
      session = { ...session, ...data, segmentStatus: 'complete' };
      task = {
        ...task,
        status: data.taskStatus || 'ready_for_next_segment',
        activeSegmentId: null,
        segmentIds: Array.from(new Set([...(task.segmentIds || []), sessionId]))
      };
      return { session, task };
    }
  };
}

function successfulValidator() {
  return {
    validateExport({ evidence, first, second, baselineUserCount }) {
      assert.equal(evidence.session.status, 'frozen');
      assert.equal(first.sequenceHash, second.sequenceHash);
      return {
        ok: true,
        blockingReasonCodes: [],
        sequenceHash: first.sequenceHash,
        baselineUserCount
      };
    },
    createAuditSummary() { return { logProtocol: 2 }; },
    serializeMarkdown({ messages }) {
      return messages.map(item => item.contentMarkdown).join('\n');
    }
  };
}

function occurrence(id, role, text) {
  return { occurrenceId: id, role, contentMarkdown: text, sourceMessageId: id };
}

test('resume checkpoint requires two unique ordered source-role anchors', () => {
  const evidence = {
    batches: [{ batchId: 'dom-8', batchIndex: 8, sourceKind: 'dom' }],
    occurrences: [
      { ...occurrence('u-8', 'user', 'q'), batchId: 'dom-8', batchIndex: 8,
        positionInBatch: 0, sourceKind: 'dom' },
      { ...occurrence('a-8', 'assistant', 'a'), batchId: 'dom-8', batchIndex: 8,
        positionInBatch: 1, sourceKind: 'dom' }
    ]
  };
  const checkpoint = ContentV2.buildResumeCheckpoint(evidence);

  assert.deepEqual(checkpoint.anchors.map(item => [item.sourceMessageId, item.role]), [
    ['u-8', 'user'], ['a-8', 'assistant']
  ]);
  assert.equal(ContentV2.matchResumeCheckpoint(checkpoint, {
    occurrences: [occurrence('u-8', 'user', 'changed q'), occurrence('a-8', 'assistant', 'partial a')]
  }).matched, true);
  assert.equal(ContentV2.matchResumeCheckpoint(checkpoint, {
    occurrences: [occurrence('a-8', 'assistant', 'a'), occurrence('u-8', 'user', 'q')]
  }).matched, false);
  assert.equal(ContentV2.matchResumeCheckpoint(checkpoint, {
    occurrences: [occurrence('u-8', 'user', 'q'), occurrence('u-8', 'user', 'q'),
      occurrence('a-8', 'assistant', 'a')]
  }).matched, false);
});

test('resume checkpoint rejects a final DOM batch with fewer than two reliable anchors', () => {
  assert.throws(() => ContentV2.buildResumeCheckpoint({
    batches: [{ batchId: 'dom-1', batchIndex: 1, sourceKind: 'dom' }],
    occurrences: [{
      ...occurrence('only', 'user', 'q'), batchId: 'dom-1', batchIndex: 1,
      positionInBatch: 0, sourceKind: 'dom'
    }]
  }), { message: 'checkpoint_anchor_insufficient' });
});

test('assistant boundary is complete only when its strong content root is fully visible', () => {
  const complete = {
    occurrences: [{
      role: 'assistant',
      visibilityEvidence: {
        geometryProtocol: 2, geometryKind: 'content_roots',
        insideSelectedScrollContainer: true, contentRootCount: 1,
        contentTopInContainer: 20, contentBottomInContainer: 280
      }
    }],
    scroll: { clientHeight: 300 }
  };
  assert.equal(ContentV2.isAssistantBoundaryComplete(complete), true);
  assert.equal(ContentV2.isAssistantBoundaryComplete({
    ...complete,
    occurrences: [{
      ...complete.occurrences[0],
      visibilityEvidence: {
        ...complete.occurrences[0].visibilityEvidence,
        contentBottomInContainer: 420
      }
    }]
  }), false);
  assert.equal(ContentV2.isAssistantBoundaryComplete({
    ...complete,
    occurrences: [{
      ...complete.occurrences[0],
      visibilityEvidence: {
        ...complete.occurrences[0].visibilityEvidence,
        geometryKind: 'wrapper_fallback'
      }
    }]
  }), false);
});

test('start captures from the proven bottom, commits each raw batch before scrolling, freezes, then reconciles', async () => {
  const journal = createFakeJournal();
  const order = [];
  let index = 0;
  const batches = [
    {
      occurrences: [occurrence('new-user', 'user', 'new question')],
      cursor: { batchIndex: 0, scrollTop: 900 },
      scroll: { scrollTop: 900, scrollHeight: 1200, clientHeight: 300 },
      atTop: false,
      stableSampleCount: 3
    },
    {
      occurrences: [occurrence('old-user', 'user', 'old question')],
      cursor: { batchIndex: 1, scrollTop: 0 },
      scroll: { scrollTop: 0, scrollHeight: 1200, clientHeight: 300 },
      atTop: true,
      stableSampleCount: 3
    }
  ];
  const adapter = {
    async identifyConversation() {
      order.push('identify');
      return {
        conversationKey: 'chat-1',
        sourceUrl: 'https://www.doubao.com/chat/chat-1',
        sourceTitle: 'Long chat',
        baselineUserCount: 1
      };
    },
    async confirmBottom() {
      order.push('bottom');
      return { proven: true, scrollTop: 900 };
    },
    takeStructuredCandidates() { return []; },
    async captureStableBatch() {
      order.push(`capture-${index}`);
      return batches[index++];
    },
    async moveOlder() {
      const appendCount = journal.calls.filter(call => call[0] === 'append').length;
      order.push(`move-after-${appendCount}`);
    },
    async confirmTop() {
      order.push('top');
      return { proven: true, stableSampleCount: 3 };
    }
  };
  const reconciler = {
    async reconcileFrozenEvidence(evidence) {
      const texts = evidence.occurrences.map(item => item.contentMarkdown);
      return {
        status: 'ok',
        logicalMessages: texts.map((contentMarkdown, messageIndex) => ({
          role: 'user', contentMarkdown, sourceOccurrenceIds: [`o-${messageIndex}`]
        })),
        exclusions: [],
        audit: { uniquePath: true },
        sequenceHash: 'same-hash'
      };
    }
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter,
    calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler,
    validator: successfulValidator(),
    clock: (() => { let now = 1000; return () => ++now; })(),
    downloader: async () => {}
  });

  const result = await coordinator.start({ sessionId: 'session-1' });

  assert.equal(result.sessionId, 'session-1');
  assert.equal(result.stage, 'verified');
  assert.equal(journal.calls.find(call => call[0] === 'create')[1]
    .bottomEvidence.proven, true);
  assert.deepEqual(order, [
    'identify', 'bottom', 'capture-0', 'move-after-1', 'capture-1', 'top'
  ]);
  assert.deepEqual(journal.calls.filter(call => call[0] === 'append')
    .map(call => call[2].batch.sourceKind), ['dom', 'dom']);
  assert.ok(journal.calls.findIndex(call => call[0] === 'freeze') <
    journal.calls.findIndex(call => call[0] === 'load'));
});

test('segmented capture closes before a risky top-zero move', async () => {
  const journal = createFakeJournal();
  const committedMoves = [];
  const adapter = {
    identifyConversation: async () => ({
      conversationKey: 'segmented-chat', sourceTitle: 'Long chat'
    }),
    confirmBottom: async () => ({ proven: true, kind: 'stable_bottom' }),
    takeStructuredCandidates: () => [],
    captureStableBatch: async () => ({
      occurrences: [
        occurrence('u1', 'user', 'question'),
        occurrence('a1', 'assistant', 'answer')
      ],
      cursor: { scrollTop: 161 },
      scroll: { scrollTop: 161, scrollHeight: 1000, clientHeight: 400 },
      stableSampleCount: 3,
      assistantBoundaryComplete: true,
      atTop: false
    }),
    planOlderMove: () => ({ beforeTop: 161, requestedTop: 0 }),
    commitPlannedMove: async plan => committedMoves.push(plan)
  };
  const reconciler = {
    async reconcileFrozenEvidence() {
      return {
        status: 'ok', sequenceHash: 'segment-hash', audit: { uniquePath: true },
        logicalMessages: [
          { role: 'user', contentMarkdown: 'question', sourceMessageIds: ['u1'] },
          { role: 'assistant', contentMarkdown: 'answer', sourceMessageIds: ['a1'] }
        ]
      };
    }
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter,
    calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler,
    validator: successfulValidator(),
    clock: () => 1000,
    downloader: async () => {}
  });

  const result = await coordinator.startSegmented({
    taskId: 'task-1', sessionId: 'segment-1'
  });

  assert.equal(result.stage, 'waiting_manual_handoff');
  assert.equal(result.segmentStopReason, 'history_load_handoff');
  assert.equal(committedMoves.length, 0);
  assert.equal(journal.calls.filter(call => call[0] === 'append').length, 1);
  assert.equal(journal.calls.filter(call => call[0] === 'close-segment').length, 1);
});

test('manual handoff probe is read-only and rejects an unproven boundary', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 'segment-1', taskId: 'task-1', status: 'frozen',
      oldestBoundary: { turns: [] }
    }
  });
  await journal.createTask({
    taskId: 'task-1', conversationKey: 'segmented-chat',
    status: 'waiting_manual_handoff', segmentIds: ['segment-1']
  });
  const adapter = {
    captureStableBatch: async () => ({ occurrences: [] })
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter,
    calibrator: {}, journalClient: journal, stateMachine: StateMachine,
    reconciler: {}, validator: {}, downloader: async () => {}
  });
  const before = journal.calls.length;
  const result = await coordinator.probeSegmentHandoff('task-1');

  assert.equal(result.status, 'unproven');
  assert.equal(journal.calls.slice(before).some(call => (
    ['append', 'create', 'close-segment'].includes(call[0])
  )), false);
});

test('a detected coordinate rebase sample is discarded before journaling', async () => {
  const journal = createFakeJournal();
  let captureIndex = 0;
  const adapter = {
    identifyConversation: async () => ({ conversationKey: 'rebase-chat' }),
    confirmBottom: async () => ({ proven: true }),
    takeStructuredCandidates: () => [],
    captureStableBatch: async () => captureIndex++ === 0
      ? {
          occurrences: [
            occurrence('u1', 'user', 'question'),
            occurrence('a1', 'assistant', 'answer')
          ],
          cursor: { scrollTop: 500 },
          scroll: { scrollTop: 500, scrollHeight: 1000, clientHeight: 300 },
          assistantBoundaryComplete: true,
          atTop: false
        }
      : {
          coordinateRebaseDetected: true,
          occurrences: [occurrence('must-not-commit', 'user', 'uncommitted')]
        },
    planOlderMove: () => ({ beforeTop: 500, requestedTop: 300 }),
    commitPlannedMove: async () => ({ containerStable: true })
  };
  const reconciler = {
    async reconcileFrozenEvidence() {
      return {
        status: 'ok', sequenceHash: 'same',
        logicalMessages: [
          { role: 'user', contentMarkdown: 'question', sourceMessageIds: ['u1'] },
          { role: 'assistant', contentMarkdown: 'answer', sourceMessageIds: ['a1'] }
        ]
      };
    }
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter, calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal, stateMachine: StateMachine, reconciler,
    validator: successfulValidator(), downloader: async () => {}, clock: () => 1000
  });

  const result = await coordinator.startSegmented({
    taskId: 'task-rebase', sessionId: 'segment-rebase'
  });

  assert.equal(result.segmentStopReason, 'coordinate_rebase_handoff');
  assert.equal(journal.calls.filter(call => call[0] === 'append').length, 1);
  assert.equal(journal.calls.some(call => JSON.stringify(call).includes('must-not-commit')), false);
});

test('segmented true top waits for explicit confirmation before completing task', async () => {
  const journal = createFakeJournal();
  const adapter = {
    identifyConversation: async () => ({ conversationKey: 'top-chat' }),
    confirmBottom: async () => ({ proven: true }),
    takeStructuredCandidates: () => [],
    captureStableBatch: async () => ({
      occurrences: [
        occurrence('u1', 'user', 'first question'),
        occurrence('a1', 'assistant', 'first answer')
      ],
      cursor: { scrollTop: 0 },
      scroll: { scrollTop: 0, scrollHeight: 500, clientHeight: 500 },
      assistantBoundaryComplete: true,
      atTop: true
    }),
    confirmTop: async () => ({
      proven: false, confirmationRequired: true,
      kind: 'dom_top_requires_confirmation'
    }),
    confirmVisibleFirstMessage: async () => ({
      conversationMatches: true, atDomTop: true
    })
  };
  const reconciler = {
    async reconcileFrozenEvidence() {
      return {
        status: 'ok', sequenceHash: 'top-hash',
        logicalMessages: [
          { role: 'user', contentMarkdown: 'first question', sourceMessageIds: ['u1'] },
          { role: 'assistant', contentMarkdown: 'first answer', sourceMessageIds: ['a1'] }
        ]
      };
    }
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter, calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal, stateMachine: StateMachine, reconciler,
    validator: successfulValidator(), downloader: async () => {}, clock: () => 1000
  });

  const pending = await coordinator.startSegmented({
    taskId: 'task-top', sessionId: 'segment-top'
  });
  assert.equal(pending.stage, 'awaiting_top_confirmation');
  assert.equal(journal.calls.some(call => call[0] === 'close-segment'), false);

  const completed = await coordinator.confirmSegmentedTop('task-top', 'segment-top');
  assert.equal(completed.stage, 'task_complete');
  assert.equal(journal.calls.filter(call => call[0] === 'close-segment').length, 1);
});

test('unconfirmed DOM top saves the committed batch without freezing the journal', async () => {
  const journal = createFakeJournal();
  const adapter = {
    identifyConversation: async () => ({ conversationKey: 'top-pending-chat' }),
    confirmBottom: async () => ({ proven: true }),
    takeStructuredCandidates: () => [],
    captureStableBatch: async () => ({
      occurrences: [occurrence('pending-user', 'user', 'oldest visible question')],
      cursor: { scrollTop: 0 },
      scroll: { scrollTop: 0, scrollHeight: 1200, clientHeight: 300 },
      atTop: true,
      topConfirmationRequired: true,
      stableSampleCount: 3
    }),
    confirmTop: async () => ({
      proven: false,
      confirmationRequired: true,
      kind: 'dom_top_requires_confirmation'
    })
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter,
    calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler: { reconcileFrozenEvidence: async () => ({}) },
    validator: successfulValidator(),
    clock: () => 1100,
    downloader: async () => {}
  });

  await assert.rejects(
    coordinator.start({ sessionId: 'top-pending-session' }),
    { message: 'top_confirmation_required' }
  );
  assert.equal(journal.calls.filter(call => call[0] === 'append').length, 1);
  assert.equal(journal.calls.filter(call => call[0] === 'freeze').length, 0);
  assert.equal(journal.calls.filter(call => call[0] === 'top-pending').length, 1);
});

test('explicit visible-first-message confirmation freezes and reprocesses pending capture', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 'pending-confirm', status: 'capturing', conversationKey: 'chat-1',
      topConfirmationPending: { kind: 'dom_top_requires_confirmation', batchIndex: 12 }
    },
    batches: [], occurrences: []
  });
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {
      confirmVisibleFirstMessage: async () => ({ conversationMatches: true, atDomTop: true })
    },
    journalClient: journal, stateMachine: StateMachine, calibrator: {},
    reconciler: { reconcileFrozenEvidence: async () => ({
      logicalMessages: [], exclusions: [], sequenceHash: 'confirmed', audit: { uniquePath: true }
    }) },
    validator: successfulValidator(), downloader: async () => {}, clock: () => 9000
  });

  const result = await coordinator.confirmVisibleFirstMessage('pending-confirm');

  assert.equal(result.validation.ok, true);
  const freeze = journal.calls.find(call => call[0] === 'freeze');
  assert.equal(freeze[2].topEvidence.kind, 'user_confirmed_visible_first_message');
  assert.equal(freeze[2].topEvidence.proven, true);
});

test('reopen false top delegates one bounded journal mutation and preserves evidence', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 'false-top-session',
      status: 'frozen',
      conversationKey: 'chat-1',
      lastCommittedCursor: { batchIndex: 1346 }
    },
    batches: [{ batchId: 'batch-1346', batchIndex: 1346 }],
    occurrences: [occurrence('oldest', 'user', 'oldest captured')]
  });
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {},
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler: {},
    validator: {},
    downloader: async () => {}
  });

  const reopened = await coordinator.reopenFalseTop('false-top-session');

  assert.equal(reopened.status, 'capturing');
  assert.deepEqual(journal.calls, [[
    'reopen', 'false-top-session',
    { reasonCode: 'false_dom_top_after_page_freeze' }
  ]]);
});

function coordinatorForWindowSequence(journal, labels, moveTraces = []) {
  let index = 0;
  let moveIndex = 0;
  const adapter = {
    identifyConversation: async () => ({ conversationKey: 'cycle-chat' }),
    confirmBottom: async () => ({ proven: true }),
    takeStructuredCandidates: () => [],
    captureStableBatch: async () => {
      const label = labels[index];
      if (!label) throw new Error('cycle_guard_missing');
      const atTop = index === labels.length - 1 && label === 'TOP';
      const sourceLabel = atTop ? 'top' : label.toLowerCase();
      const batch = {
        occurrences: [{
          occurrenceId: `${sourceLabel}-${index}`,
          sourceMessageId: `source-${sourceLabel}`,
          role: 'user',
          contentMarkdown: `content-${sourceLabel}`
        }],
        cursor: { batchIndex: index, scrollTop: atTop ? 0 : 900 - index * 100 },
        scroll: {
          scrollTop: atTop ? 0 : 900 - index * 100,
          scrollHeight: 1200,
          clientHeight: 300
        },
        atTop,
        stableSampleCount: 3
      };
      index += 1;
      return batch;
    },
    moveOlder: async () => moveTraces[moveIndex++] || null,
    confirmTop: async () => ({ proven: true })
  };
  return ContentV2.createV2Coordinator({
    adapter,
    calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler: { reconcileFrozenEvidence: async () => ({
      status: 'ok', logicalMessages: [], exclusions: [],
      audit: { uniquePath: true }, sequenceHash: 'stable'
    }) },
    validator: successfulValidator(),
    clock: () => 1500,
    downloader: async () => {}
  });
}

test('capture rejects A-B-A window re-entry before journaling the second A', async () => {
  const journal = createFakeJournal();
  const coordinator = coordinatorForWindowSequence(journal, ['A', 'B', 'A']);

  await assert.rejects(
    coordinator.start({ sessionId: 'cycle-session' }),
    { message: 'capture_cycle_detected' }
  );
  assert.equal(journal.calls.filter(call => (
    call[0] === 'append' && call[2].batch.sourceKind === 'dom'
  )).length, 2);
});

test('capture permits consecutive identical windows before making older progress', async () => {
  const journal = createFakeJournal();
  const coordinator = coordinatorForWindowSequence(journal, ['A', 'A', 'TOP']);

  const result = await coordinator.start({ sessionId: 'stationary-session' });

  assert.equal(result.stage, 'verified');
  assert.equal(journal.calls.filter(call => (
    call[0] === 'append' && call[2].batch.sourceKind === 'dom'
  )).length, 3);
});

test('capture journals a repeated window when strict finite older geometry is proven', async () => {
  const journal = createFakeJournal();
  const batches = [
    ['a', 18459, false],
    ['b', 17945, false],
    ['a', 17688, false],
    ['top', 0, true]
  ].map(([label, scrollTop, atTop], index) => ({
    occurrences: [{
      occurrenceId: `${label}-${index}`,
      sourceMessageId: `source-${label}`,
      role: label === 'b' ? 'assistant' : 'user',
      contentMarkdown: `content-${label}`
    }],
    cursor: { batchIndex: index, scrollTop },
    scroll: { scrollTop, scrollHeight: 29323, clientHeight: 514 },
    atTop,
    stableSampleCount: 3
  }));
  const moves = [
    [18459, 17945],
    [17945, 17688],
    [17688, 0]
  ].map(([beforeTop, targetTop]) => ({
    containerStable: true,
    beforeMove: { scrollTop: beforeTop, scrollHeight: 29323, clientHeight: 514 },
    requestedTop: targetTop,
    afterWrite: { scrollTop: targetTop, scrollHeight: 29323, clientHeight: 514 }
  }));
  let batchIndex = 0;
  let moveIndex = 0;
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {
      identifyConversation: async () => ({ conversationKey: 'overlap-chat' }),
      confirmBottom: async () => ({ proven: true }),
      takeStructuredCandidates: () => [],
      captureStableBatch: async () => batches[batchIndex++],
      moveOlder: async () => moves[moveIndex++],
      confirmTop: async () => ({ proven: true })
    },
    calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler: { reconcileFrozenEvidence: async () => ({
      status: 'ok', logicalMessages: [], exclusions: [],
      audit: { uniquePath: true }, sequenceHash: 'stable'
    }) },
    validator: successfulValidator(),
    clock: () => 1550,
    downloader: async () => {}
  });

  const result = await coordinator.start({ sessionId: 'proven-overlap' });

  assert.equal(result.stage, 'verified');
  assert.equal(journal.calls.filter(call => (
    call[0] === 'append' && call[2].batch.sourceKind === 'dom'
  )).length, 4);
});

test('capture cycle carries anonymous coordinate-rebase evidence without journaling repeat', async () => {
  const journal = createFakeJournal();
  const coordinator = coordinatorForWindowSequence(journal, ['A', 'B', 'A'], [
    {
      containerStable: true,
      beforeMove: { scrollTop: 900, scrollHeight: 1200, clientHeight: 300 },
      requestedTop: 800,
      afterWrite: { scrollTop: 800, scrollHeight: 1200, clientHeight: 300 }
    },
    {
      containerStable: true,
      beforeMove: { scrollTop: 200, scrollHeight: 1200, clientHeight: 300 },
      requestedTop: 100,
      afterWrite: { scrollTop: 100, scrollHeight: 1200, clientHeight: 300 }
    }
  ]);
  let caught;

  try {
    await coordinator.start({ sessionId: 'diagnosed-cycle' });
  } catch (error) {
    caught = error;
  }

  assert.equal(caught?.message, 'capture_cycle_detected');
  assert.equal(caught?.diagnostic?.classification, 'coordinate_rebase');
  assert.equal(caught?.diagnostic?.topDeltaAfterWrite, 600);
  assert.equal(journal.calls.filter(call => (
    call[0] === 'append' && call[2].batch.sourceKind === 'dom'
  )).length, 2);
});

function coordinatorForInSituRecovery(journal, candidateSourceIds) {
  const beforeRecoveryOccurrences = [
    {
      occurrenceId: 'b-1-0', sourceMessageId: 'source-b-1', role: 'assistant',
      contentMarkdown: 'content-b-1'
    },
    {
      occurrenceId: 'b-1-1', sourceMessageId: 'source-b-2', role: 'user',
      contentMarkdown: 'content-b-2'
    }
  ];
  const batches = [
    {
      occurrences: [{
        occurrenceId: 'a-0', sourceMessageId: 'source-a', role: 'user',
        contentMarkdown: 'content-a'
      }],
      cursor: { batchIndex: 0, scrollTop: 900 },
      scroll: { scrollTop: 900, scrollHeight: 57969, clientHeight: 514 },
      atTop: false, stableSampleCount: 3
    },
    {
      occurrences: beforeRecoveryOccurrences,
      cursor: { batchIndex: 1, scrollTop: 79 },
      scroll: { scrollTop: 79, scrollHeight: 10686, clientHeight: 514 },
      atTop: false, stableSampleCount: 3
    },
    {
      occurrences: [{
        occurrenceId: 'a-2', sourceMessageId: 'source-a', role: 'user',
        contentMarkdown: 'content-a'
      }],
      cursor: { batchIndex: 2, scrollTop: 17973 },
      scroll: { scrollTop: 17973, scrollHeight: 18487, clientHeight: 514 },
      atTop: false, stableSampleCount: 3
    },
    {
      occurrences: [{
        occurrenceId: 'top-3', sourceMessageId: 'source-top', role: 'user',
        contentMarkdown: 'content-top'
      }],
      cursor: { batchIndex: 3, scrollTop: 0 },
      scroll: { scrollTop: 0, scrollHeight: 18487, clientHeight: 514 },
      atTop: true, stableSampleCount: 3
    }
  ];
  let captureIndex = 0;
  let moveIndex = 0;
  const recoveryCalls = [];
  const restoreCalls = [];
  const adapter = {
    identifyConversation: async () => ({ conversationKey: 'rebase-chat' }),
    confirmBottom: async () => ({ proven: true }),
    takeStructuredCandidates: () => [],
    captureStableBatch: async () => batches[captureIndex++],
    moveOlder: async () => ([
      {
        containerStable: true,
        beforeMove: batches[0].scroll,
        requestedTop: 700,
        afterWrite: { ...batches[0].scroll, scrollTop: 700 }
      },
      {
        containerStable: true,
        beforeMove: batches[1].scroll,
        requestedTop: 0,
        afterWrite: { ...batches[1].scroll, scrollTop: 0 }
      },
      {
        containerStable: true,
        beforeMove: { scrollTop: 8568, scrollHeight: 18487, clientHeight: 514 },
        requestedTop: 0,
        afterWrite: { scrollTop: 0, scrollHeight: 18487, clientHeight: 514 }
      }
    ][moveIndex++]),
    async probeCoordinateRecovery(input) {
      recoveryCalls.push(input);
      return {
        containerStable: true,
        afterWrite: { scrollTop: 7880, scrollHeight: 18487, clientHeight: 514 },
        candidate: {
          occurrences: candidateSourceIds.map((sourceMessageId, index) => ({
            occurrenceId: `candidate-${index}`,
            sourceMessageId,
            role: sourceMessageId === 'source-b-1' ? 'assistant' : 'user',
            contentMarkdown: `candidate-content-${index}`
          })),
          cursor: { batchIndex: 2, scrollTop: 8568 },
          scroll: { scrollTop: 8568, scrollHeight: 18487, clientHeight: 514 },
          atTop: false,
          stableSampleCount: 3
        }
      };
    },
    async restoreCoordinateRecovery(input) {
      restoreCalls.push(input);
    },
    confirmTop: async () => ({ proven: true })
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter,
    calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler: { reconcileFrozenEvidence: async () => ({
      status: 'ok', logicalMessages: [], exclusions: [],
      audit: { uniquePath: true }, sequenceHash: 'stable'
    }) },
    validator: successfulValidator(),
    clock: () => 1600,
    downloader: async () => {}
  });
  return { coordinator, recoveryCalls, restoreCalls };
}

test('anchor-proven rebased candidate becomes the current batch and capture continues', async () => {
  const journal = createFakeJournal();
  const { coordinator, recoveryCalls, restoreCalls } = coordinatorForInSituRecovery(
    journal, ['source-b-1', 'source-b-2']
  );

  const result = await coordinator.start({ sessionId: 'in-situ-verified-rebased' });

  assert.equal(result.stage, 'verified');
  assert.equal(recoveryCalls.length, 1);
  assert.equal(recoveryCalls[0].candidateTop, 7880);
  assert.equal(restoreCalls.length, 0);
  const domAppends = journal.calls.filter(call => (
    call[0] === 'append' && call[2].batch.sourceKind === 'dom'
  ));
  assert.equal(domAppends.length, 4);
  assert.equal(domAppends[2][2].batch.scrollTop, 8568);
  assert.deepEqual(
    domAppends[2][2].occurrences.map(item => item.sourceMessageId),
    ['source-b-1', 'source-b-2']
  );
});

test('coordinate rebase cycle rejects a mismatched in-situ anchor without a second candidate', async () => {
  const journal = createFakeJournal();
  const { coordinator, recoveryCalls, restoreCalls } = coordinatorForInSituRecovery(
    journal, ['different-1', 'different-2']
  );
  let caught;

  try {
    await coordinator.start({ sessionId: 'in-situ-rejected' });
  } catch (error) {
    caught = error;
  }

  assert.equal(caught?.diagnostic?.recoveryWitness?.status, 'rejected');
  assert.equal(caught?.diagnostic?.recoveryWitness?.reasonCode, 'anchor_mismatch');
  assert.equal(caught?.diagnostic?.recoveryWitness?.sharedAnchorCount, 0);
  assert.equal(caught?.diagnostic?.recoveryWitness?.probeWriteTop, 7880);
  assert.equal(caught?.diagnostic?.recoveryWitness?.probeWriteHeight, 18487);
  assert.equal(caught?.diagnostic?.recoveryWitness?.probeStableHeight, 18487);
  assert.equal(caught?.diagnostic?.recoveryWitness?.probeHeightGrowth, 0);
  assert.equal(recoveryCalls.length, 1);
  assert.equal(restoreCalls.length, 1);
});

test('coordinate rebase cycle rejects reversed reliable anchors and restores reset position', async () => {
  const journal = createFakeJournal();
  const { coordinator, recoveryCalls, restoreCalls } = coordinatorForInSituRecovery(
    journal, ['source-b-2', 'source-b-1']
  );
  let caught;

  try {
    await coordinator.start({ sessionId: 'in-situ-reversed' });
  } catch (error) {
    caught = error;
  }

  assert.equal(caught?.diagnostic?.recoveryWitness?.status, 'rejected');
  assert.equal(caught?.diagnostic?.recoveryWitness?.reasonCode, 'anchor_mismatch');
  assert.equal(caught?.diagnostic?.recoveryWitness?.sharedAnchorCount, 2);
  assert.equal(recoveryCalls.length, 1);
  assert.equal(restoreCalls.length, 1);
});

test('calibrated structured candidates are appended as a separate raw evidence batch', async () => {
  const journal = createFakeJournal();
  let drained = false;
  const candidate = {
    candidateArrays: [{
      arrayPath: 'data.messages',
      items: [{ message_id: 'm1', role: 'assistant', content: { text: 'AI answer' } }],
      cursorCandidates: [{ path: 'data.cursor', value: 'cursor-1' }],
      hasMoreCandidates: [{ path: 'data.has_more', value: false }]
    }]
  };
  const adapter = {
    identifyConversation: async () => ({ conversationKey: 'chat-1' }),
    confirmBottom: async () => ({ proven: true }),
    takeStructuredCandidates() {
      if (drained) return [];
      drained = true;
      return [candidate];
    },
    captureStableBatch: async () => ({
      occurrences: [occurrence('dom-a', 'assistant', 'AI answer')],
      cursor: { batchIndex: 0, scrollTop: 0 },
      scroll: { scrollTop: 0, scrollHeight: 500, clientHeight: 500 },
      atTop: true,
      stableSampleCount: 3
    }),
    confirmTop: async () => ({ proven: true })
  };
  const calibrator = {
    calibrate({ structuredCandidates }) {
      assert.equal(structuredCandidates[0], candidate.candidateArrays[0]);
      return {
        status: 'calibrated',
        fingerprint: 'schema-fp',
        mapping: {
          idPath: 'message_id', rolePath: 'role', textPath: 'content.text',
          branchPath: null, selectedPath: null, orderPath: null,
          cursorPath: 'data.cursor', hasMorePath: 'data.has_more'
        },
        activeItems: candidate.candidateArrays[0].items
      };
    }
  };
  const reconciler = {
    async reconcileFrozenEvidence() {
      return {
        status: 'ok', logicalMessages: [], exclusions: [],
        audit: { uniquePath: true }, sequenceHash: 'hash'
      };
    }
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter, calibrator, journalClient: journal, stateMachine: StateMachine,
    reconciler, validator: successfulValidator(), clock: () => 2000,
    downloader: async () => {}
  });

  await coordinator.start({ sessionId: 'session-structured' });

  const appends = journal.calls.filter(call => call[0] === 'append');
  assert.deepEqual(appends.map(call => call[2].batch.sourceKind), ['dom', 'structured']);
  assert.equal(appends[1][2].occurrences[0].conversationMessageId, 'm1');
  assert.equal(appends[1][2].occurrences[0].contentMarkdown, 'AI answer');
  assert.equal(appends[1][2].batch.hasMoreHistory, false);
  const freeze = journal.calls.find(call => call[0] === 'freeze');
  assert.equal(freeze[2].structuredSchemaFingerprint, 'schema-fp');
});

test('uncalibrated structured candidates are journaled as excluded raw evidence', async () => {
  const journal = createFakeJournal();
  let drained = false;
  const candidate = {
    candidateArrays: [{
      arrayPath: 'data.messages',
      items: [{ message_id: 'm1', role: 'assistant', content: { text: 'answer' } }],
      cursorCandidates: [], hasMoreCandidates: []
    }]
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {
      identifyConversation: async () => ({ conversationKey: 'chat-1' }),
      confirmBottom: async () => ({ proven: true }),
      takeStructuredCandidates() {
        if (drained) return [];
        drained = true;
        return [candidate];
      },
      captureStableBatch: async () => ({
        occurrences: [occurrence('dom-a', 'assistant', 'answer')],
        cursor: { batchIndex: 0, scrollTop: 0 },
        scroll: { scrollTop: 0, scrollHeight: 500, clientHeight: 500 },
        atTop: true, stableSampleCount: 3
      }),
      confirmTop: async () => ({ proven: true })
    },
    calibrator: { calibrate: () => ({ status: 'uncalibrated', fingerprint: null }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler: { reconcileFrozenEvidence: async () => ({
      status: 'ok', logicalMessages: [], exclusions: [],
      audit: { uniquePath: true }, sequenceHash: 'hash'
    }) },
    validator: successfulValidator(), clock: () => 2500, downloader: async () => {}
  });

  await coordinator.start({ sessionId: 'uncalibrated-session' });

  const structured = journal.calls.filter(call => call[0] === 'append')
    .find(call => call[2].batch.sourceKind === 'structured');
  assert.ok(structured);
  assert.equal(structured[2].occurrences.length, 1);
  assert.equal(structured[2].occurrences[0].selected, false);
  assert.equal(
    structured[2].occurrences[0].exclusionCandidateReason,
    'uncalibrated_structured_candidate'
  );
  assert.match(structured[2].occurrences[0].contentMarkdown, /message_id/);
  const freeze = journal.calls.find(call => call[0] === 'freeze');
  assert.equal(freeze[2].structuredObserved, true);
  assert.equal(freeze[2].structuredSchemaFingerprint, null);
});

test('reprocess hydrates blob text and persisted batch order before two deterministic runs', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 's1', status: 'frozen', baselineUserCount: 7,
      topEvidence: { proven: true }, bottomEvidence: { proven: true }
    },
    batches: [{ batchId: 'b9', batchIndex: 9, sourceKind: 'dom' }],
    occurrences: [{
      occurrenceId: 'o1', batchId: 'b9', contentBlobId: 'blob-1', role: 'assistant'
    }],
    blobs: [{ contentBlobId: 'blob-1', normalizedMarkdown: 'hydrated answer' }]
  });
  const seen = [];
  const reconciler = {
    async reconcileFrozenEvidence(evidence) {
      seen.push(evidence.occurrences[0]);
      return {
        status: 'ok', logicalMessages: [{
          role: 'assistant', contentMarkdown: evidence.occurrences[0].contentMarkdown,
          sourceOccurrenceIds: ['o1']
        }], exclusions: [], audit: { uniquePath: true }, sequenceHash: 'stable'
      };
    }
  };
  const validator = successfulValidator();
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {}, calibrator: {}, journalClient: journal,
    stateMachine: StateMachine, reconciler, validator,
    clock: () => 3000, downloader: async () => {}
  });

  const result = await coordinator.reprocess('s1');

  assert.equal(seen.length, 2);
  assert.equal(seen[0].contentMarkdown, 'hydrated answer');
  assert.equal(seen[0].batchIndex, 9);
  assert.equal(result.validation.baselineUserCount, 7);
});

test('a crash after an atomic append resumes at the committed cursor without recreating the session', async () => {
  const journal = createFakeJournal();
  let shouldCrash = true;
  const adapter = {
    identifyConversation: async () => ({ conversationKey: 'chat-1' }),
    confirmBottom: async () => ({ proven: true }),
    takeStructuredCandidates: () => [],
    captureStableBatch: async ({ batchIndex }) => ({
      occurrences: [
        occurrence(`u-${batchIndex}`, 'user', `q-${batchIndex}`),
        occurrence(`a-${batchIndex}`, 'assistant', `a-${batchIndex}`)
      ],
      cursor: { batchIndex, scrollTop: batchIndex === 0 ? 500 : 0 },
      scroll: { scrollTop: batchIndex === 0 ? 500 : 0, scrollHeight: 800, clientHeight: 300 },
      atTop: batchIndex > 0,
      stableSampleCount: 3
    }),
    async moveOlder() {
      if (shouldCrash) throw new Error('simulated_tab_crash');
    },
    confirmTop: async () => ({ proven: true }),
    verifyResume: async () => ({
      conversationMatches: true, schemaMatches: true, anchorMatches: true
    }),
    seekCheckpoint: async () => ({
      found: true,
      nextStable: {
        occurrences: [
          occurrence('u-1', 'user', 'q-1'), occurrence('a-1', 'assistant', 'a-1')
        ],
        cursor: { batchIndex: 1, scrollTop: 0 },
        scroll: { scrollTop: 0, scrollHeight: 800, clientHeight: 300 },
        atTop: true,
        stableSampleCount: 3
      }
    })
  };
  const reconciler = {
    reconcileFrozenEvidence: async () => ({
      status: 'ok', logicalMessages: [], exclusions: [],
      audit: { uniquePath: true }, sequenceHash: 'hash'
    })
  };
  const coordinator = ContentV2.createV2Coordinator({
    adapter, calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal, stateMachine: StateMachine, reconciler,
    validator: successfulValidator(), clock: () => 4000, downloader: async () => {}
  });

  await assert.rejects(coordinator.start({ sessionId: 'resume-me' }), /simulated_tab_crash/);
  assert.equal(journal.calls.filter(call => call[0] === 'append').length, 1);

  shouldCrash = false;
  const resumed = await coordinator.resume('resume-me');
  assert.equal(resumed.stage, 'verified');
  assert.equal(journal.calls.filter(call => call[0] === 'create').length, 1);
  assert.deepEqual(journal.calls.filter(call => call[0] === 'append')
    .map(call => call[2].batch.batchIndex), [0, 1]);
});

test('resume never appends when the saved checkpoint cannot be located', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 'seek-fail', status: 'capturing', conversationKey: 'chat-1',
      lastCommittedCursor: { batchIndex: 9, scrollTop: 100 }
    },
    batches: [{ batchId: 'dom-9', batchIndex: 9, sourceKind: 'dom' }],
    occurrences: [
      { ...occurrence('u-9', 'user', 'q'), batchId: 'dom-9', batchIndex: 9,
        sourceKind: 'dom', positionInBatch: 0 },
      { ...occurrence('a-9', 'assistant', 'a'), batchId: 'dom-9', batchIndex: 9,
        sourceKind: 'dom', positionInBatch: 1 }
    ]
  });
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {
      verifyResume: async () => ({ conversationMatches: true, schemaMatches: true }),
      seekCheckpoint: async () => ({ found: false, reasonCode: 'checkpoint_not_found' })
    },
    calibrator: {}, journalClient: journal, stateMachine: StateMachine,
    reconciler: {}, validator: {}, downloader: async () => {}
  });

  await assert.rejects(coordinator.resume('seek-fail'), { message: 'checkpoint_not_found' });
  assert.equal(journal.calls.some(call => call[0] === 'append'), false);
});

test('resume turns a checkpoint already at the visible top into pending confirmation', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 'seek-at-top', status: 'capturing', conversationKey: 'chat-1',
      lastCommittedCursor: { batchIndex: 12, scrollTop: 0 }
    },
    batches: [{ batchId: 'dom-12', batchIndex: 12, sourceKind: 'dom' }],
    occurrences: [
      { ...occurrence('u-12', 'user', 'first q'), batchId: 'dom-12', batchIndex: 12,
        sourceKind: 'dom', positionInBatch: 0 },
      { ...occurrence('a-12', 'assistant', 'first a'), batchId: 'dom-12', batchIndex: 12,
        sourceKind: 'dom', positionInBatch: 1 }
    ]
  });
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {
      verifyResume: async () => ({ conversationMatches: true, schemaMatches: true }),
      seekCheckpoint: async () => ({
        found: true, topConfirmationRequired: true, matchedAnchorCount: 2
      })
    },
    calibrator: {}, journalClient: journal, stateMachine: StateMachine,
    reconciler: {}, validator: {}, downloader: async () => {}
  });

  await assert.rejects(
    coordinator.resume('seek-at-top'),
    { message: 'top_confirmation_required' }
  );
  assert.equal(journal.calls.filter(call => call[0] === 'top-pending').length, 1);
  assert.equal(journal.calls.some(call => call[0] === 'append'), false);
});

test('resume locates without writes then appends only the missing interval above checkpoint', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 'gap-resume', status: 'capturing', conversationKey: 'pinned-container',
      lastCommittedCursor: { batchIndex: 12, scrollTop: 0 },
      bottomEvidence: { proven: true }
    },
    batches: [{ batchId: 'dom-12', batchIndex: 12, sourceKind: 'dom' }],
    occurrences: [
      { ...occurrence('checkpoint-user', 'user', 'saved q'),
        batchId: 'dom-12', batchIndex: 12, sourceKind: 'dom', positionInBatch: 0 },
      { ...occurrence('checkpoint-ai', 'assistant', 'saved a'),
        batchId: 'dom-12', batchIndex: 12, sourceKind: 'dom', positionInBatch: 1 }
    ]
  });
  const container = scrollContainer(0);
  const fastBrowserWait = {
    initialState: () => ({}),
    nextWaitDecision: (state, sample) => sample.historyLoading
      ? { state, action: 'timeout', reasonCode: 'history_inactive_timeout' }
      : { state, action: 'continue', reasonCode: null }
  };
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: container.scrollTop >= 300
        ? [
            occurrence('checkpoint-user', 'user', 'saved q'),
            occurrence('checkpoint-ai', 'assistant', 'saved a')
          ]
        : container.scrollTop >= 150
          ? [occurrence('missing-middle', 'assistant', 'missing middle')]
          : [occurrence('true-first', 'user', 'true first')],
      diagnostics: [], scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fastBrowserWait
  );
  const coordinator = ContentV2.createV2Coordinator({
    adapter, calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal, stateMachine: StateMachine,
    reconciler: {}, validator: {}, downloader: async () => {}
  });

  await assert.rejects(
    coordinator.resume('gap-resume'),
    { message: 'top_confirmation_required' }
  );

  const appends = journal.calls.filter(call => call[0] === 'append');
  assert.deepEqual(appends.map(call => call[2].batch.batchIndex), [13, 14]);
  assert.deepEqual(appends.flatMap(call => (
    call[2].occurrences.map(item => item.sourceMessageId)
  )), ['missing-middle', 'true-first']);
  assert.equal(appends.some(call => call[2].occurrences.some(item => (
    item.sourceMessageId === 'checkpoint-user' || item.sourceMessageId === 'checkpoint-ai'
  ))), false);
  assert.equal(journal.calls.filter(call => call[0] === 'top-pending').length, 1);
  assert.deepEqual(journal.calls.filter(call => call[0] === 'phase').map(call => (
    call[2].capturePhase
  )), ['locating_checkpoint', 'capturing_gap']);
});

for (const [field, expectedCode] of [
  ['conversationMatches', 'conversation_changed'],
  ['schemaMatches', 'schema_changed']
]) {
  test(`resume blocks ${expectedCode} before collecting new evidence`, async () => {
    const journal = createFakeJournal({
      session: {
        sessionId: 's1', status: 'capturing', conversationKey: 'chat-1',
        lastCommittedCursor: { batchIndex: 4, scrollTop: 100 }
      }
    });
    const checks = { conversationMatches: true, schemaMatches: true, anchorMatches: true };
    checks[field] = false;
    const coordinator = ContentV2.createV2Coordinator({
      adapter: { verifyResume: async () => checks }, calibrator: {},
      journalClient: journal, stateMachine: StateMachine, reconciler: {},
      validator: {}, clock: () => 5000, downloader: async () => {}
    });

    await assert.rejects(coordinator.resume('s1'), { message: expectedCode });
    assert.equal(journal.calls.some(call => call[0] === 'append'), false);
  });
}

test('download refuses a failed formal validation and never calls the downloader', async () => {
  const journal = createFakeJournal({
    session: { sessionId: 's1', status: 'frozen' }, occurrences: [], blobs: []
  });
  let downloadCount = 0;
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {}, calibrator: {}, journalClient: journal, stateMachine: StateMachine,
    reconciler: { reconcileFrozenEvidence: async () => ({
      status: 'alignment_ambiguous', logicalMessages: [], exclusions: [],
      audit: {}, sequenceHash: 'empty'
    }) },
    validator: {
      validateExport: () => ({
        ok: false, blockingReasonCodes: ['coverage_gap'], sequenceHash: null
      }),
      createAuditSummary: () => ({}),
      serializeMarkdown: () => { throw new Error('must_not_serialize'); }
    },
    clock: () => 6000,
    downloader: async () => { downloadCount += 1; }
  });

  await assert.rejects(coordinator.download('s1'), { message: 'coverage_gap' });
  assert.equal(downloadCount, 0);
});

test('current journal snapshot reads evidence and downloads without mutating the journal', async () => {
  const journal = createFakeJournal({
    session: { sessionId: 'capturing-1', status: 'capturing', sourceTitle: '半年对话' },
    batches: [{ batchId: 'b1', batchIndex: 0, clientHeight: 600 }],
    occurrences: [{
      occurrenceId: 'u1', batchId: 'b1', batchIndex: 0, positionInBatch: 0,
      role: 'user', contentMarkdown: '已提交问题'
    }]
  });
  const calls = [];
  let downloaded = null;
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {}, calibrator: {}, journalClient: journal, stateMachine: StateMachine,
    reconciler: {}, validator: {}, clock: () => Date.parse('2026-07-24T00:00:00.000Z'),
    readableJournalCore: {
      organizeEvidence(evidence) {
        calls.push(['organize', evidence.session.sessionId]);
        return {
          messages: [{ role: 'user', contentMarkdown: '已提交问题' }],
          report: { batchCount: 1, logicalMessageCount: 1 }
        };
      },
      serializeInspectionMarkdown(input) {
        calls.push(['serialize', input.evidence.session.status, input.exportedAt]);
        return '# 当前日志检查稿';
      }
    },
    downloader: async (markdown, metadata) => {
      calls.push(['download', markdown]);
      downloaded = { markdown, metadata };
      return { downloaded: true };
    }
  });

  const result = await coordinator.downloadCurrentJournal('capturing-1');

  assert.deepEqual(result, { downloaded: true });
  assert.deepEqual(journal.calls.map(item => item[0]), ['load']);
  assert.deepEqual(calls.map(item => item[0]), ['organize', 'serialize', 'download']);
  assert.match(downloaded.metadata.title, /当前日志检查稿/);
});

test('closed segment downloads a Markdown inspection file marked non-full', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 'segment-1', taskId: 'task-1', segmentIndex: 0,
      segmentStatus: 'complete', segmentStopReason: 'turn_limit',
      completeTurnCount: 1, sourceTitle: 'Long chat', status: 'frozen'
    },
    occurrences: [
      occurrence('u1', 'user', 'Question'), occurrence('a1', 'assistant', 'Answer')
    ]
  });
  let downloaded = '';
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {}, calibrator: {}, journalClient: journal, stateMachine: StateMachine,
    reconciler: { reconcileFrozenEvidence: async () => ({
      status: 'ok', sequenceHash: 'segment-hash',
      logicalMessages: [
        { role: 'user', contentMarkdown: 'Question', sourceMessageIds: ['u1'] },
        { role: 'assistant', contentMarkdown: 'Answer', sourceMessageIds: ['a1'] }
      ]
    }) },
    validator: require('../export-v2-validator.js'),
    downloader: async markdown => { downloaded = markdown; return { downloaded: true }; }
  });

  await coordinator.downloadSegment('segment-1');
  assert.match(downloaded, /full_export_proven: false/);
  assert.match(downloaded, /stop_reason: "turn_limit"/);
});

test('whole task download is blocked when the true top is unproven', async () => {
  const journal = createFakeJournal({
    session: {
      sessionId: 'segment-1', taskId: 'task-1', segmentIndex: 0,
      segmentStatus: 'complete', status: 'frozen',
      bottomEvidence: { proven: true }, topEvidence: {}
    },
    occurrences: [
      occurrence('u1', 'user', 'Question'), occurrence('a1', 'assistant', 'Answer')
    ]
  });
  await journal.createTask({
    taskId: 'task-1', conversationKey: 'chat-1',
    status: 'waiting_manual_handoff', segmentIds: ['segment-1']
  });
  let downloadCount = 0;
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {}, calibrator: {}, journalClient: journal, stateMachine: StateMachine,
    reconciler: { reconcileFrozenEvidence: async () => ({
      status: 'ok', sequenceHash: 'same',
      logicalMessages: [
        { role: 'user', contentMarkdown: 'Question', sourceMessageIds: ['u1'] },
        { role: 'assistant', contentMarkdown: 'Answer', sourceMessageIds: ['a1'] }
      ]
    }) },
    validator: require('../export-v2-validator.js'),
    downloader: async () => { downloadCount += 1; }
  });

  await assert.rejects(
    coordinator.downloadSegmentedTask('task-1'),
    { message: 'top_unproven' }
  );
  assert.equal(downloadCount, 0);
});

function fakeBrowserWindow() {
  return {
    location: {
      href: 'https://www.doubao.com/chat/pinned-container',
      origin: 'https://www.doubao.com'
    },
    document: { title: 'Pinned container test' },
    addEventListener() {}
  };
}

function fakeCaptureStateMachine() {
  return {
    initialState: () => ({}),
    nextWaitDecision: state => ({ state, action: 'continue' })
  };
}

function scrollContainer(scrollTop = 700) {
  return {
    scrollTop,
    scrollHeight: 1000,
    clientHeight: 300,
    isConnected: true
  };
}

test('browser older-move planning is read-only until explicitly committed', async () => {
  const container = scrollContainer(700);
  const writes = [];
  let storedTop = container.scrollTop;
  Object.defineProperty(container, 'scrollTop', {
    get: () => storedTop,
    set(value) {
      storedTop = Number(value);
      writes.push(storedTop);
    }
  });
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: [occurrence('u1', 'user', 'question')],
      diagnostics: [], scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fakeCaptureStateMachine()
  );
  await adapter.confirmBottom();
  writes.length = 0;
  container.scrollTop = 700;
  writes.length = 0;

  const plan = adapter.planOlderMove();
  assert.equal(plan.requestedTop, 550);
  assert.deepEqual(writes, []);
  await adapter.commitPlannedMove(plan);
  assert.deepEqual(writes, [550]);
});

test('browser resume never writes a stale saved scroll coordinate', async () => {
  const container = scrollContainer(500);
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: [], diagnostics: [], scrollContainer: container
    })
  };
  const stateMachine = {
    initialState: () => ({}),
    nextWaitDecision: (state, sample) => sample.historyLoading
      ? { state, action: 'timeout', reasonCode: 'history_inactive_timeout' }
      : { state, action: 'continue', reasonCode: null }
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, stateMachine
  );

  const result = await adapter.verifyResume({
    session: {
      conversationKey: 'pinned-container',
      lastCommittedCursor: { batchIndex: 1346, scrollTop: 0 }
    }
  });

  assert.equal(result.conversationMatches, true);
  assert.equal(container.scrollTop, 500);
});

test('browser capture keeps using the scroll container proven at session bottom', async () => {
  const first = scrollContainer();
  const second = scrollContainer(600);
  let found = first;
  const doubaoAdapter = {
    findScrollContainer: () => found,
    collectVisibleOccurrences: () => ({
      occurrences: [{
        role: 'user', sourceId: 'm1', contentHash: 'h1', contentMarkdown: 'question'
      }],
      diagnostics: [],
      scrollContainer: first
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fakeCaptureStateMachine()
  );

  await adapter.confirmBottom();
  found = second;
  const trace = await adapter.moveOlder();

  assert.equal(first.scrollTop, 550);
  assert.equal(second.scrollTop, 600);
  assert.deepEqual(trace, {
    containerStable: true,
    beforeMove: { scrollTop: 700, scrollHeight: 1000, clientHeight: 300 },
    requestedTop: 550,
    afterWrite: { scrollTop: 550, scrollHeight: 1000, clientHeight: 300 }
  });
  first.scrollTop = 0;
  second.scrollTop = 50;
  assert.deepEqual(await adapter.confirmTop(), {
    proven: false,
    confirmationRequired: true,
    kind: 'dom_top_requires_confirmation',
    scrollHeight: 1000
  });
});

test('browser top waiting uses history inactivity and requests confirmation on timeout', async () => {
  const container = scrollContainer();
  const waitSamples = [];
  const stateMachine = {
    initialState: () => ({}),
    nextWaitDecision(state, sample) {
      waitSamples.push(sample);
      return sample.historyLoading
        ? { state, action: 'timeout', reasonCode: 'history_inactive_timeout' }
        : { state, action: 'continue', reasonCode: null };
    }
  };
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: [{
        role: 'user', sourceId: 'm1', contentHash: 'h1', contentMarkdown: 'question'
      }],
      diagnostics: [],
      scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, stateMachine
  );

  await adapter.confirmBottom();
  container.scrollTop = 0;
  const stable = await adapter.captureStableBatch({ batchIndex: 8, state: {} });

  assert.equal(waitSamples.filter(sample => sample.historyLoading).length, 1);
  assert.equal(waitSamples.at(-1).historyLoading, true);
  assert.equal(stable.atTop, true);
  assert.equal(stable.topConfirmationRequired, true);
  assert.equal(stable.topSettled, false);
});

test('browser resume seek proves the checkpoint before returning the next older window', async () => {
  const container = scrollContainer(700);
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: container.scrollTop >= 700
        ? [
            occurrence('checkpoint-user', 'user', 'q'),
            occurrence('checkpoint-ai', 'assistant', 'a')
          ]
        : [
            occurrence('older-user', 'user', 'older q'),
            occurrence('older-ai', 'assistant', 'older a')
          ],
      diagnostics: [],
      scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fakeCaptureStateMachine()
  );
  await adapter.verifyResume({
    session: {
      conversationKey: 'pinned-container',
      lastCommittedCursor: { batchIndex: 8, scrollTop: 700 }
    }
  });

  const result = await adapter.seekCheckpoint({
    checkpoint: {
      anchors: [
        { sourceMessageId: 'checkpoint-user', role: 'user' },
        { sourceMessageId: 'checkpoint-ai', role: 'assistant' }
      ]
    },
    state: {},
    batchIndex: 9
  });

  assert.equal(result.found, true);
  assert.equal(result.matchedAnchorCount, 2);
  assert.deepEqual(result.nextStable.occurrences.map(item => item.sourceMessageId), [
    'older-user', 'older-ai'
  ]);
  assert.equal(container.scrollTop, 550);
});

test('browser resume seek does not call geometric progress inside one long reply a cycle', async () => {
  const container = scrollContainer(700);
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: container.scrollTop >= 550
        ? [occurrence('long-ai', 'assistant', 'same long answer')]
        : container.scrollTop >= 400
          ? [
              occurrence('checkpoint-user', 'user', 'q'),
              occurrence('checkpoint-ai', 'assistant', 'a')
            ]
          : [
              occurrence('older-user', 'user', 'older q'),
              occurrence('older-ai', 'assistant', 'older a')
            ],
      diagnostics: [],
      scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fakeCaptureStateMachine()
  );
  await adapter.verifyResume({
    session: {
      conversationKey: 'pinned-container',
      lastCommittedCursor: { batchIndex: 8, scrollTop: 700 }
    }
  });

  const result = await adapter.seekCheckpoint({
    checkpoint: {
      anchors: [
        { sourceMessageId: 'checkpoint-user', role: 'user' },
        { sourceMessageId: 'checkpoint-ai', role: 'assistant' }
      ]
    },
    state: {},
    batchIndex: 9
  });

  assert.equal(result.found, true);
  assert.deepEqual(result.nextStable.occurrences.map(item => item.sourceMessageId), [
    'older-user', 'older-ai'
  ]);
  assert.equal(container.scrollTop, 250);
});

test('browser resume seek reports a matched checkpoint already at the visible top', async () => {
  const container = scrollContainer(0);
  const stateMachine = {
    initialState: () => ({}),
    nextWaitDecision: (state, sample) => sample.historyLoading
      ? { state, action: 'timeout', reasonCode: 'history_inactive_timeout' }
      : { state, action: 'continue', reasonCode: null }
  };
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: [
        occurrence('checkpoint-user', 'user', 'first q'),
        occurrence('checkpoint-ai', 'assistant', 'first a')
      ],
      diagnostics: [], scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, stateMachine
  );
  await adapter.verifyResume({
    session: {
      conversationKey: 'pinned-container',
      lastCommittedCursor: { batchIndex: 8, scrollTop: 0 }
    }
  });

  const result = await adapter.seekCheckpoint({
    checkpoint: {
      anchors: [
        { sourceMessageId: 'checkpoint-user', role: 'user' },
        { sourceMessageId: 'checkpoint-ai', role: 'assistant' }
      ]
    },
    state: {}, batchIndex: 9
  });

  assert.equal(result.found, true);
  assert.equal(result.topConfirmationRequired, true);
  assert.equal(result.matchedAnchorCount, 2);
});

test('hybrid checkpoint seek scans newer from true top then returns the older gap window', async () => {
  const container = scrollContainer(0);
  const stateMachine = {
    initialState: () => ({}),
    nextWaitDecision: (state, sample) => sample.historyLoading
      ? { state, action: 'timeout', reasonCode: 'history_inactive_timeout' }
      : { state, action: 'continue', reasonCode: null }
  };
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: container.scrollTop >= 300
        ? [
            occurrence('checkpoint-user', 'user', 'saved q'),
            occurrence('checkpoint-ai', 'assistant', 'saved a')
          ]
        : container.scrollTop >= 150
          ? [occurrence('missing-middle', 'assistant', 'missing middle')]
          : [occurrence('true-first', 'user', 'true first')],
      diagnostics: [], scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, stateMachine
  );
  await adapter.verifyResume({ session: { conversationKey: 'pinned-container' } });

  const result = await adapter.seekCheckpoint({
    checkpoint: { anchors: [
      { sourceMessageId: 'checkpoint-user', role: 'user' },
      { sourceMessageId: 'checkpoint-ai', role: 'assistant' }
    ] },
    state: {}, batchIndex: 1347
  });

  assert.equal(result.found, true);
  assert.equal(result.searchDirection, 'newer');
  assert.deepEqual(result.nextStable.occurrences.map(item => item.sourceMessageId), [
    'missing-middle'
  ]);
  assert.equal(container.scrollTop, 150);
});

test('hybrid checkpoint seek reaches bottom then falls back toward older history', async () => {
  const container = scrollContainer(300);
  const stateMachine = {
    initialState: () => ({}),
    nextWaitDecision: (state, sample) => sample.historyLoading
      ? { state, action: 'timeout', reasonCode: 'history_inactive_timeout' }
      : { state, action: 'continue', reasonCode: null }
  };
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: container.scrollTop > 250
        ? [occurrence(`newer-${container.scrollTop}`, 'assistant', 'newer')]
        : container.scrollTop > 100
          ? [
              occurrence('checkpoint-user', 'user', 'saved q'),
              occurrence('checkpoint-ai', 'assistant', 'saved a')
            ]
          : [occurrence('older-gap', 'user', 'older gap')],
      diagnostics: [], scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, stateMachine
  );
  await adapter.verifyResume({ session: { conversationKey: 'pinned-container' } });

  const result = await adapter.seekCheckpoint({
    checkpoint: { anchors: [
      { sourceMessageId: 'checkpoint-user', role: 'user' },
      { sourceMessageId: 'checkpoint-ai', role: 'assistant' }
    ] },
    state: {}, batchIndex: 1347
  });

  assert.equal(result.found, true);
  assert.equal(result.searchDirection, 'older_fallback');
  assert.deepEqual(result.nextStable.occurrences.map(item => item.sourceMessageId), [
    'older-gap'
  ]);
});

test('browser capture rejects a visible batch from a different scroll container', async () => {
  const first = scrollContainer();
  const second = scrollContainer(500);
  let visible = first;
  const doubaoAdapter = {
    findScrollContainer: () => first,
    collectVisibleOccurrences: () => ({
      occurrences: [{
        role: 'user', sourceId: 'm1', contentHash: 'h1', contentMarkdown: 'question'
      }],
      diagnostics: [],
      scrollContainer: visible
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fakeCaptureStateMachine()
  );

  await adapter.confirmBottom();
  visible = second;

  await assert.rejects(
    adapter.captureStableBatch({ batchIndex: 1, state: {} }),
    { message: 'scroll_container_changed' }
  );
});

test('browser capture rejects a detached pinned scroll container', async () => {
  const container = scrollContainer();
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: [{
        role: 'user', sourceId: 'm1', contentHash: 'h1', contentMarkdown: 'question'
      }],
      diagnostics: [],
      scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fakeCaptureStateMachine()
  );

  await adapter.confirmBottom();
  container.isConnected = false;

  await assert.rejects(adapter.moveOlder(), { message: 'scroll_container_changed' });
});

test('browser in-situ recovery keeps a successful candidate until explicitly restored', async () => {
  const container = scrollContainer(700);
  const writes = [];
  let storedTop = container.scrollTop;
  Object.defineProperty(container, 'scrollTop', {
    get: () => storedTop,
    set(value) {
      storedTop = Number(value);
      writes.push(storedTop);
    }
  });
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => ({
      occurrences: [{
        role: 'assistant', sourceId: storedTop === 8048 ? 'source-b' : 'source-a',
        contentHash: storedTop === 8048 ? 'hash-b' : 'hash-a',
        contentMarkdown: storedTop === 8048 ? 'answer-b' : 'answer-a'
      }],
      diagnostics: [],
      scrollContainer: container
    })
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fakeCaptureStateMachine()
  );

  await adapter.confirmBottom();
  writes.length = 0;
  container.scrollHeight = 65849;
  container.clientHeight = 514;
  container.scrollTop = 65335;
  writes.length = 0;
  const result = await adapter.probeCoordinateRecovery({
    candidateTop: 8048,
    resetTop: 65335,
    batchIndex: 224,
    state: {}
  });

  assert.equal(result.containerStable, true);
  assert.equal(result.afterWrite.scrollTop, 8048);
  assert.equal(result.candidate.scroll.scrollTop, 8048);
  assert.equal(result.candidate.occurrences[0].sourceId, 'source-b');
  assert.deepEqual(writes, [8048]);
  assert.equal(container.scrollTop, 8048);

  await adapter.restoreCoordinateRecovery({ resetTop: 65335 });

  assert.deepEqual(writes, [8048, 65335]);
  assert.equal(container.scrollTop, 65335);
});

test('browser in-situ recovery restores the reset position when candidate sampling throws', async () => {
  const container = scrollContainer(700);
  const writes = [];
  let storedTop = container.scrollTop;
  Object.defineProperty(container, 'scrollTop', {
    get: () => storedTop,
    set(value) {
      storedTop = Number(value);
      writes.push(storedTop);
    }
  });
  const doubaoAdapter = {
    findScrollContainer: () => container,
    collectVisibleOccurrences: () => {
      if (storedTop === 8048) throw new Error('candidate_sample_failed');
      return {
        occurrences: [{
          role: 'user', sourceId: 'source-a', contentHash: 'hash-a',
          contentMarkdown: 'question-a'
        }],
        diagnostics: [],
        scrollContainer: container
      };
    }
  };
  const adapter = ContentV2.createBrowserAdapter(
    fakeBrowserWindow(), doubaoAdapter, fakeCaptureStateMachine()
  );

  await adapter.confirmBottom();
  writes.length = 0;
  container.scrollHeight = 18487;
  container.clientHeight = 514;
  container.scrollTop = 17973;
  writes.length = 0;

  await assert.rejects(adapter.probeCoordinateRecovery({
    candidateTop: 8048,
    resetTop: 17973,
    batchIndex: 41,
    state: {}
  }), { message: 'candidate_sample_failed' });
  assert.deepEqual(writes, [8048, 17973]);
  assert.equal(container.scrollTop, 17973);
});

test('capture continuity failures have distinct safe Chinese explanations', () => {
  assert.equal(
    ContentV2.formatCaptureReason('scroll_container_changed'),
    '豆包在采集中替换了滚动容器，进度已保存'
  );
  assert.equal(
    ContentV2.formatCaptureReason('capture_cycle_detected'),
    '检测到页面重新进入已采集内容，已停止重复写入并保存进度'
  );
  assert.equal(ContentV2.formatCaptureReason('coverage_gap'), 'coverage_gap');
});

test('anonymous capture diagnostic formatter contains classification and geometry only', () => {
  const formatted = ContentV2.formatCaptureDiagnostic({
    classification: 'coordinate_rebase',
    batchIndex: 87,
    containerStable: true,
    beforeTop: 320,
    requestedTop: 170,
    afterWriteTop: 170,
    stableTop: 4910,
    beforeHeight: 8420,
    stableHeight: 8432,
    privateText: 'PRIVATE MESSAGE',
    sourceMessageId: 'secret-source'
  });

  assert.equal(
    formatted,
    'coordinate_rebase · 第 87 批 · 位置 320→请求170→写后170→稳定4910' +
      ' · 高度 8420→8432 · 容器相同'
  );
  assert.doesNotMatch(formatted, /PRIVATE|secret|sourceMessageId|privateText/);
});

test('capture diagnostic formatter appends only the bounded in-situ recovery witness', () => {
  const formatted = ContentV2.formatCaptureDiagnostic({
    classification: 'coordinate_rebase',
    batchIndex: 224,
    containerStable: true,
    beforeTop: 168,
    requestedTop: 0,
    afterWriteTop: 0,
    stableTop: 65335,
    beforeHeight: 57969,
    stableHeight: 65849,
    recoveryWitness: {
      status: 'verified', reasonCode: null, candidateTop: 8048,
      observedTop: 8048, positionErrorPx: 0, sharedAnchorCount: 2,
      probeWriteTop: 8048, probeWriteHeight: 65849,
      probeStableHeight: 80428, probeHeightGrowth: 14579,
      sourceMessageId: 'secret-source', contentMarkdown: 'PRIVATE MESSAGE'
    }
  });

  assert.match(formatted, /恢复 verified/);
  assert.match(formatted, /候选8048→实际8048/);
  assert.match(formatted, /误差0px/);
  assert.match(formatted, /匿名锚点2/);
  assert.match(formatted, /探针写后8048/);
  assert.match(formatted, /探针高度65849→80428/);
  assert.match(formatted, /二次增长14579px/);
  assert.doesNotMatch(formatted, /PRIVATE|secret|sourceMessageId|contentMarkdown/);
});

test('browser controller forwards anonymous cycle diagnostics to page status', async () => {
  const statuses = [];
  const failure = new Error('capture_cycle_detected');
  failure.diagnostic = {
    classification: 'history_prepend_anchor', batchIndex: 9, containerStable: true
  };
  const controller = ContentV2.createBrowserActionController({
    coordinator: {
      start: async () => { throw failure; },
      resume: async () => { throw new Error('unused'); }
    },
    createSessionId: () => 'diagnostic-session',
    onStatus: value => statuses.push(value)
  });

  await controller.handle('exportChatV2', {});
  await controller.whenIdle();

  assert.equal(statuses.at(-1).reasonCode, 'capture_cycle_detected');
  assert.deepEqual(statuses.at(-1).diagnostic, failure.diagnostic);
});

test('browser action controller acknowledges a long export immediately and prevents duplicates', async () => {
  let resolveCapture;
  const capture = new Promise(resolve => { resolveCapture = resolve; });
  const calls = [];
  const controller = ContentV2.createBrowserActionController({
    coordinator: {
      async start(input) {
        calls.push(['start', input]);
        return capture;
      },
      async download(sessionId, metadata) {
        calls.push(['download', sessionId, metadata]);
      },
      async resume() { throw new Error('unused'); },
      async reprocess() { throw new Error('unused'); }
    },
    createSessionId: () => 'generated-session',
    onStatus: status => calls.push(['status', status.stage])
  });

  const started = await controller.handle('exportChatV2', { title: 'Long chat' });
  assert.deepEqual(started, { started: true, sessionId: 'generated-session' });
  assert.deepEqual(await controller.handle('exportChatV2', {}), {
    started: false, alreadyRunning: true, code: 'export_in_progress'
  });
  assert.deepEqual(calls.slice(0, 2), [
    ['status', 'starting'],
    ['start', { title: 'Long chat', sessionId: 'generated-session' }]
  ]);

  resolveCapture({ sessionId: 'generated-session', stage: 'verified' });
  await controller.whenIdle();
  assert.deepEqual(calls.at(-2), [
    'download', 'generated-session', { title: 'Long chat', sessionId: 'generated-session' }
  ]);
  assert.deepEqual(calls.at(-1), ['status', 'verified']);
});

test('journal reprocess and download actions remain explicit and do not delete logs', async () => {
  const calls = [];
  const controller = ContentV2.createBrowserActionController({
    coordinator: {
      async reopenFalseTop(sessionId) {
        calls.push(['reopen', sessionId]);
        return { status: 'capturing' };
      },
      async confirmVisibleFirstMessage(sessionId) {
        calls.push(['confirm-top', sessionId]);
        return { validation: { ok: true } };
      },
      async reprocess(sessionId) {
        calls.push(['reprocess', sessionId]);
        return { validation: { ok: true } };
      },
      async download(sessionId) {
        calls.push(['download', sessionId]);
        return { downloaded: true };
      }
    },
    onStatus: () => {}
  });

  assert.deepEqual(await controller.handle('reconcileJournalV2', { sessionId: 's1' }), {
    validation: { ok: true },
    run: {
      status: null, blockingReasonCodes: [], sequenceHash: null, audit: null
    }
  });
  assert.deepEqual(await controller.handle('downloadJournalV2', { sessionId: 's1' }), {
    downloaded: true
  });
  assert.deepEqual(await controller.handle('reopenFalseTopV2', { sessionId: 's1' }), {
    status: 'capturing'
  });
  assert.deepEqual(await controller.handle('confirmVisibleFirstMessageV2', {
    sessionId: 's1'
  }), { validation: { ok: true } });
  assert.deepEqual(calls, [
    ['reprocess', 's1'], ['download', 's1'], ['reopen', 's1'], ['confirm-top', 's1']
  ]);
});

test('browser controller routes current journal download directly to its read-only action', async () => {
  const calls = [];
  const controller = ContentV2.createBrowserActionController({
    coordinator: {
      async downloadCurrentJournal(sessionId, metadata) {
        calls.push([sessionId, metadata]);
        return { downloaded: true };
      }
    }
  });

  const result = await controller.handle('downloadCurrentJournalV2', {
    sessionId: 'capturing-1', title: '半年对话'
  });

  assert.deepEqual(result, { downloaded: true });
  assert.deepEqual(calls, [[
    'capturing-1', { sessionId: 'capturing-1', title: '半年对话' }
  ]]);
});

test('browser controller runs one probe and blocks export until it restores', async () => {
  let finishProbe;
  const probePromise = new Promise(resolve => { finishProbe = resolve; });
  const controller = ContentV2.createBrowserActionController({
    coordinator: {
      start: async () => ({ stage: 'verified' }),
      download: async () => {}
    },
    probeRunner: { run: () => probePromise },
    createSessionId: () => 's1'
  });

  const pending = controller.handle('diagnoseVirtualList');
  assert.deepEqual(await controller.handle('exportChatV2'), {
    started: false, alreadyRunning: true, code: 'probe_in_progress'
  });
  finishProbe({ classification: 'normal_translation', restored: true, restoreErrorPx: 0 });
  assert.equal((await pending).classification, 'normal_translation');
});

test('browser controller rejects a probe while export is active', async () => {
  let finishExport;
  const controller = ContentV2.createBrowserActionController({
    coordinator: {
      start: () => new Promise(resolve => { finishExport = resolve; }),
      download: async () => {}
    },
    probeRunner: { run: async () => ({ classification: 'unused' }) },
    createSessionId: () => 's1'
  });

  await controller.handle('exportChatV2');
  await assert.rejects(controller.handle('diagnoseVirtualList'), {
    message: 'export_in_progress'
  });
  finishExport({ stage: 'failed' });
  await controller.whenIdle();
});

test('browser controller runs the coordinate recovery probe as an isolated diagnostic', async () => {
  const calls = [];
  const controller = ContentV2.createBrowserActionController({
    coordinator: {
      start: async () => ({ stage: 'failed' }),
      download: async () => {}
    },
    probeRunner: { run: async () => ({ classification: 'unused' }) },
    recoveryProbeRunner: {
      run: async () => {
        calls.push('recovery');
        return { classification: 'recovery_verified', candidateTop: 8048 };
      }
    }
  });

  const result = await controller.handle('diagnoseCoordinateRecovery');
  assert.equal(result.classification, 'recovery_verified');
  assert.equal(result.candidateTop, 8048);
  assert.deepEqual(calls, ['recovery']);
});

test('browser controller routes segmented start, probe, and continue actions', async () => {
  const calls = [];
  const coordinator = {
    async startSegmented(input) {
      calls.push(['start', input]);
      return { stage: 'waiting_manual_handoff', segmentStopReason: 'turn_limit' };
    },
    async probeSegmentHandoff(taskId) {
      calls.push(['probe', taskId]);
      return { status: 'verified', matchedTurnCount: 5 };
    },
    async continueSegmentedExport(taskId, input) {
      calls.push(['continue', taskId, input]);
      return { stage: 'task_complete', segmentStopReason: 'conversation_top' };
    }
  };
  const controller = ContentV2.createBrowserActionController({ coordinator });

  assert.deepEqual(await controller.handle('startSegmentedExportV2', {
    taskId: 'task-1', sessionId: 'segment-1'
  }), { started: true, taskId: 'task-1', sessionId: 'segment-1' });
  await controller.whenIdle();
  assert.deepEqual(await controller.handle('probeSegmentHandoffV2', {
    taskId: 'task-1'
  }), { status: 'verified', matchedTurnCount: 5 });
  assert.deepEqual(await controller.handle('continueSegmentedExportV2', {
    taskId: 'task-1', sessionId: 'segment-2'
  }), { started: true, taskId: 'task-1', sessionId: 'segment-2' });
  await controller.whenIdle();

  assert.deepEqual(calls.map(call => call[0]), ['start', 'probe', 'continue']);
});
