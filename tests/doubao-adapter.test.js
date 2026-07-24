const test = require('node:test');
const assert = require('node:assert/strict');

const Adapter = require('../doubao-adapter.js');
const Core = require('../chat-export-core.js');

test('explicit user role wins', () => {
  assert.equal(Adapter.detectRoleFromSignals({ explicitRole: 'user' }), 'user');
});

test('explicit assistant role wins', () => {
  assert.equal(Adapter.detectRoleFromSignals({ explicitRole: 'assistant' }), 'assistant');
});

test('exact user marker identifies the user', () => {
  assert.equal(Adapter.detectRoleFromSignals({
    hasUserMarker: true,
    hasAssistantMarkdown: false
  }), 'user');
});

test('assistant markdown without user evidence identifies the assistant', () => {
  assert.equal(Adapter.detectRoleFromSignals({
    hasAssistantMarkdown: true,
    hasUserMarker: false
  }), 'assistant');
});

test('reliable user evidence wins when both sides reuse the Markdown renderer', () => {
  assert.equal(Adapter.detectRoleFromSignals({
    hasAssistantMarker: true,
    hasStrongUserMarker: true
  }), 'user');
});

test('assistant body wins over a weak send-message class hint', () => {
  assert.equal(Adapter.detectRoleFromSignals({
    hasAssistantMarker: true,
    hasWeakUserMarker: true
  }), 'assistant');
});

test('weak user class hint identifies the user when assistant evidence is absent', () => {
  assert.equal(Adapter.detectRoleFromSignals({
    hasAssistantMarker: false,
    hasWeakUserMarker: true
  }), 'user');
});

test('clear right alignment restores the verified user fallback', () => {
  assert.equal(Adapter.detectRoleFromSignals({
    hasAssistantMarkdown: false,
    hasUserMarker: false,
    leftGap: 320,
    rightGap: 8,
    containerWidth: 900
  }), 'user');
});

test('ambiguous geometry stays unknown', () => {
  assert.equal(Adapter.detectRoleFromSignals({
    hasAssistantMarkdown: false,
    hasUserMarker: false,
    leftGap: 40,
    rightGap: 35,
    containerWidth: 900
  }), 'unknown');
});

test('unknown data-message-id wrapper without a message body is ignored', () => {
  assert.equal(Adapter.candidateDisposition('unknown', false), 'ignore');
});

test('unknown wrapper with a real message body still blocks export', () => {
  assert.equal(Adapter.candidateDisposition('unknown', true), 'block');
});

test('multiple assistant content blocks fall back to the message wrapper', () => {
  assert.equal(Adapter.candidateRootMode('assistant', 2), 'wrapper');
});

test('multiple user content roots remain ambiguous', () => {
  assert.equal(Adapter.candidateRootMode('user', 2), 'ambiguous');
});

test('oldest fingerprint ignores virtual rerender message IDs', () => {
  const first = {
    messages: [Core.createMessage({
      role: 'assistant',
      sourceId: 'render-old',
      contentMarkdown: '稳定回答'
    })]
  };
  const second = {
    messages: [Core.createMessage({
      role: 'assistant',
      sourceId: 'render-new',
      contentMarkdown: '稳定回答'
    })]
  };

  assert.equal(Adapter.oldestFingerprint(first), Adapter.oldestFingerprint(second));
});
