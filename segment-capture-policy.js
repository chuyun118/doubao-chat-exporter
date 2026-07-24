(function attachSegmentCapturePolicy(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaSegmentCapturePolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createPolicy() {
  'use strict';

  const DEFAULT_MAX_TURNS = 600;

  function uniqueSourceId(message) {
    const values = message?.sourceMessageIds || (
      message?.sourceMessageId ? [message.sourceMessageId] : []
    );
    const ids = Array.from(new Set(Array.from(values || [], String).filter(Boolean)));
    return ids.length === 1 ? ids[0] : null;
  }

  function batchMessages(stable) {
    return Array.from(
      stable?.messages || stable?.logicalMessages || stable?.occurrences || []
    );
  }

  function createTracker(options = {}) {
    const requestedMaximum = Number(options.maxTurns ?? DEFAULT_MAX_TURNS);
    const maxTurns = Number.isInteger(requestedMaximum) && requestedMaximum > 0
      ? requestedMaximum
      : DEFAULT_MAX_TURNS;
    const turnCandidates = new Map();
    const sourceSignatures = new Map();
    let completeTurnCount = 0;
    let assistantBoundaryComplete = false;

    function recordSource(message, sourceId) {
      if (!sourceId) return;
      const contentIdentity = String(
        message?.contentSha256 || message?.contentMarkdown || ''
      ).replace(/\r\n?/g, '\n');
      const signature = `${String(message?.role || '')}\u0000${contentIdentity}`;
      if (!sourceSignatures.has(sourceId)) sourceSignatures.set(sourceId, new Set());
      sourceSignatures.get(sourceId).add(signature);
    }

    function sourceIsStable(sourceId) {
      return sourceSignatures.get(sourceId)?.size === 1;
    }

    function recountCompleteTurns() {
      completeTurnCount = Array.from(turnCandidates.values()).filter(turn => (
        sourceIsStable(turn.userId) && sourceIsStable(turn.assistantId)
      )).length;
    }

    function observeStableBatch(stable = {}) {
      const messages = batchMessages(stable);
      let pendingUserId = null;
      messages.forEach(message => {
        const role = String(message?.role || '');
        const sourceId = uniqueSourceId(message);
        recordSource(message, sourceId);
        if (role === 'user') {
          pendingUserId = sourceId;
          return;
        }
        if (role !== 'assistant') return;
        if (pendingUserId && sourceId) {
          const turnKey = `${pendingUserId}\u0000${sourceId}`;
          if (!turnCandidates.has(turnKey)) {
            turnCandidates.set(turnKey, { userId: pendingUserId, assistantId: sourceId });
          }
        }
        pendingUserId = null;
      });
      recountCompleteTurns();
      const last = messages[messages.length - 1];
      const lastSourceId = uniqueSourceId(last);
      assistantBoundaryComplete = Boolean(
        last?.role === 'assistant' &&
        lastSourceId &&
        sourceIsStable(lastSourceId) &&
        stable.assistantBoundaryComplete === true
      );
      return snapshot();
    }

    function decision(input = {}) {
      const nextMove = input.nextMove || {};
      const beforeTop = Number(nextMove.beforeTop);
      const requestedTop = Number(nextMove.requestedTop);
      if (
        nextMove.wouldTriggerHistoryLoad === true ||
        (Number.isFinite(beforeTop) && beforeTop > 0 && requestedTop === 0)
      ) {
        return Object.freeze({
          shouldStop: true,
          reasonCode: 'history_load_handoff',
          completeTurnCount
        });
      }
      if (completeTurnCount >= maxTurns && assistantBoundaryComplete) {
        return Object.freeze({
          shouldStop: true,
          reasonCode: 'turn_limit',
          completeTurnCount
        });
      }
      return Object.freeze({ shouldStop: false, reasonCode: null, completeTurnCount });
    }

    function snapshot() {
      return Object.freeze({
        completeTurnCount,
        maxTurns,
        assistantBoundaryComplete
      });
    }

    return Object.freeze({ observeStableBatch, decision, snapshot });
  }

  return Object.freeze({ DEFAULT_MAX_TURNS, createTracker });
});
