(function attachSegmentTurnCore(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaSegmentTurnCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createSegmentTurnCore() {
  'use strict';

  function normalizeContent(value) {
    return String(value || '').replace(/\r\n?/g, '\n').trim();
  }

  function stableSourceIds(message = {}) {
    return Object.freeze(Array.from(new Set(
      Array.from(message.sourceMessageIds || [], value => String(value || '')).filter(Boolean)
    )).sort());
  }

  function hashString(value) {
    let hash = 0xcbf29ce484222325n;
    for (const character of String(value || '')) {
      hash ^= BigInt(character.codePointAt(0));
      hash = BigInt.asUintN(64, hash * 0x100000001b3n);
    }
    return hash.toString(16).padStart(16, '0');
  }

  function messageFingerprint(message = {}) {
    return hashString(JSON.stringify([
      String(message.role || 'unknown'),
      stableSourceIds(message),
      normalizeContent(message.contentMarkdown)
    ]));
  }

  function turnFingerprint(turn = {}) {
    return hashString(JSON.stringify([
      messageFingerprint(turn.user),
      messageFingerprint(turn.assistant)
    ]));
  }

  function createTurn(user, assistant) {
    return Object.freeze({
      user,
      assistant,
      fingerprint: turnFingerprint({ user, assistant })
    });
  }

  function buildCompleteTurns(messages = []) {
    const turns = [];
    const trailingMessages = [];
    let pendingUser = null;
    for (const message of Array.from(messages || [])) {
      if (message?.role === 'user') {
        if (pendingUser) trailingMessages.push(pendingUser);
        pendingUser = message;
        continue;
      }
      if (message?.role === 'assistant' && pendingUser) {
        turns.push(createTurn(pendingUser, message));
        pendingUser = null;
        continue;
      }
      trailingMessages.push(message);
    }
    if (pendingUser) trailingMessages.push(pendingUser);
    return Object.freeze({
      turns: Object.freeze(turns),
      trailingMessages: Object.freeze(trailingMessages)
    });
  }

  return Object.freeze({
    buildCompleteTurns,
    messageFingerprint,
    turnFingerprint
  });
});
