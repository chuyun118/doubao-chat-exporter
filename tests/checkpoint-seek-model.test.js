const test = require('node:test');
const assert = require('node:assert/strict');

const SeekModel = require('../checkpoint-seek-model.js');

test('directional checkpoint progress requires same geometry and strict requested direction', () => {
  const base = { scrollTop: 700, scrollHeight: 1000, clientHeight: 300 };

  assert.equal(SeekModel.provesDirectionalProgress(
    base, { ...base, scrollTop: 550 }, 'older'
  ), true);
  assert.equal(SeekModel.provesDirectionalProgress(
    { ...base, scrollTop: 150 }, { ...base, scrollTop: 300 }, 'newer'
  ), true);
  assert.equal(SeekModel.provesDirectionalProgress(base, base, 'older'), false);
  assert.equal(SeekModel.provesDirectionalProgress(
    base, { ...base, scrollTop: 800 }, 'older'
  ), false);
  assert.equal(SeekModel.provesDirectionalProgress(
    base, { ...base, scrollTop: 550, scrollHeight: 1200 }, 'older'
  ), false);
});

test('bottom detection uses bounded scroll geometry', () => {
  assert.equal(SeekModel.isAtBottom({
    scrollTop: 697, scrollHeight: 1000, clientHeight: 300
  }), true);
  assert.equal(SeekModel.isAtBottom({
    scrollTop: 690, scrollHeight: 1000, clientHeight: 300
  }), false);
});
