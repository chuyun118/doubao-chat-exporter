const test = require('node:test');
const assert = require('node:assert/strict');

const Core = require('../segment-turn-core.js');

function message(role, contentMarkdown, sourceMessageIds = []) {
  return { role, contentMarkdown, sourceMessageIds };
}

test('only a user followed by an assistant becomes a complete turn', () => {
  const result = Core.buildCompleteTurns([
    message('user', '问题一', ['u1']),
    message('assistant', '回答一', ['a1']),
    message('user', '尚未回答', ['u2'])
  ]);

  assert.equal(result.turns.length, 1);
  assert.equal(result.turns[0].user.contentMarkdown, '问题一');
  assert.equal(result.turns[0].assistant.contentMarkdown, '回答一');
  assert.deepEqual(
    result.trailingMessages.map(item => item.contentMarkdown),
    ['尚未回答']
  );
});

test('unpaired messages remain explicit instead of becoming synthetic turns', () => {
  const result = Core.buildCompleteTurns([
    message('assistant', '没有可见问题的回答', ['a0']),
    message('user', '第一个未回答问题', ['u0']),
    message('user', '第二个问题', ['u1']),
    message('assistant', '第二个回答', ['a1'])
  ]);

  assert.equal(result.turns.length, 1);
  assert.equal(result.turns[0].user.contentMarkdown, '第二个问题');
  assert.deepEqual(
    result.trailingMessages.map(item => item.contentMarkdown),
    ['没有可见问题的回答', '第一个未回答问题']
  );
});

test('message fingerprints normalize line endings and source id order', () => {
  assert.equal(
    Core.messageFingerprint(message('assistant', '甲\r\n乙', ['b', 'a', 'a'])),
    Core.messageFingerprint(message('assistant', '甲\n乙', ['a', 'b']))
  );
});

test('same short user text in different complete turns has a different fingerprint', () => {
  const first = Core.buildCompleteTurns([
    message('user', '继续', ['u1']),
    message('assistant', '回答甲', ['a1'])
  ]);
  const second = Core.buildCompleteTurns([
    message('user', '继续', ['u2']),
    message('assistant', '回答乙', ['a2'])
  ]);

  assert.notEqual(
    Core.turnFingerprint(first.turns[0]),
    Core.turnFingerprint(second.turns[0])
  );
});
