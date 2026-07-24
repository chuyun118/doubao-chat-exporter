const test = require('node:test');
const assert = require('node:assert/strict');

const StateMachine = require('../capture-state-machine.js');

const HAPPY_PATH = [
  'identifying_conversation',
  'opening_journal',
  'confirming_bottom',
  'calibrating_structured_data',
  'capturing_history',
  'confirming_top',
  'frozen',
  'reconciling',
  'validating',
  'verified'
];

test('capture stages follow the complete legal path', () => {
  let state = StateMachine.initialState(1000);
  assert.equal(state.stage, 'idle');
  for (const stage of HAPPY_PATH) {
    state = StateMachine.transition(state, { type: 'advance', to: stage });
    assert.equal(state.stage, stage);
  }
  assert.equal(state.failureCode, null);
});

test('skipped transitions are rejected without changing the committed cursor', () => {
  let state = StateMachine.initialState(1000);
  state = StateMachine.transition(state, {
    type: 'commit_cursor',
    cursor: { batchIndex: 4, scrollTop: 800 }
  });
  assert.throws(() => StateMachine.transition(state, {
    type: 'advance', to: 'capturing_history'
  }), { message: 'illegal_state_transition' });
  assert.deepEqual(state.lastCommittedCursor, { batchIndex: 4, scrollTop: 800 });
});

test('conversation changes freeze capture and resume requires all identity checks', () => {
  let state = StateMachine.initialState(1000);
  for (const stage of HAPPY_PATH.slice(0, 5)) {
    state = StateMachine.transition(state, { type: 'advance', to: stage });
  }
  state = StateMachine.transition(state, { type: 'conversation_changed' });
  assert.equal(state.stage, 'failed');
  assert.equal(state.frozen, true);
  assert.equal(state.failureCode, 'conversation_changed');

  assert.throws(() => StateMachine.transition(state, {
    type: 'resume_checked',
    conversationMatches: true,
    schemaMatches: false,
    anchorMatches: true
  }), { message: 'resume_check_failed' });

  state = StateMachine.transition(state, {
    type: 'resume_checked',
    conversationMatches: true,
    schemaMatches: true,
    anchorMatches: true
  });
  assert.equal(state.stage, 'capturing_history');
  assert.equal(state.frozen, false);
});

test('any capture activity resets the historical inactivity clock', () => {
  let state = StateMachine.initialState(1000);
  let decision = StateMachine.nextWaitDecision(state, {
    messageCount: 10,
    cursor: 'c1',
    scrollHeight: 5000,
    oldestFingerprint: 'old-1',
    historyLoading: true
  }, 1000);
  state = decision.state;
  assert.equal(decision.action, 'continue');

  decision = StateMachine.nextWaitDecision(state, {
    messageCount: 10,
    cursor: 'c2',
    scrollHeight: 5000,
    oldestFingerprint: 'old-1',
    historyLoading: true
  }, 59000);
  assert.equal(decision.action, 'continue');
  assert.equal(decision.state.lastActivityAt, 59000);

  decision = StateMachine.nextWaitDecision(decision.state, {
    messageCount: 10,
    cursor: 'c2',
    scrollHeight: 5000,
    oldestFingerprint: 'old-1',
    historyLoading: true
  }, 118999);
  assert.equal(decision.action, 'continue');
  decision = StateMachine.nextWaitDecision(decision.state, {
    messageCount: 10,
    cursor: 'c2',
    scrollHeight: 5000,
    oldestFingerprint: 'old-1',
    historyLoading: true
  }, 119000);
  assert.equal(decision.action, 'timeout');
  assert.equal(decision.reasonCode, 'history_inactive_timeout');
});

test('ordinary stable sampling uses a short inactivity window', () => {
  let decision = StateMachine.nextWaitDecision(StateMachine.initialState(0), {
    messageCount: 2,
    cursor: null,
    scrollHeight: 1000,
    oldestFingerprint: 'x',
    historyLoading: false
  }, 0);
  decision = StateMachine.nextWaitDecision(decision.state, {
    messageCount: 2,
    cursor: null,
    scrollHeight: 1000,
    oldestFingerprint: 'x',
    historyLoading: false
  }, 8000);
  assert.equal(decision.action, 'timeout');
  assert.equal(decision.reasonCode, 'stable_sample_timeout');
});

test('segmented capture has an explicit manual handoff lifecycle', () => {
  let state = StateMachine.initialState(0);
  for (const stage of [
    'identifying_conversation', 'opening_journal', 'confirming_bottom',
    'calibrating_structured_data', 'capturing_segment', 'segment_complete',
    'waiting_manual_handoff', 'ready_for_next_segment', 'capturing_segment',
    'task_complete'
  ]) {
    state = StateMachine.transition(state, { type: 'advance', to: stage });
  }
  assert.equal(state.stage, 'task_complete');
});
