(function attachCaptureStateMachine(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaCaptureStateMachine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createCaptureStateMachine() {
  'use strict';

  const TRANSITIONS = Object.freeze({
    idle: Object.freeze(['identifying_conversation']),
    identifying_conversation: Object.freeze(['opening_journal', 'failed']),
    opening_journal: Object.freeze(['confirming_bottom', 'failed']),
    confirming_bottom: Object.freeze(['calibrating_structured_data', 'failed']),
    calibrating_structured_data: Object.freeze([
      'capturing_history', 'capturing_segment', 'failed'
    ]),
    capturing_history: Object.freeze(['confirming_top', 'frozen', 'failed']),
    confirming_top: Object.freeze(['frozen', 'failed']),
    frozen: Object.freeze(['reconciling', 'failed']),
    reconciling: Object.freeze(['validating', 'failed']),
    validating: Object.freeze(['verified', 'failed']),
    capturing_segment: Object.freeze(['segment_complete', 'task_complete', 'failed']),
    segment_complete: Object.freeze(['waiting_manual_handoff', 'task_complete', 'failed']),
    waiting_manual_handoff: Object.freeze(['ready_for_next_segment', 'failed']),
    ready_for_next_segment: Object.freeze(['capturing_segment', 'failed']),
    task_complete: Object.freeze([]),
    verified: Object.freeze([]),
    failed: Object.freeze([])
  });
  const HISTORY_INACTIVITY_MS = 60000;
  const STABLE_INACTIVITY_MS = 8000;

  function timestamp(value) {
    return value == null ? Date.now() : Number(value);
  }

  function initialState(now) {
    return Object.freeze({
      stage: 'idle',
      frozen: false,
      failureCode: null,
      lastCommittedCursor: Object.freeze({}),
      lastActivityAt: timestamp(now),
      lastActivitySignature: null
    });
  }

  function transition(state, event = {}) {
    if (!state || !TRANSITIONS[state.stage]) throw new Error('invalid_capture_state');
    if (event.type === 'commit_cursor') {
      return Object.freeze({
        ...state,
        lastCommittedCursor: Object.freeze({ ...(event.cursor || {}) })
      });
    }
    if (event.type === 'conversation_changed') {
      return Object.freeze({
        ...state,
        stage: 'failed',
        frozen: true,
        failureCode: 'conversation_changed'
      });
    }
    if (event.type === 'resume_checked') {
      if (
        state.stage !== 'failed' ||
        state.failureCode !== 'conversation_changed' ||
        !event.conversationMatches ||
        !event.schemaMatches ||
        !event.anchorMatches
      ) {
        throw new Error('resume_check_failed');
      }
      return Object.freeze({
        ...state,
        stage: 'capturing_history',
        frozen: false,
        failureCode: null
      });
    }
    if (event.type !== 'advance' || !TRANSITIONS[state.stage].includes(event.to)) {
      throw new Error('illegal_state_transition');
    }
    return Object.freeze({
      ...state,
      stage: event.to,
      frozen: event.to === 'frozen' ? true : state.frozen,
      failureCode: event.to === 'failed'
        ? String(event.failureCode || 'capture_failed')
        : state.failureCode
    });
  }

  function activitySignature(sample = {}) {
    return JSON.stringify({
      messageCount: Math.max(0, Number(sample.messageCount || 0)),
      cursor: sample.cursor == null ? null : String(sample.cursor),
      scrollHeight: Math.max(0, Number(sample.scrollHeight || 0)),
      oldestFingerprint: String(sample.oldestFingerprint || '')
    });
  }

  function nextWaitDecision(state, sample = {}, now) {
    const currentTime = timestamp(now);
    const signature = activitySignature(sample);
    if (signature !== state.lastActivitySignature) {
      return Object.freeze({
        action: 'continue',
        reasonCode: null,
        state: Object.freeze({
          ...state,
          lastActivityAt: currentTime,
          lastActivitySignature: signature
        })
      });
    }
    const limit = sample.historyLoading
      ? HISTORY_INACTIVITY_MS
      : STABLE_INACTIVITY_MS;
    if (currentTime - state.lastActivityAt >= limit) {
      return Object.freeze({
        action: 'timeout',
        reasonCode: sample.historyLoading
          ? 'history_inactive_timeout'
          : 'stable_sample_timeout',
        state
      });
    }
    return Object.freeze({ action: 'continue', reasonCode: null, state });
  }

  return Object.freeze({
    TRANSITIONS,
    HISTORY_INACTIVITY_MS,
    STABLE_INACTIVITY_MS,
    initialState,
    transition,
    activitySignature,
    nextWaitDecision
  });
});
