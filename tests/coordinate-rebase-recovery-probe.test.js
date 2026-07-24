const test = require('node:test');
const assert = require('node:assert/strict');
const RecoveryModel = require('../coordinate-rebase-recovery-model.js');
const VirtualProbe = require('../virtual-list-probe.js');
const RecoveryProbe = require('../coordinate-rebase-recovery-probe.js');

function item(sourceId, role, top) {
  return {
    sourceId,
    sourceKey: `${sourceId}\u0000${role}`,
    role,
    wrapper: { top, bottom: top + 40, height: 40 },
    content: { top: top + 4, bottom: top + 36, height: 32 },
    transformFingerprint: 'none'
  };
}

function fixture({
  anchorMismatch = false,
  startTop = 168,
  historyGrows = true,
  failAtTop = false,
  growthDelayMs = 0
} = {}) {
  const container = { scrollTop: startTop, scrollHeight: 57969, clientHeight: 514 };
  let now = 0;
  let rebasePending = false;
  const writes = [];
  let storedTop = startTop;
  Object.defineProperty(container, 'scrollTop', {
    get: () => storedTop,
    set(value) {
      storedTop = Number(value);
      writes.push(storedTop);
      if (storedTop === 0) rebasePending = true;
    }
  });
  const adapter = {
    findScrollContainer: () => container,
    collectVirtualListProbeSnapshot() {
      if (failAtTop && storedTop === 0) throw new Error('sample_failed');
      const restoredWindow = storedTop === 8048;
      const ids = restoredWindow && anchorMismatch ? ['different-a', 'different-b'] : ['a', 'b'];
      return {
        containerToken: container,
        wrapperCount: 2,
        scroll: {
          scrollTop: storedTop,
          scrollHeight: container.scrollHeight,
          clientHeight: container.clientHeight
        },
        items: [item(ids[0], 'user', 100), item(ids[1], 'assistant', 200)]
      };
    }
  };
  return {
    adapter,
    container,
    writes,
    clock: () => now,
    wait: async milliseconds => {
      now += milliseconds;
      if (rebasePending && historyGrows && now >= growthDelayMs) {
        rebasePending = false;
        container.scrollHeight = 65849;
        storedTop = 65335;
      }
    }
  };
}

function runner(input) {
  return RecoveryProbe.createRunner({
    ...input,
    recoveryModel: RecoveryModel,
    virtualProbe: VirtualProbe,
    stableSampleCount: 2,
    stableIntervalMs: 10,
    stableTimeoutMs: 100,
    historyObservationMs: 50
  });
}

test('real-page probe verifies the sole 8048px candidate and returns to the old logical window', async () => {
  const input = fixture();
  const result = await runner(input).run();

  assert.equal(result.classification, 'recovery_verified');
  assert.equal(result.reasonCode, null);
  assert.equal(result.addedHeight, 7880);
  assert.equal(result.candidateTop, 8048);
  assert.equal(result.observedTop, 8048);
  assert.equal(result.sharedAnchorCount, 2);
  assert.equal(result.restored, true);
  assert.deepEqual(input.writes, [0, 8048]);
  assert.equal(input.container.scrollTop, 8048);
});

test('anchor mismatch rejects the sole candidate without searching another position', async () => {
  const input = fixture({ anchorMismatch: true });
  const result = await runner(input).run();

  assert.equal(result.classification, 'recovery_rejected');
  assert.equal(result.reasonCode, 'anchor_mismatch');
  assert.equal(result.sharedAnchorCount, 0);
  assert.deepEqual(input.writes, [0, 8048]);
});

test('probe refuses to start far from the history boundary and never scrolls', async () => {
  const input = fixture({ startTop: 1200 });
  const result = await runner(input).run();

  assert.equal(result.classification, 'recovery_rejected');
  assert.equal(result.reasonCode, 'start_too_far_from_top');
  assert.deepEqual(input.writes, []);
  assert.equal(input.container.scrollTop, 1200);
});

test('no history growth rejects recovery and restores the original numeric position', async () => {
  const input = fixture({ historyGrows: false });
  const result = await runner(input).run();

  assert.equal(result.classification, 'recovery_rejected');
  assert.equal(result.reasonCode, 'no_history_growth');
  assert.equal(result.restored, true);
  assert.deepEqual(input.writes, [0, 168]);
  assert.equal(input.container.scrollTop, 168);
});

test('waits through an initially stable top for delayed asynchronous history growth', async () => {
  const input = fixture({ growthDelayMs: 30 });
  const result = await runner(input).run();

  assert.equal(result.classification, 'recovery_verified');
  assert.equal(result.addedHeight, 7880);
  assert.equal(result.candidateTop, 8048);
  assert.equal(result.observationElapsedMs <= 50, true);
  assert.deepEqual(input.writes, [0, 8048]);
});

test('sampling failure after the top write still restores the original logical position', async () => {
  const input = fixture({ historyGrows: false, failAtTop: true });
  const result = await runner(input).run();

  assert.equal(result.classification, 'recovery_rejected');
  assert.equal(result.reasonCode, 'sample_failed');
  assert.equal(result.restored, true);
  assert.deepEqual(input.writes, [0, 168]);
  assert.equal(input.container.scrollTop, 168);
});

test('public result never returns snapshots, source ids, text, hashes, urls or selectors', async () => {
  const input = fixture();
  const result = await runner(input).run();
  const serialized = JSON.stringify(result);

  for (const forbidden of [
    'sourceId', 'sourceKey', 'contentHash', 'messageText', 'private',
    'https://', 'data-message-id', '\"a\"', '\"b\"'
  ]) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
});
