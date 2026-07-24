const test = require('node:test');
const assert = require('node:assert/strict');

const Calibrator = require('../structured-calibrator.js');

function candidate(overrides = {}) {
  return {
    arrayPath: 'data.messages',
    items: [
      { message_id: 'm1', role: 'user', content: { text: 'Q1' }, create_time: 1, branch_id: 'b1', is_selected: true },
      { message_id: 'm2', role: 'assistant', content: { text: 'A1' }, create_time: 2, branch_id: 'b1', is_selected: true },
      { message_id: 'm3', role: 'user', content: { text: 'Q2' }, create_time: 3, branch_id: 'b1', is_selected: true },
      { message_id: 'm4', role: 'assistant', content: { text: 'old answer' }, create_time: 4, branch_id: 'old', is_selected: false }
    ],
    cursorCandidates: [{ path: 'data.cursor', value: 'c1' }],
    hasMoreCandidates: [{ path: 'data.has_more', value: true }],
    ...overrides
  };
}

const domSamples = [
  { role: 'user', contentMarkdown: 'Q1' },
  { role: 'assistant', contentMarkdown: 'A1' },
  { role: 'user', contentMarkdown: 'Q2' }
];

test('calibrator derives a complete mapping from three exact visible samples', () => {
  const result = Calibrator.calibrate({
    domSamples,
    structuredCandidates: [candidate()]
  });

  assert.equal(result.status, 'calibrated');
  assert.equal(result.matchedSampleCount, 3);
  assert.deepEqual(result.mapping, {
    arrayPath: 'data.messages',
    idPath: 'message_id',
    rolePath: 'role',
    textPath: 'content.text',
    orderPath: 'create_time',
    branchPath: 'branch_id',
    selectedPath: 'is_selected',
    cursorPath: 'data.cursor',
    hasMorePath: 'data.has_more'
  });
  assert.match(result.fingerprint, /^[a-f0-9]{16}$/);
});

test('calibrator ignores unselected regenerated branches', () => {
  const result = Calibrator.calibrate({
    domSamples,
    structuredCandidates: [candidate()]
  });
  assert.deepEqual(result.activeItems.map(item => item.message_id), ['m1', 'm2', 'm3']);
});

test('calibrator rejects disagreement and insufficient visible matches', () => {
  const disagreement = Calibrator.calibrate({
    domSamples: [
      { role: 'user', contentMarkdown: 'Q1' },
      { role: 'assistant', contentMarkdown: 'WRONG' },
      { role: 'user', contentMarkdown: 'Q2' }
    ],
    structuredCandidates: [candidate()]
  });
  assert.equal(disagreement.status, 'uncalibrated');
  assert.equal(disagreement.matchedSampleCount < 3, true);
});

test('schema fingerprint changes when mapped field structure changes', () => {
  const first = Calibrator.calibrate({ domSamples, structuredCandidates: [candidate()] });
  const changed = candidate({
    items: candidate().items.map(item => ({
      id: item.message_id,
      author: item.role,
      body: { markdown: item.content.text },
      sequence: item.create_time,
      branch: item.branch_id,
      active: item.is_selected
    }))
  });
  const second = Calibrator.calibrate({ domSamples, structuredCandidates: [changed] });

  assert.equal(second.status, 'calibrated');
  assert.notEqual(first.fingerprint, second.fingerprint);
});
