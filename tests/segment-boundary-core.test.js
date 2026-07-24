const test = require('node:test');
const assert = require('node:assert/strict');

const TurnCore = require('../segment-turn-core.js');
const Core = require('../segment-boundary-core.js');

function turn(number, options = {}) {
  const userText = options.userText ?? `问题${number}`;
  const assistantText = options.assistantText ?? `回答${number}`;
  const includeIds = options.includeIds !== false;
  return TurnCore.buildCompleteTurns([{
    role: 'user',
    contentMarkdown: userText,
    sourceMessageIds: includeIds ? [`u${number}`] : []
  }, {
    role: 'assistant',
    contentMarkdown: assistantText,
    sourceMessageIds: includeIds ? [`a${number}`] : []
  }]).turns[0];
}

function turns(start, end, options = {}) {
  return Array.from({ length: end - start + 1 }, (_, index) => (
    turn(start + index, options)
  ));
}

function segment(segmentId, selectedTurns) {
  return { segmentId, turns: selectedTurns };
}

test('five repeated turns prove one adjacent segment overlap', () => {
  const newer = segment('newer', turns(96, 105));
  const older = segment('older', turns(1, 100));

  const proof = Core.matchBoundary(newer, older);

  assert.equal(proof.status, 'verified');
  assert.equal(proof.overlapTurnCount, 5);
  assert.equal(proof.olderStartIndex, 95);
  assert.equal(proof.newerStartIndex, 0);
});

test('one repeated continue turn never proves a segment boundary', () => {
  const repeated = turn(1, {
    userText: '继续', assistantText: '好的', includeIds: false
  });

  const proof = Core.matchBoundary(
    segment('newer', [repeated]), segment('older', [repeated])
  );

  assert.equal(proof.status, 'unproven');
  assert.equal(proof.reasonCode, 'insufficient_contiguous_overlap');
});

test('a repeated idless boundary sequence is rejected as multiple paths', () => {
  const repeated = [1, 2, 3].map(number => turn(number, {
    userText: `重复问题${number}`,
    assistantText: `重复回答${number}`,
    includeIds: false
  }));
  const older = segment('older', [
    ...repeated,
    turn(4, { includeIds: false }),
    ...repeated
  ]);
  const newer = segment('newer', [
    ...repeated,
    turn(5, { includeIds: false }),
    ...repeated
  ]);

  const proof = Core.matchBoundary(newer, older);

  assert.equal(proof.status, 'unproven');
  assert.equal(proof.reasonCode, 'multiple_overlap_paths');
});

test('visible handoff requires one unique run of at least three boundary turns', () => {
  const expected = Core.createBoundary(turns(1, 10), 'newest');
  const proof = Core.matchVisibleBoundary(expected, turns(7, 13));

  assert.equal(proof.status, 'verified');
  assert.equal(proof.overlapTurnCount, 4);
  assert.equal(proof.visibleStartIndex, 0);
});

test('three chronological segments merge deterministically without repeated overlap', () => {
  const oldest = segment('s3', turns(1, 600));
  const middle = segment('s2', turns(596, 1195));
  const newest = segment('s1', turns(1191, 1205));

  const first = Core.mergeSegments([oldest, middle, newest]);
  const second = Core.mergeSegments([oldest, middle, newest]);

  assert.equal(first.status, 'verified');
  assert.equal(first.turns.length, 1205);
  assert.equal(first.joins.length, 2);
  assert.equal(first.sequenceHash, second.sequenceHash);
  assert.equal(first.turns[0].user.contentMarkdown, '问题1');
  assert.equal(first.turns[1204].assistant.contentMarkdown, '回答1205');
});

test('identical continue text in separate source turns is retained', () => {
  const repeatedTurns = Array.from({ length: 8 }, (_, index) => turn(index + 1, {
    userText: '继续', assistantText: '好的，继续分析'
  }));
  const older = segment('older', repeatedTurns.slice(0, 6));
  const newer = segment('newer', repeatedTurns.slice(3));

  const result = Core.mergeSegments([older, newer]);

  assert.equal(result.status, 'verified');
  assert.equal(result.turns.length, 8);
  assert.equal(result.turns.filter(item => item.user.contentMarkdown === '继续').length, 8);
});
