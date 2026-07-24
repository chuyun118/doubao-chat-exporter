const test = require('node:test');
const assert = require('node:assert/strict');

const Model = require('../coordinate-rebase-recovery-model.js');

function geometry(scrollTop, scrollHeight, clientHeight = 514) {
  return { scrollTop, scrollHeight, clientHeight };
}

function realTrace(overrides = {}) {
  return {
    containerStable: true,
    beforeMove: geometry(168, 57969),
    requestedTop: 0,
    afterWrite: geometry(0, 57969),
    afterStable: geometry(65335, 65849),
    ...overrides
  };
}

test('real coordinate-rebase trace has one recovery candidate at 8048px', () => {
  const plan = Model.planRecovery(realTrace());

  assert.equal(plan.status, 'planned');
  assert.equal(plan.addedHeight, 7880);
  assert.equal(plan.candidateTop, 8048);
  assert.deepEqual(plan.newHistoryRange, { start: 0, end: 7880 });
  assert.equal(plan.stableTop, 65335);
  assert.equal(plan.candidateTop < plan.stableTop, true);
});

test('real batch 833 trace plans recovery when Doubao triggers history at 8px', () => {
  const plan = Model.planRecovery({
    containerStable: true,
    beforeMove: geometry(265, 209545),
    requestedTop: 8,
    afterWrite: geometry(8, 209545),
    afterStable: geometry(216911, 217425)
  });

  assert.equal(plan.status, 'planned');
  assert.equal(plan.addedHeight, 7880);
  assert.equal(plan.candidateTop, 8145);
});

test('history trigger planning still rejects positions outside the bounded 16px zone', () => {
  const plan = Model.planRecovery(realTrace({
    requestedTop: 20,
    afterWrite: geometry(20, 57969)
  }));

  assert.equal(plan.status, 'rejected');
  assert.equal(plan.reasonCode, 'top_not_reached');
});

test('matching position, container, and anonymous anchor certify the candidate', () => {
  const plan = Model.planRecovery(realTrace());
  const certificate = Model.certifyRecovery(plan, {
    observedTop: 8047,
    containerStable: true,
    writeReachedCandidate: true,
    anchorMatches: true
  });

  assert.deepEqual(certificate, {
    status: 'verified',
    reasonCode: null,
    candidateTop: 8048,
    observedTop: 8047,
    positionErrorPx: 1,
    containerStable: true,
    writeReachedCandidate: true,
    anchorMatches: true
  });
});

test('real 7880 to 8568 drift certifies as anchor-proven rebasing', () => {
  const certificate = Model.certifyRecovery(Model.planRecovery({
    containerStable: true,
    beforeMove: geometry(79, 10686),
    requestedTop: 0,
    afterWrite: geometry(0, 10686),
    afterStable: geometry(17973, 18487)
  }), {
    observedTop: 8568,
    containerStable: true,
    writeReachedCandidate: true,
    anchorMatches: true
  });

  assert.equal(certificate.status, 'verified_rebased');
  assert.equal(certificate.reasonCode, null);
  assert.equal(certificate.candidateTop, 7880);
  assert.equal(certificate.positionErrorPx, 688);
});

test('anchor evidence cannot rescue a candidate write that missed its target', () => {
  const certificate = Model.certifyRecovery(Model.planRecovery(realTrace()), {
    observedTop: 8568,
    containerStable: true,
    writeReachedCandidate: false,
    anchorMatches: true
  });

  assert.equal(certificate.status, 'rejected');
  assert.equal(certificate.reasonCode, 'candidate_write_mismatch');
});

test('anchor mismatch rejects the only candidate without suggesting another position', () => {
  const certificate = Model.certifyRecovery(Model.planRecovery(realTrace()), {
    observedTop: 8048,
    containerStable: true,
    writeReachedCandidate: true,
    anchorMatches: false
  });

  assert.equal(certificate.status, 'rejected');
  assert.equal(certificate.reasonCode, 'anchor_mismatch');
  assert.equal('alternativeTop' in certificate, false);
});

test('no meaningful history-height growth rejects recovery planning', () => {
  const plan = Model.planRecovery(realTrace({
    afterStable: geometry(57455, 58020)
  }));

  assert.equal(plan.status, 'rejected');
  assert.equal(plan.reasonCode, 'no_history_growth');
});

test('a write that never reached the top rejects recovery planning', () => {
  const plan = Model.planRecovery(realTrace({
    afterWrite: geometry(20, 57969)
  }));

  assert.equal(plan.status, 'rejected');
  assert.equal(plan.reasonCode, 'top_not_reached');
});

test('a candidate outside the new scroll range is rejected', () => {
  const plan = Model.planRecovery({
    containerStable: true,
    beforeMove: geometry(900, 1000, 100),
    requestedTop: 0,
    afterWrite: geometry(0, 1000, 100),
    afterStable: geometry(800, 1100, 300)
  });

  assert.equal(plan.status, 'rejected');
  assert.equal(plan.reasonCode, 'candidate_out_of_range');
});

test('an unstable container rejects planning and certification', () => {
  const plan = Model.planRecovery(realTrace({ containerStable: false }));
  const certificate = Model.certifyRecovery(Model.planRecovery(realTrace()), {
    observedTop: 8048,
    containerStable: false,
    writeReachedCandidate: true,
    anchorMatches: true
  });

  assert.equal(plan.reasonCode, 'container_unstable');
  assert.equal(certificate.reasonCode, 'container_unstable');
});

test('model outputs expose only fixed labels, numbers, booleans, and a numeric range', () => {
  const plan = Model.planRecovery(realTrace({
    privateText: 'PRIVATE MESSAGE',
    sourceMessageId: 'secret-source',
    contentHash: 'secret-hash'
  }));
  const serialized = JSON.stringify(plan);

  assert.deepEqual(Object.keys(plan).sort(), [
    'addedHeight', 'candidateTop', 'containerStable', 'maxTop', 'newHistoryRange',
    'reasonCode', 'stableResetPx', 'stableTop', 'status'
  ]);
  assert.doesNotMatch(
    serialized,
    /PRIVATE|secret|privateText|sourceMessageId|contentHash/
  );
});
