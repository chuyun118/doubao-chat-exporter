const test = require('node:test');
const assert = require('node:assert/strict');
const Probe = require('../virtual-list-probe.js');

function item(sourceId, role, top, options = {}) {
  return {
    sourceId,
    sourceKey: options.sourceKey || (sourceId ? `${sourceId}:${role}` : null),
    role,
    wrapper: { top, bottom: top + 40, height: 40 },
    content: { top: top + 4, bottom: top + 36, height: 32 },
    transformFingerprint: options.transform || 'none'
  };
}

function snapshot(scrollTop, items, options = {}) {
  return {
    containerToken: options.containerToken || 'container-a',
    scroll: { scrollTop, scrollHeight: 4000, clientHeight: 800 },
    items
  };
}

test('classifies normal translation without returning source ids', () => {
  const result = Probe.compareSnapshots(
    snapshot(1000, [item('private-a', 'user', 100), item('private-b', 'assistant', 200)]),
    snapshot(880, [item('private-a', 'user', 220), item('private-b', 'assistant', 320)])
  );

  assert.equal(result.classification, 'normal_translation');
  assert.equal(result.sharedSourceCount, 2);
  assert.equal(result.contentResidualMaxPx, 0);
  assert.deepEqual(result.beforeRoleCounts, { user: 1, assistant: 1, unknown: 0 });
  assert.equal(JSON.stringify(result).includes('private-a'), false);
});

test('classifies complete unique-id replacement after a real 120px move', () => {
  const result = Probe.compareSnapshots(
    snapshot(1000, [item('a', 'user', 100), item('b', 'assistant', 200)]),
    snapshot(880, [item('c', 'user', 220), item('d', 'assistant', 320)])
  );

  assert.equal(result.classification, 'virtual_replacement');
  assert.deepEqual(
    [result.sharedSourceCount, result.beforeOnlySourceCount, result.afterOnlySourceCount],
    [0, 2, 2]
  );
});

test('classifies shared nodes with large residual as coordinate rebase', () => {
  const result = Probe.compareSnapshots(
    snapshot(1000, [item('a', 'user', 100), item('b', 'assistant', 200)]),
    snapshot(880, [item('a', 'user', 350), item('b', 'assistant', 450)])
  );

  assert.equal(result.classification, 'coordinate_rebase');
  assert.equal(result.contentResidualMaxPx, 130);
});

test('downgrades missing, duplicate, role-changing, container-changing and grey evidence', () => {
  const cases = [
    [snapshot(1000, [item(null, 'user', 100), item('b', 'assistant', 200)]),
      snapshot(880, [item(null, 'user', 220), item('b', 'assistant', 320)])],
    [snapshot(1000, [item('a', 'user', 100), item('a', 'user', 200)]),
      snapshot(880, [item('a', 'user', 220), item('a', 'user', 320)])],
    [snapshot(1000, [item('a', 'user', 100), item('b', 'assistant', 200)]),
      snapshot(880, [item('a', 'assistant', 220), item('b', 'assistant', 320)])],
    [snapshot(1000, [item('a', 'user', 100), item('b', 'assistant', 200)]),
      snapshot(880, [item('a', 'user', 225), item('b', 'assistant', 325)],
        { containerToken: 'container-b' })],
    [snapshot(1000, [item('a', 'user', 100), item('b', 'assistant', 200)]),
      snapshot(880, [item('a', 'user', 225), item('b', 'assistant', 325)])]
  ];

  for (const [before, after] of cases) {
    assert.equal(
      Probe.compareSnapshots(before, after).classification,
      'insufficient_evidence'
    );
  }
});

test('never returns raw snapshots, text, ids, hashes, urls, classes or transforms', () => {
  const before = snapshot(1000, [item('secret-id', 'user', 100, {
    transform: 'matrix(1,0,0,1,0,999)'
  })]);
  before.messageText = '不能进入结果的正文';
  before.url = 'https://www.doubao.com/chat/private';
  const serialized = JSON.stringify(Probe.compareSnapshots(
    before,
    snapshot(880, [item('secret-id', 'user', 220)])
  ));

  for (const forbidden of [
    'secret-id', '不能进入结果的正文', '/chat/private',
    'matrix(', 'contentHash', 'className'
  ]) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
});

function runnerFixture({
  start = 1000,
  scrollHeight = 4000,
  clientHeight = 800,
  failAfterMove = false,
  failOnRestore = false
} = {}) {
  const container = { scrollTop: start, scrollHeight, clientHeight };
  let now = 0;
  let moved = false;
  const adapter = {
    findScrollContainer: () => container,
    collectVirtualListProbeSnapshot() {
      if (container.scrollTop !== start) moved = true;
      if (failAfterMove && container.scrollTop !== start) {
        throw new Error('sample_failed');
      }
      if (failOnRestore && moved && container.scrollTop === start) {
        throw new Error('restore_sample_failed');
      }
      const shift = start - container.scrollTop;
      return snapshot(container.scrollTop, [
        item('a', 'user', 100 + shift),
        item('b', 'assistant', 200 + shift)
      ], { containerToken: container });
    }
  };
  return {
    container,
    adapter,
    wait: async milliseconds => { now += milliseconds; },
    clock: () => now
  };
}

test('runner moves 120px older, captures stable snapshots and restores within 1px', async () => {
  const fixture = runnerFixture();
  const result = await Probe.createRunner({ ...fixture }).run();

  assert.equal(result.classification, 'normal_translation');
  assert.equal(result.scrollDeltaPx, -120);
  assert.equal(result.restored, true);
  assert.equal(result.restoreErrorPx, 0);
  assert.equal(fixture.container.scrollTop, 1000);
});

test('runner falls back to newer direction near the top', async () => {
  const fixture = runnerFixture({ start: 50 });
  const result = await Probe.createRunner({ ...fixture }).run();

  assert.equal(result.scrollDeltaPx, 120);
  assert.equal(fixture.container.scrollTop, 50);
});

test('runner returns insufficient evidence when neither direction has 120px', async () => {
  const fixture = runnerFixture({ start: 50, scrollHeight: 890, clientHeight: 800 });
  const result = await Probe.createRunner({ ...fixture }).run();

  assert.equal(result.classification, 'insufficient_evidence');
  assert.equal(result.reasonCode, 'insufficient_scroll_range');
  assert.equal(result.restored, true);
});

test('runner restores from finally after an after-snapshot failure', async () => {
  const fixture = runnerFixture({ failAfterMove: true });
  const result = await Probe.createRunner({ ...fixture }).run();

  assert.equal(result.classification, 'unstable');
  assert.equal(result.reasonCode, 'sample_failed');
  assert.equal(fixture.container.scrollTop, 1000);
});

test('runner reports restore_failed when the container rejects restoration', async () => {
  const fixture = runnerFixture();
  let value = fixture.container.scrollTop;
  Object.defineProperty(fixture.container, 'scrollTop', {
    get: () => value,
    set(next) {
      if (next === 1000 && value !== 1000) value = 997;
      else value = next;
    }
  });
  const result = await Probe.createRunner({ ...fixture }).run();

  assert.equal(result.classification, 'restore_failed');
  assert.equal(result.restoreErrorPx, 3);
});

test('runner reports restore_failed when restored geometry cannot be sampled', async () => {
  const fixture = runnerFixture({ failOnRestore: true });
  const result = await Probe.createRunner({ ...fixture }).run();

  assert.equal(result.classification, 'restore_failed');
  assert.equal(result.reasonCode, 'restore_failed');
  assert.equal(fixture.container.scrollTop, 1000);
});
