const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');

const ContentV2 = require('../content-v2.js');
const Journal = require('../export-v2-journal.js');
const StateMachine = require('../capture-state-machine.js');
const Reconciler = require('../reconciliation-core-v2.js');
const Validator = require('../export-v2-validator.js');

function shortDomOccurrences() {
  return [
    { occurrenceId: 'u1', sourceId: 'u1', role: 'user', contentMarkdown: '问题一' },
    { occurrenceId: 'a1', sourceId: 'a1', role: 'assistant', contentMarkdown: '回答一' },
    { occurrenceId: 'u2', sourceId: 'u2', role: 'user', contentMarkdown: '问题二' },
    { occurrenceId: 'a2', sourceId: 'a2', role: 'assistant', contentMarkdown: '回答二' }
  ];
}

test('a one-window short chat passes through real IndexedDB, reconciliation, and validation', async () => {
  const journal = Journal.createJournal({
    indexedDB: new IDBFactory(), IDBKeyRange, cryptoApi: webcrypto,
    clock: (() => { let now = 1000; return () => ++now; })()
  });
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {
      identifyConversation: async () => ({
        conversationKey: 'short-chat', sourceTitle: '短对话', baselineUserCount: 0
      }),
      confirmBottom: async () => ({ proven: true, kind: 'stable_bottom' }),
      captureStableBatch: async () => ({
        occurrences: shortDomOccurrences(),
        cursor: { batchIndex: 0, scrollTop: 0 },
        scroll: { scrollTop: 0, scrollHeight: 600, clientHeight: 600 },
        stableSampleCount: 3, wrapperCount: 4, diagnostics: [], atTop: true
      }),
      takeStructuredCandidates: () => [],
      confirmTop: async () => ({ proven: true, kind: 'stable_dom_top' })
    },
    calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler: Reconciler,
    validator: Validator,
    clock: (() => { let now = 2000; return () => ++now; })(),
    downloader: async () => {}
  });

  const result = await coordinator.start({ sessionId: 'short-session' });

  assert.equal(result.stage, 'verified', JSON.stringify(result.validation));
  assert.deepEqual(result.validation.blockingReasonCodes, []);
  assert.deepEqual(result.validation.roleCounts, { user: 2, assistant: 2 });
  assert.deepEqual(result.messages.map(item => item.contentMarkdown), [
    '问题一', '回答一', '问题二', '回答二'
  ]);
});

test('two stable overlapping viewports without source IDs produce one verified path', async () => {
  const journal = Journal.createJournal({
    indexedDB: new IDBFactory(), IDBKeyRange, cryptoApi: webcrypto,
    clock: (() => { let now = 3000; return () => ++now; })()
  });
  let batchIndex = 0;
  const batches = [
    {
      occurrences: [
        { occurrenceId: 'u2-new', role: 'user', contentMarkdown: '问题二' },
        { occurrenceId: 'a2-new', role: 'assistant', contentMarkdown: '回答二' }
      ],
      cursor: { batchIndex: 0, scrollTop: 400 },
      scroll: { scrollTop: 400, scrollHeight: 1000, clientHeight: 600 },
      stableSampleCount: 3, wrapperCount: 2, diagnostics: [], atTop: false
    },
    {
      occurrences: [
        { occurrenceId: 'u1-old', role: 'user', contentMarkdown: '问题一' },
        { occurrenceId: 'a1-old', role: 'assistant', contentMarkdown: '回答一' },
        { occurrenceId: 'u2-old', role: 'user', contentMarkdown: '问题二' },
        { occurrenceId: 'a2-old', role: 'assistant', contentMarkdown: '回答二' }
      ],
      cursor: { batchIndex: 1, scrollTop: 0 },
      scroll: { scrollTop: 0, scrollHeight: 1000, clientHeight: 600 },
      stableSampleCount: 3, wrapperCount: 4, diagnostics: [], atTop: true
    }
  ];
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {
      identifyConversation: async () => ({ conversationKey: 'two-view-chat' }),
      confirmBottom: async () => ({ proven: true, kind: 'stable_bottom' }),
      captureStableBatch: async () => batches[batchIndex++],
      takeStructuredCandidates: () => [],
      moveOlder: async () => {},
      confirmTop: async () => ({ proven: true, kind: 'stable_dom_top' })
    },
    calibrator: { calibrate: () => ({ status: 'uncalibrated' }) },
    journalClient: journal,
    stateMachine: StateMachine,
    reconciler: Reconciler,
    validator: Validator,
    clock: (() => { let now = 4000; return () => ++now; })(),
    downloader: async () => {}
  });

  const result = await coordinator.start({ sessionId: 'two-view-session' });

  assert.equal(result.stage, 'verified', JSON.stringify(result.validation));
  assert.equal(result.validation.coverage.uniquePath, true);
  assert.deepEqual(result.messages.map(item => item.contentMarkdown), [
    '问题一', '回答一', '问题二', '回答二'
  ]);
});

test('readable current journal downloads committed batches without changing capture state', async () => {
  const journal = Journal.createJournal({
    indexedDB: new IDBFactory(), IDBKeyRange, cryptoApi: webcrypto,
    clock: (() => { let now = 5000; return () => ++now; })()
  });
  await journal.createSession({
    sessionId: 'draft-session', conversationKey: 'draft-chat',
    sourceTitle: '超长对话', status: 'capturing'
  });
  await journal.appendBatch('draft-session', {
    batch: { batchId: 'new', batchIndex: 0, sourceKind: 'dom', clientHeight: 600 },
    occurrences: [{
      occurrenceId: 'u2', sourceMessageId: 'u2', role: 'user',
      positionInBatch: 0, contentMarkdown: '新问题'
    }],
    cursor: { batchIndex: 0, scrollTop: 500 }
  });
  await journal.appendBatch('draft-session', {
    batch: { batchId: 'old', batchIndex: 1, sourceKind: 'dom', clientHeight: 600 },
    occurrences: [{
      occurrenceId: 'u1', sourceMessageId: 'u1', role: 'user',
      positionInBatch: 0, contentMarkdown: '旧问题'
    }],
    cursor: { batchIndex: 1, scrollTop: 200 }
  });
  let downloaded = null;
  const coordinator = ContentV2.createV2Coordinator({
    adapter: {}, calibrator: {}, journalClient: journal, stateMachine: StateMachine,
    reconciler: Reconciler, validator: Validator,
    clock: () => Date.parse('2026-07-24T00:00:00.000Z'),
    downloader: async (markdown, metadata) => {
      downloaded = { markdown, metadata };
      return { downloaded: true };
    }
  });

  await coordinator.downloadCurrentJournal('draft-session');

  assert.ok(downloaded.markdown.indexOf('旧问题') < downloaded.markdown.indexOf('新问题'));
  assert.match(downloaded.markdown, /full_export_proven: false/);
  const evidence = await journal.loadEvidence('draft-session');
  assert.equal(evidence.session.status, 'capturing');
  assert.equal(evidence.batches.length, 2);
  assert.equal(evidence.runs.length, 0);
});
