const test = require('node:test');
const assert = require('node:assert/strict');

const TraceCore = require('../capture-trace-core.js');

function geometry(scrollTop, scrollHeight = 1000, clientHeight = 300) {
  return { scrollTop, scrollHeight, clientHeight };
}

function cycleTrace(overrides = {}) {
  return {
    cycleDetected: true,
    batchIndex: 87,
    containerStable: true,
    beforeMove: geometry(700),
    requestedTop: 550,
    afterWrite: geometry(550),
    afterStable: geometry(540),
    ...overrides
  };
}

test('normal one-way movement is not classified as a cycle cause', () => {
  const result = TraceCore.classifyCycleTrace(cycleTrace({ cycleDetected: false }));
  assert.equal(result.classification, 'normal_progress');
});

test('equal scrollTop and scrollHeight growth identifies history prepend anchoring', () => {
  const result = TraceCore.classifyCycleTrace(cycleTrace({
    afterStable: geometry(5550, 6000)
  }));
  assert.equal(result.classification, 'history_prepend_anchor');
  assert.equal(result.topDeltaAfterWrite, 5000);
  assert.equal(result.heightDeltaAfterWrite, 5000);
});

test('a large downward position jump without equal height growth identifies coordinate rebase', () => {
  const result = TraceCore.classifyCycleTrace(cycleTrace({
    afterStable: geometry(4550, 1010)
  }));
  assert.equal(result.classification, 'coordinate_rebase');
});

test('a repeated window without a downward geometry jump identifies repeated history page', () => {
  const result = TraceCore.classifyCycleTrace(cycleTrace());
  assert.equal(result.classification, 'history_page_repeated');
});

test('proves strict older coordinate progress for the real 17945 to 17688 trace', () => {
  assert.equal(TraceCore.provesOlderCoordinateProgress({
    containerStable: true,
    beforeMove: geometry(17945, 29323, 514),
    requestedTop: 17688,
    afterWrite: geometry(17688, 29323, 514),
    afterStable: geometry(17688, 29323, 514)
  }), true);
});

test('rejects older-progress proof if any geometry guarantee is missing', () => {
  const base = {
    containerStable: true,
    beforeMove: geometry(17945, 29323, 514),
    requestedTop: 17688,
    afterWrite: geometry(17688, 29323, 514),
    afterStable: geometry(17688, 29323, 514)
  };
  const cases = [
    { containerStable: false },
    { requestedTop: 17945 },
    { afterWrite: geometry(17800, 29323, 514) },
    { afterStable: geometry(17950, 29323, 514) },
    { afterStable: geometry(17688, 29400, 514) },
    { afterStable: geometry(17688, 29323, 500) }
  ];

  for (const change of cases) {
    assert.equal(TraceCore.provesOlderCoordinateProgress({ ...base, ...change }), false);
  }
});

test('an immediate value newer than the pre-write position identifies plugin write anomaly', () => {
  const result = TraceCore.classifyCycleTrace(cycleTrace({
    afterWrite: geometry(800),
    afterStable: geometry(800)
  }));
  assert.equal(result.classification, 'plugin_write_anomaly');
});

test('missing any three-point geometry returns insufficient trace', () => {
  const result = TraceCore.classifyCycleTrace(cycleTrace({ afterWrite: null }));
  assert.equal(result.classification, 'insufficient_trace');
});

test('public diagnostics contain only bounded numeric geometry and safe labels', () => {
  const result = TraceCore.classifyCycleTrace(cycleTrace({
    messageText: 'PRIVATE MESSAGE TEXT',
    sourceMessageId: 'secret-source-id',
    contentHash: 'secret-content-hash',
    sourceUrl: 'https://private.example/chat',
    cssClass: 'private-message-wrapper'
  }));
  const serialized = JSON.stringify(result);

  assert.deepEqual(Object.keys(result).sort(), [
    'afterWriteTop', 'batchIndex', 'beforeHeight', 'beforeTop', 'classification',
    'containerStable', 'heightDeltaAfterWrite', 'requestedTop', 'stableHeight',
    'stableTop', 'topDeltaAfterWrite'
  ]);
  assert.doesNotMatch(
    serialized,
    /PRIVATE|secret|private\.example|messageText|sourceMessageId|contentHash|cssClass/
  );
});
