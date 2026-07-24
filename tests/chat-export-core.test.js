const test = require('node:test');
const assert = require('node:assert/strict');

const Core = require('../chat-export-core.js');

function message(role, contentMarkdown, sourceId, structuralSignature = '') {
  return Core.createMessage({ role, contentMarkdown, sourceId, structuralSignature });
}

function fragment(markdown, sourceId) {
  return Core.createMessage({
    role: 'assistant',
    sourceId,
    contentMarkdown: markdown,
    contentUnits: Core.createContentUnits(markdown),
    fragmentProtocol: 1
  });
}

function boundarySnapshot(scrollTop, messages, overrides = {}) {
  const snapshot = {
    scrollTop,
    scrollHeight: 5000,
    clientHeight: 500,
    url: 'https://www.doubao.com/chat/example',
    diagnostics: [],
    messages,
    ...overrides
  };
  snapshot.stability = overrides.stability || {
    stableSamples: 3,
    logicalSequenceHash: Core.sequenceHash(snapshot.messages),
    scrollTop: snapshot.scrollTop,
    scrollHeight: snapshot.scrollHeight,
    clientHeight: snapshot.clientHeight
  };
  return snapshot;
}

test('mergeOlderBatch prepends only unseen messages', () => {
  const a = message('user', 'A', '1');
  const b = message('assistant', 'B', '2');
  const c = message('user', 'C', '3');

  const result = Core.mergeOlderBatch([b, c], [a, b]);

  assert.equal(result.gap, false);
  assert.equal(result.overlap, 1);
  assert.deepEqual(result.messages.map(item => item.contentMarkdown), ['A', 'B', 'C']);
});

test('mergeOlderBatch supports nonnumeric stable IDs', () => {
  const a = message('user', 'A', 'msg-a8f');
  const b = message('assistant', 'B', 'msg-b9c');
  const c = message('user', 'C', 'msg-c0d');

  const result = Core.mergeOlderBatch([b, c], [a, b]);

  assert.equal(result.gap, false);
  assert.deepEqual(result.messages.map(item => item.sourceId), ['msg-a8f', 'msg-b9c', 'msg-c0d']);
});

test('batch overlap survives virtual rerender IDs and structure changes', () => {
  const oldRender = message('assistant', '同一回答', 'render-old', 'assistant-layout-v1');
  const newRender = message('assistant', '同一回答', 'render-new', 'assistant-layout-v2');
  const result = Core.mergeOlderBatch(
    [oldRender, message('user', '下一问', 'u2')],
    [message('user', '上一问', 'u1'), newRender]
  );

  assert.equal(result.gap, false);
  assert.equal(result.overlap, 1);
  assert.deepEqual(result.messages.map(item => item.contentMarkdown), ['上一问', '同一回答', '下一问']);
});

test('sequence hash stays stable when virtual rendering replaces message IDs', () => {
  const firstRender = [
    message('user', '问题', 'render-u-1'),
    message('assistant', '回答', 'render-a-1')
  ];
  const secondRender = [
    message('user', '问题', 'render-u-2'),
    message('assistant', '回答', 'render-a-2')
  ];

  assert.equal(Core.sequenceHash(firstRender), Core.sequenceHash(secondRender));
});

test('batch stability signature ignores rerender IDs but includes scroll geometry', () => {
  const first = [message('user', '问题', 'render-1')];
  const rerendered = [message('user', '问题', 'render-2')];
  const base = {
    oldest: Core.logicalMessageToken(first[0]),
    scrollTop: 1750,
    scrollHeight: 5000,
    clientHeight: 500
  };

  assert.equal(
    Core.batchStabilitySignature({ ...base, messages: first }),
    Core.batchStabilitySignature({ ...base, messages: rerendered })
  );
  assert.notEqual(
    Core.batchStabilitySignature({ ...base, messages: first }),
    Core.batchStabilitySignature({ ...base, messages: first, scrollHeight: 5100 })
  );
});

test('mergeOlderBatch refuses to concatenate a batch with no overlap', () => {
  const result = Core.mergeOlderBatch(
    [message('assistant', 'newest', 'new')],
    [message('user', 'oldest', 'old')]
  );

  assert.equal(result.gap, true);
  assert.equal(result.overlap, 0);
  assert.deepEqual(result.messages.map(item => item.contentMarkdown), ['newest']);
});

test('the same source ID with different content is not the same logical message', () => {
  const result = Core.mergeOlderBatch(
    [message('user', '新内容', 'recycled-slot')],
    [message('user', '旧内容', 'recycled-slot')]
  );

  assert.equal(result.gap, true);
  assert.equal(result.overlap, 0);
});

test('checkpoint can resume only when the current batch overlaps its oldest prefix', () => {
  const checkpoint = [
    message('user', 'A', '1'),
    message('assistant', 'B', '2'),
    message('user', 'C', '3')
  ];

  assert.equal(Core.canResumeFromCheckpoint(checkpoint, checkpoint.slice(0, 2)), true);
  assert.equal(Core.canResumeFromCheckpoint(
    checkpoint,
    [message('assistant', 'unrelated', 'other')]
  ), false);
});

test('scrolling within one very tall message still counts as collection progress', () => {
  assert.equal(Core.hasCollectionProgress(
    { scrollTop: 900, scrollHeight: 2000, oldest: 'same-message' },
    { scrollTop: 420, scrollHeight: 2000, oldest: 'same-message' }
  ), true);
  assert.equal(Core.hasCollectionProgress(
    { scrollTop: 900, scrollHeight: 2000, oldest: 'same-message' },
    { scrollTop: 900, scrollHeight: 2000, oldest: 'same-message' }
  ), false);
});

test('bridge retries are anchored to the last successful scroll position', () => {
  assert.deepEqual(Core.bridgeScrollAttempts(1000, 440, 100), [
    { scrollStep: 220, targetTop: 780 },
    { scrollStep: 110, targetTop: 890 },
    { scrollStep: 100, targetTop: 900 }
  ]);
});

test('bridge retries do not repeat the failed target and can bridge near the top', () => {
  const attempts = Core.bridgeScrollAttempts(50, 440, 100);
  assert.deepEqual(attempts, [
    { scrollStep: 27, targetTop: 23 },
    { scrollStep: 25, targetTop: 25 }
  ]);
  assert.equal(attempts.some(attempt => attempt.targetTop === 0), false);
  assert.deepEqual(Core.bridgeScrollAttempts(1000, 1), []);
});

test('a failed 100px step keeps bridging down to one pixel', () => {
  assert.deepEqual(Core.bridgeScrollAttempts(1000, 100), [
    { scrollStep: 50, targetTop: 950 },
    { scrollStep: 25, targetTop: 975 },
    { scrollStep: 12, targetTop: 988 },
    { scrollStep: 6, targetTop: 994 },
    { scrollStep: 3, targetTop: 997 },
    { scrollStep: 1, targetTop: 999 }
  ]);
});

test('an accepted bridge step recovers toward the preferred scroll step', () => {
  assert.equal(Core.nextAdaptiveScrollStep(50, 275), 100);
  assert.equal(Core.nextAdaptiveScrollStep(150, 275), 275);
  assert.equal(Core.nextAdaptiveScrollStep(275, 275), 275);
});

test('adaptive bridge retains the first sampled batch with real overlap', async () => {
  const sampledSteps = [];
  const result = await Core.resolveBatchGap({
    anchorTop: 1000,
    failedStep: 100,
    sampleAt: async attempt => {
      sampledSteps.push(attempt.scrollStep);
      return { sampledStep: attempt.scrollStep };
    },
    mergeBatch: batch => (
      batch.sampledStep === 25
        ? { gap: false, messages: ['retained-bridge'] }
        : { gap: true, messages: [] }
    )
  });

  assert.deepEqual(sampledSteps, [50, 25]);
  assert.equal(result.resolved, true);
  assert.equal(result.acceptedStep, 25);
  assert.deepEqual(result.batch, { sampledStep: 25 });
  assert.deepEqual(result.merge.messages, ['retained-bridge']);
});

test('adaptive bridge stops safely after a one-pixel sample still has no overlap', async () => {
  const result = await Core.resolveBatchGap({
    anchorTop: 1000,
    failedStep: 100,
    sampleAt: async attempt => ({ sampledStep: attempt.scrollStep }),
    mergeBatch: () => ({ gap: true, messages: [] })
  });

  assert.equal(result.resolved, false);
  assert.equal(result.acceptedStep, null);
  assert.equal(result.attempts.length, 6);
  assert.deepEqual(result.batch, { sampledStep: 1 });
  assert.equal(result.merge.gap, true);
});

test('stable adjacent virtual windows form a certified ordered merge', async () => {
  const older = boundarySnapshot(1749, [
    message('user', '旧问题', 'u1'),
    message('assistant', '旧回答', 'a1')
  ]);
  const newer = boundarySnapshot(1750, [
    message('user', '新问题', 'u2'),
    message('assistant', '新回答', 'a2')
  ]);
  const existing = newer.messages.concat(message('user', '最后问题', 'u3'));
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages: existing,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, true);
  assert.equal(result.reason, 'certified');
  assert.deepEqual(
    result.messages.map(item => item.sourceId),
    ['u1', 'a1', 'u2', 'a2', 'u3']
  );
});

test('pixel boundary rejects missing or mismatched one-way stability evidence', async () => {
  const older = boundarySnapshot(1749, [message('assistant', '旧回答', 'a1')]);
  const newer = boundarySnapshot(1750, [message('user', '新问题', 'u2')]);
  const changedNewer = boundarySnapshot(
    1750,
    [message('user', '变化后的问题', 'u2')],
    { stability: newer.stability }
  );
  const insufficientOlder = boundarySnapshot(1749, older.messages, {
    stability: { ...older.stability, stableSamples: 2 }
  });

  const changedResult = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: older,
    newerSnapshot: changedNewer
  });
  const insufficientResult = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: insufficientOlder,
    newerSnapshot: newer
  });

  assert.equal(changedResult.certified, false);
  assert.equal(changedResult.reason, 'unstable_newer_snapshot');
  assert.equal(insufficientResult.certified, false);
  assert.equal(insufficientResult.reason, 'unstable_older_snapshot');
});

test('pixel boundary rejects changed geometry or parsing diagnostics', async () => {
  const older = boundarySnapshot(1749, [message('assistant', '旧回答', 'a1')]);
  const newer = boundarySnapshot(1750, [message('user', '新问题', 'u2')]);
  const changedGeometry = boundarySnapshot(1749, older.messages, { scrollHeight: 5100 });
  const geometryResult = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: changedGeometry,
    newerSnapshot: newer
  });
  const diagnosticResult = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: boundarySnapshot(1749, older.messages, {
      diagnostics: [{ code: 'ambiguous_content_root' }]
    }),
    newerSnapshot: newer
  });

  assert.equal(geometryResult.certified, false);
  assert.equal(geometryResult.reason, 'geometry_changed');
  assert.equal(diagnosticResult.certified, false);
  assert.equal(diagnosticResult.reason, 'diagnostics_present');
});

test('pixel boundary rejects missing source IDs', async () => {
  const newer = boundarySnapshot(1750, [message('user', '新问题', 'shared')]);
  const missing = boundarySnapshot(1749, [message('assistant', '旧回答', null)]);
  const missingResult = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: missing,
    newerSnapshot: newer
  });

  assert.equal(missingResult.certified, false);
  assert.equal(missingResult.reason, 'missing_source_id');
});

test('pixel boundary rekeys a reused source ID with different role or content', async () => {
  const newer = boundarySnapshot(1750, [message('user', '新问题', 'recycled-slot')]);
  const older = boundarySnapshot(1749, [message('assistant', '旧回答', 'recycled-slot')]);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, true);
  assert.equal(result.classification.reusedSourceIdCount, 1);
  assert.equal(result.classification.verifiedAnchorCount, 0);
  assert.notEqual(result.messages[0].sourceId, result.messages[1].sourceId);
  assert.deepEqual(result.messages.map(item => item.role), ['assistant', 'user']);
});

test('pixel boundary rekeys a source ID reused by different content in the same role', async () => {
  const existingMessages = [message('user', '新窗口问题', 'recycled-user-slot')];
  const newer = boundarySnapshot(1750, existingMessages);
  const older = boundarySnapshot(1749, [
    message('user', '旧窗口问题', 'recycled-user-slot'),
    fragment('旧窗口回答', 'older-answer')
  ]);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, true);
  assert.equal(result.classification.reusedSourceIdCount, 1);
  assert.deepEqual(result.messages.map(item => item.role), ['user', 'assistant', 'user']);
  assert.notEqual(result.messages[0].sourceId, result.messages[2].sourceId);
});

test('pixel boundary aligns an internal user anchor and merges its assistant tails', async () => {
  const anchor = message('user', '共同问题', 'anchor-user');
  const older = boundarySnapshot(1749, [
    message('assistant', '更早回答', 'before-anchor'),
    anchor,
    fragment('回答开头', 'answer-start')
  ]);
  const newerMessages = [
    anchor,
    fragment('回答结尾', 'answer-end'),
    message('user', '下一问', 'next-user')
  ];
  const newer = boundarySnapshot(1750, newerMessages);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages: newerMessages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, true);
  assert.equal(result.classification.verifiedAnchorCount, 1);
  assert.equal(result.classification.reusedSourceIdCount, 0);
  assert.deepEqual(result.messages.map(item => item.role), [
    'assistant', 'user', 'assistant', 'user'
  ]);
  assert.equal(result.messages.filter(item => item.sourceId === 'anchor-user').length, 1);
  assert.equal(result.messages[2].contentMarkdown, '回答开头\n\n回答结尾');
});

test('pixel boundary keeps one exact anchor when its source ID also has a recycled occurrence', async () => {
  const anchor = message('user', '共同问题', 'mixed-slot');
  const existingMessages = [
    anchor,
    fragment('回答结尾', 'answer-end'),
    message('user', '同槽位的另一条问题', 'mixed-slot')
  ];
  const newer = boundarySnapshot(1750, existingMessages.slice(0, 2));
  const older = boundarySnapshot(1749, [
    message('assistant', '更早回答', 'before-anchor'),
    anchor,
    fragment('回答开头', 'answer-start')
  ]);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, true);
  assert.deepEqual(result.classification, {
    verifiedAnchorCount: 1,
    reusedSourceIdCount: 1
  });
  assert.equal(result.messages.filter(item => item.sourceId === 'mixed-slot').length, 1);
  assert.equal(result.messages.at(-1).contentMarkdown, '同槽位的另一条问题');
  assert.notEqual(result.messages.at(-1).sourceId, 'mixed-slot');
});

test('pixel boundary rekeys every accumulated occurrence when a reused ID has no exact anchor', async () => {
  const existingMessages = [
    message('user', '累积问题一', 'repeated-slot'),
    fragment('累积回答', 'existing-answer'),
    message('user', '累积问题二', 'repeated-slot')
  ];
  const newer = boundarySnapshot(1750, existingMessages.slice(0, 2));
  const older = boundarySnapshot(1749, [
    message('assistant', '新发现的更旧回答', 'repeated-slot')
  ]);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, true);
  assert.deepEqual(result.classification, {
    verifiedAnchorCount: 0,
    reusedSourceIdCount: 1
  });
  assert.equal(new Set(result.messages.map(item => item.sourceId)).size, result.messages.length);
  assert.deepEqual(result.messages.map(item => item.contentMarkdown), [
    '新发现的更旧回答', '累积问题一', '累积回答', '累积问题二'
  ]);
});

test('pixel boundary rejects verified anchors whose relative order conflicts', async () => {
  const anchorOne = message('user', '锚点一', 'anchor-1');
  const anchorTwo = message('user', '锚点二', 'anchor-2');
  const older = boundarySnapshot(1749, [
    anchorTwo,
    anchorOne,
    fragment('旧侧尾段', 'old-tail')
  ]);
  const newerMessages = [
    anchorOne,
    fragment('新侧回答', 'new-answer'),
    anchorTwo
  ];
  const newer = boundarySnapshot(1750, newerMessages);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages: newerMessages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, false);
  assert.equal(result.reason, 'anchor_order_conflict');
  assert.deepEqual(result.classification, {
    verifiedAnchorCount: 2,
    reusedSourceIdCount: 0
  });
});

test('pixel boundary rejects an anchor that is not at the collected prefix', async () => {
  const anchor = message('user', '共同问题', 'anchor-user');
  const existingMessages = [
    message('assistant', '已收集的更早回答', 'existing-prefix'),
    anchor,
    fragment('回答后半段', 'answer-tail')
  ];
  const newer = boundarySnapshot(1750, existingMessages);
  const older = boundarySnapshot(1749, [
    message('assistant', '更早回答', 'older-answer'),
    anchor,
    message('user', '待定位的更早问题', 'older-user')
  ]);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, false);
  assert.equal(result.reason, 'anchor_not_at_existing_prefix');
  assert.deepEqual(result.classification, {
    verifiedAnchorCount: 1,
    reusedSourceIdCount: 0
  });
});

test('pixel boundary rejects user content inside an ambiguous anchor segment', async () => {
  const anchor = message('user', '共同问题', 'anchor-user');
  const existingMessages = [
    anchor,
    fragment('已收集回答', 'existing-answer')
  ];
  const newer = boundarySnapshot(1750, existingMessages);
  const older = boundarySnapshot(1749, [
    message('assistant', '更早回答', 'older-answer'),
    anchor,
    message('user', '无法定位的用户内容', 'ambiguous-user'),
    fragment('用户内容后的回答', 'ambiguous-answer')
  ]);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, false);
  assert.equal(result.reason, 'anchor_segment_ambiguous');
  assert.deepEqual(result.classification, {
    verifiedAnchorCount: 1,
    reusedSourceIdCount: 0
  });
});

test('pixel boundary rejects non-adjacent positions and same-role edges', async () => {
  const newer = boundarySnapshot(1750, [message('user', '新问题', 'u2')]);
  const distant = boundarySnapshot(1748, [message('assistant', '旧回答', 'a1')]);
  const sameRole = boundarySnapshot(1749, [message('user', '旧问题', 'u1')]);
  const distantResult = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: distant,
    newerSnapshot: newer
  });
  const sameRoleResult = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: sameRole,
    newerSnapshot: newer
  });

  assert.equal(distantResult.certified, false);
  assert.equal(distantResult.reason, 'positions_not_adjacent');
  assert.equal(sameRoleResult.certified, false);
  assert.equal(sameRoleResult.reason, 'boundary_roles_not_alternating');
});

test('pixel boundary never certifies an unknown boundary role', async () => {
  const older = boundarySnapshot(1749, [message('unknown', '未知内容', 'x1')]);
  const newer = boundarySnapshot(1750, [message('user', '新问题', 'u2')]);
  const result = await Core.certifyOneWayPixelBoundary({
    existingMessages: newer.messages,
    olderSnapshot: older,
    newerSnapshot: newer
  });

  assert.equal(result.certified, false);
  assert.equal(result.reason, 'boundary_roles_not_alternating');
});

test('same text in different turns is preserved', () => {
  const messages = [
    message('user', '再说一次', 'u1'),
    message('assistant', '好的', 'a1'),
    message('user', '再说一次', 'u2')
  ];

  const validation = Core.validateSequence(messages, {
    confirmedTop: true,
    confirmedBottom: true,
    gaps: []
  });
  const markdown = Core.serializeMarkdown(messages, {
    title: '重复消息测试',
    sourceUrl: 'https://www.doubao.com/chat/example',
    sourceTitle: '测试 - 豆包',
    validation
  });

  assert.equal(validation.ok, true);
  assert.equal(markdown.match(/再说一次/g).length, 2);
});

test('unknown roles and unconfirmed boundaries block export', () => {
  const validation = Core.validateSequence(
    [message('unknown', '无法识别', 'x')],
    { confirmedTop: false, confirmedBottom: false, gaps: ['batch-2'] }
  );

  assert.equal(validation.ok, false);
  assert.deepEqual(validation.blockingErrors.sort(), [
    'batch_gap',
    'bottom_unconfirmed',
    'top_unconfirmed',
    'unknown_role'
  ]);
});

test('Doubao validation refuses a one-sided transcript', () => {
  const messages = [message('user', '只有我的消息', 'only-user')];
  const validation = Core.validateSequence(messages, {
    confirmedTop: true,
    confirmedBottom: true,
    gaps: [],
    requireBothRoles: true
  });

  assert.equal(validation.ok, false);
  assert.deepEqual(validation.blockingErrors, ['missing_assistant_messages']);
});

test('Doubao validation refuses an implausibly one-sided long transcript', () => {
  const messages = Array.from({ length: 20 }, (_, index) => (
    message('user', `问题 ${index + 1}`, `u-${index + 1}`)
  ));
  messages.push(message('assistant', '唯一回复', 'a-1'));

  const validation = Core.validateSequence(messages, {
    confirmedTop: true,
    confirmedBottom: true,
    gaps: [],
    requireBothRoles: true
  });

  assert.equal(validation.ok, false);
  assert.deepEqual(validation.blockingErrors, ['role_count_imbalance']);
});

test('normalization preserves fenced code whitespace', () => {
  const input = '说明\r\n\r\n```js\r\n  const x = 1;  \r\n```\r\n';
  const normalized = Core.normalizeMarkdown(input);

  assert.equal(normalized, '说明\n\n```js\n  const x = 1;  \n```');
});

test('Markdown units keep paragraphs, list items, and fenced code structurally intact', () => {
  const markdown = [
    '第一段', '',
    '## 标题', '',
    '- 要点一',
    '- 要点二', '',
    '```js',
    'const x = 1;',
    '',
    'console.log(x);',
    '```'
  ].join('\n');

  const units = Core.splitMarkdownUnits(markdown);
  assert.deepEqual(units, [
    '第一段',
    '## 标题',
    '- 要点一',
    '- 要点二',
    '```js\nconst x = 1;\n\nconsole.log(x);\n```'
  ]);
  assert.equal(Core.joinContentUnits(Core.createContentUnits(markdown)), markdown);
});

test('unit overlap uses the longest continuous suffix and prefix', () => {
  const older = Core.createContentUnits('A\n\nB\n\nC');
  const newer = Core.createContentUnits('B\n\nC\n\nD');
  assert.equal(Core.longestUnitOverlap(older, newer), 2);
});

test('unit overlap does not globally remove a repeated non-boundary paragraph', () => {
  const older = Core.createContentUnits('重复\n\n中间\n\n重复');
  const newer = Core.createContentUnits('结尾');
  assert.equal(Core.longestUnitOverlap(older, newer), 0);
  assert.deepEqual(older.map(unit => unit.markdown), ['重复', '中间', '重复']);
});

test('text overlap requires the configured minimum', () => {
  const shared = '这是至少二十四个连续字符的同一段豆包回复内容用于边界确认';
  assert.equal(Core.longestTextOverlap(`较旧-${shared}`, `${shared}-较新`, 24), shared.length);
  assert.equal(Core.longestTextOverlap('短重复', '短重复', 24), 0);
});

test('consecutive assistant fragments collapse into one logical reply', () => {
  const collapsed = Core.collapseAssistantRuns([
    message('user', '问题', 'u1'),
    fragment('第一段\n\n共享段', 'render-a1'),
    fragment('共享段\n\n最后一段', 'render-a2')
  ]);

  assert.deepEqual(collapsed.map(item => item.role), ['user', 'assistant']);
  assert.equal(collapsed[1].contentMarkdown, '第一段\n\n共享段\n\n最后一段');
  assert.equal(collapsed[1].fragmentProtocol, 1);
  assert.equal(collapsed[1].anchorUserToken, Core.logicalMessageToken(collapsed[0]));
});

test('a user anchor keeps two assistant replies separate', () => {
  const collapsed = Core.collapseAssistantRuns([
    message('user', '问题一', 'u1'),
    fragment('回答一', 'a1'),
    message('user', '问题二', 'u2'),
    fragment('回答二', 'a2')
  ]);
  assert.deepEqual(collapsed.map(item => item.role), ['user', 'assistant', 'user', 'assistant']);
});

test('non-adjacent repeated units inside one reply are preserved', () => {
  const collapsed = Core.collapseAssistantRuns([
    fragment('重复\n\n中间', 'a1'),
    fragment('结尾\n\n重复', 'a2')
  ]);
  assert.equal(collapsed[0].contentMarkdown.match(/重复/g).length, 2);
});

test('character fallback never crosses a fenced-code boundary', () => {
  const shared = '这是至少二十四个连续字符的代码边界重叠内容用于确认禁止跨代码块合并';
  const older = fragment(`\`\`\`text\n${shared}\n\`\`\``, 'a1');
  const newer = fragment(`${shared}\n\n代码后的内容`, 'a2');
  older.continuationAtEnd = true;
  newer.continuationAtStart = true;
  assert.equal(Core.mergeAssistantContent(older, newer, {
    requireOverlap: true
  }), null);
});

test('mergeOlderBatch joins one assistant turn by unit overlap', () => {
  const older = Core.collapseAssistantRuns([
    message('user', '问题', 'u1'),
    fragment('第一段\n\n共享段', 'old-render')
  ]);
  const existing = Core.collapseAssistantRuns([
    fragment('共享段\n\n最后一段', 'new-render')
  ]);

  const merged = Core.mergeOlderBatch(existing, older);
  assert.equal(merged.gap, false);
  assert.equal(merged.assistantContinuation, true);
  assert.equal(merged.unitOverlap, 1);
  assert.deepEqual(merged.messages.map(item => item.role), ['user', 'assistant']);
  assert.equal(merged.messages[1].contentMarkdown, '第一段\n\n共享段\n\n最后一段');
});

test('mergeOlderBatch joins a split long paragraph by safe text overlap', () => {
  const shared = '这是一段超过二十四个连续字符的边界重叠文字用于证明长段落可以续接';
  const older = Core.collapseAssistantRuns([fragment(`开头-${shared}`, 'old')]);
  const existing = Core.collapseAssistantRuns([fragment(`${shared}-结尾`, 'new')]);

  const merged = Core.mergeOlderBatch(existing, older);
  assert.equal(merged.gap, false);
  assert.equal(merged.assistantContinuation, true);
  assert.equal(merged.unitOverlap, 0);
  assert.equal(merged.textOverlap, shared.length);
  assert.equal(merged.messages[0].contentMarkdown, `开头-${shared}-结尾`);
});

test('assistant boundaries without content overlap remain a gap', () => {
  const older = Core.collapseAssistantRuns([fragment('完全不同的前半段', 'old')]);
  const existing = Core.collapseAssistantRuns([fragment('完全不同的后半段', 'new')]);
  const merged = Core.mergeOlderBatch(existing, older);
  assert.equal(merged.gap, true);
});

test('different known user anchors prevent assistant continuation merge', () => {
  const first = fragment('共享段\n\n回答一', 'a1');
  first.anchorUserToken = 'logical:user:first';
  first.continuationAtEnd = true;
  const second = fragment('回答一\n\n后续', 'a2');
  second.anchorUserToken = 'logical:user:second';
  second.continuationAtStart = true;
  const merged = Core.mergeOlderBatch([second], [first]);
  assert.equal(merged.gap, true);
});

test('Doubao checkpoint resume rejects assistant messages without fragment protocol', () => {
  const legacy = [message('assistant', '旧检查点回答', 'legacy-a')];
  const visible = [fragment('旧检查点回答', 'new-a')];
  assert.equal(Core.canResumeFromCheckpoint(legacy, visible, {
    requireAssistantFragmentProtocol: true
  }), false);
});

test('assistant boundary diagnostics contain counts but no message text', () => {
  const older = [fragment('不能出现在诊断中的前段', 'a1')];
  const existing = [fragment('不能出现在诊断中的后段', 'a2')];
  older[0].continuationAtEnd = true;
  existing[0].continuationAtStart = true;
  const diagnostic = Core.assistantBoundaryDiagnostics(older, existing);
  assert.deepEqual(Object.keys(diagnostic).sort(), [
    'existingBoundaryRole',
    'existingUnitCount',
    'olderBoundaryRole',
    'olderUnitCount',
    'textOverlap',
    'unitOverlap'
  ]);
  assert.equal(JSON.stringify(diagnostic).includes('不能出现在诊断中'), false);
});

test('serialization numbers messages and includes audit metadata', () => {
  const messages = [
    message('user', '问题', 'u1'),
    message('assistant', '回答', 'a1')
  ];
  const validation = Core.validateSequence(messages, {
    confirmedTop: true,
    confirmedBottom: true,
    gaps: []
  });

  const markdown = Core.serializeMarkdown(messages, {
    title: '审计测试',
    sourceUrl: 'https://www.doubao.com/chat/example',
    sourceTitle: '审计测试 - 豆包',
    validation,
    pixelBoundaryCertificates: 2,
    createdAt: '2026-07-15T00:00:00.000Z'
  });

  assert.match(markdown, /message_count: 2/);
  assert.match(markdown, /user_message_count: 1/);
  assert.match(markdown, /assistant_message_count: 1/);
  assert.match(markdown, /user_character_count: 2/);
  assert.match(markdown, /assistant_character_count: 2/);
  assert.match(markdown, /validation_status: passed/);
  assert.match(markdown, /pixel_boundary_certificates: 2/);
  assert.match(markdown, /sequence_hash: "[0-9a-f]{8}"/);
  assert.match(markdown, /## 第 0001 条 · 我/);
  assert.match(markdown, /## 第 0002 条 · 豆包/);
});

test('serialization preserves consecutive blank lines inside fenced code', () => {
  const code = '```txt\nfirst\n\n\n\nsecond\n```';
  const messages = [message('assistant', code, 'a-code')];
  const validation = Core.validateSequence(messages, {
    confirmedTop: true,
    confirmedBottom: true,
    gaps: []
  });

  const markdown = Core.serializeMarkdown(messages, { validation });

  assert.match(markdown, /first\n\n\n\nsecond/);
});

test('countRoles reports both sides without requiring final validation', () => {
  const messages = [
    Core.createMessage({ role: 'user', contentMarkdown: 'Q' }),
    Core.createMessage({ role: 'assistant', contentMarkdown: 'A' })
  ];
  assert.deepEqual(Core.countRoles(messages), {
    total: 2,
    user: 1,
    assistant: 1,
    unknown: 0
  });
});

test('role discovery stops after three progressing user-only batches', () => {
  const userBatch = [Core.createMessage({ role: 'user', contentMarkdown: 'Q' })];
  let state = { progressingUserOnlyBatches: 0, shouldStop: false };
  state = Core.nextRoleDiscoveryState(state, userBatch, true);
  state = Core.nextRoleDiscoveryState(state, userBatch, true);
  assert.equal(state.shouldStop, false);
  state = Core.nextRoleDiscoveryState(state, userBatch, true);
  assert.deepEqual(state, { progressingUserOnlyBatches: 3, shouldStop: true });
});

test('assistant discovery resets the user-only streak', () => {
  const assistantBatch = [Core.createMessage({ role: 'assistant', contentMarkdown: 'A' })];
  const state = Core.nextRoleDiscoveryState(
    { progressingUserOnlyBatches: 2, shouldStop: false },
    assistantBatch,
    true
  );
  assert.deepEqual(state, { progressingUserOnlyBatches: 0, shouldStop: false });
});
