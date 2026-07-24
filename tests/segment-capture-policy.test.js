const test = require('node:test');
const assert = require('node:assert/strict');

const Core = require('../segment-capture-policy.js');

function message(role, index, input = {}) {
  return {
    role,
    contentMarkdown: `${role}-${index}`,
    sourceMessageIds: [`${role}-${index}`],
    ...input
  };
}

function turns(start, count) {
  return Array.from({ length: count }, (_, offset) => {
    const index = start + offset;
    return [message('user', index), message('assistant', index)];
  }).flat();
}

test('600 complete turns stop only after a proven assistant boundary', () => {
  const tracker = Core.createTracker({ maxTurns: 600 });
  tracker.observeStableBatch({
    messages: turns(1, 600),
    assistantBoundaryComplete: false
  });
  assert.deepEqual(tracker.decision(), {
    shouldStop: false, reasonCode: null, completeTurnCount: 600
  });

  tracker.observeStableBatch({
    messages: [message('user', 600), message('assistant', 600)],
    assistantBoundaryComplete: true
  });
  assert.deepEqual(tracker.decision(), {
    shouldStop: true, reasonCode: 'turn_limit', completeTurnCount: 600
  });
});

test('overlapping stable batches count each source turn only once', () => {
  const tracker = Core.createTracker({ maxTurns: 600 });
  tracker.observeStableBatch({ messages: turns(1, 400), assistantBoundaryComplete: true });
  tracker.observeStableBatch({ messages: turns(301, 300), assistantBoundaryComplete: true });
  assert.equal(tracker.snapshot().completeTurnCount, 600);
  assert.equal(tracker.decision().reasonCode, 'turn_limit');
});

test('599 turns plus an unanswered user message does not stop', () => {
  const tracker = Core.createTracker({ maxTurns: 600 });
  tracker.observeStableBatch({
    messages: turns(1, 599).concat(message('user', 600)),
    assistantBoundaryComplete: true
  });
  assert.deepEqual(tracker.decision(), {
    shouldStop: false, reasonCode: null, completeTurnCount: 599
  });
});

test('ambiguous or missing source identity is conservatively not counted', () => {
  const tracker = Core.createTracker({ maxTurns: 1 });
  tracker.observeStableBatch({ messages: [
    message('user', 1, { sourceMessageIds: [] }),
    message('assistant', 1),
    message('user', 2, { sourceMessageIds: ['u-a', 'u-b'] }),
    message('assistant', 2)
  ], assistantBoundaryComplete: true });
  assert.equal(tracker.snapshot().completeTurnCount, 0);
});

test('a virtual source ID reused for different content invalidates its turns', () => {
  const tracker = Core.createTracker({ maxTurns: 1 });
  tracker.observeStableBatch({ messages: [
    message('user', 1, { sourceMessageIds: ['reused-user'] }),
    message('assistant', 1),
    message('user', 2, { sourceMessageIds: ['reused-user'] }),
    message('assistant', 2)
  ], assistantBoundaryComplete: true });

  assert.equal(tracker.snapshot().completeTurnCount, 0);
  assert.equal(tracker.decision().shouldStop, false);
});

test('near history trigger requests handoff before a top-zero write', () => {
  const tracker = Core.createTracker({ maxTurns: 600 });
  const decision = tracker.decision({
    nextMove: { beforeTop: 161, requestedTop: 0 }
  });
  assert.deepEqual(decision, {
    shouldStop: true,
    reasonCode: 'history_load_handoff',
    completeTurnCount: 0
  });
});
