const test = require('node:test');
const assert = require('node:assert/strict');

const Reconciliation = require('../reconciliation-core-v2.js');

function occurrence(id, input = {}) {
  return {
    occurrenceId: id,
    role: 'assistant',
    contentSha256: `hash-${id}`,
    batchIndex: 0,
    positionInBatch: 0,
    selected: true,
    ...input
  };
}

function emptyBoundaryGapDiagnostics() {
  return {
    geometryAvailablePairCount: 0,
    invalidGeometryPairCount: 0,
    negativeGapPairCount: 0,
    nonnegativeGapPairCount: 0,
    gapAtMost16PairCount: 0,
    gapAtMost64PairCount: 0,
    gapAtMost128PairCount: 0,
    gapAtMost256PairCount: 0,
    minNonnegativeGapPx: 0,
    maxNonnegativeGapPx: 0,
    assistantAssistantGeometryPairCount: 0,
    assistantUserGeometryPairCount: 0,
    assistantAssistantMaxNonnegativeGapPx: 0,
    assistantUserMaxNonnegativeGapPx: 0
  };
}

function emptyContentRootGapDiagnostics() {
  return {
    protocol2PairCount: 0,
    missingProtocolPairCount: 0,
    contentRootGeometryPairCount: 0,
    wrapperFallbackPairCount: 0,
    invalidGeometryPairCount: 0,
    negativeGapPairCount: 0,
    nonnegativeGapPairCount: 0,
    gapAtMost16PairCount: 0,
    gapAtMost64PairCount: 0,
    gapAtMost128PairCount: 0,
    gapAtMost256PairCount: 0,
    minNonnegativeGapPx: 0,
    maxNonnegativeGapPx: 0,
    assistantAssistantGeometryPairCount: 0,
    assistantUserGeometryPairCount: 0,
    assistantAssistantMaxNonnegativeGapPx: 0,
    assistantUserMaxNonnegativeGapPx: 0
  };
}

function emptyIdentityDiagnostics() {
  return {
    analyzedPairCount: 0,
    pairWithMissingSourceCount: 0,
    pairWithSourceReuseCount: 0,
    pairWithRoleConflictCount: 0,
    zeroReliableSharedAnchorPairCount: 0,
    oneReliableSharedAnchorPairCount: 0,
    multipleReliableSharedAnchorPairCount: 0,
    reliableSharedAnchorCount: 0,
    stableContentSharedAnchorCount: 0,
    changedContentSharedAnchorCount: 0,
    reversedSharedAnchorPairCount: 0,
    boundarySpansSharedAnchorPairCount: 0
  };
}

function emptyNonPixelOverlapDiagnostics() {
  return {
    analyzedPairCount: 0,
    nonOlderMovementPairCount: 0,
    viewportOrLargerMovementPairCount: 0,
    stableOrderedAnchorCandidatePairCount: 0,
    identityDiagnostics: emptyIdentityDiagnostics()
  };
}

function emptyChangedSourceContentDiagnostics(analyzedPairCount = 0) {
  return {
    analyzedPairCount,
    changedSourceAnchorPairCount: 0,
    changedSourceAnchorCount: 0,
    userChangedSourceAnchorCount: 0,
    assistantChangedSourceAnchorCount: 0,
    stableContextProvenCount: 0,
    normalizedEqualCount: 0,
    containmentCount: 0,
    markdownUnitOverlapCount: 0,
    incompatibleCount: 0
  };
}

function emptyFailedSequenceDiagnostics() {
  return {
    failedSequencePairCount: 0,
    assistantAssistantBoundaryPairCount: 0,
    userUserBoundaryPairCount: 0,
    userAssistantBoundaryPairCount: 0,
    assistantUserBoundaryPairCount: 0,
    unknownBoundaryPairCount: 0,
    oneMessageExactPairCount: 0,
    assistantUnitOverlapPairCount: 0,
    assistantContainmentPairCount: 0,
    samePreviousAnchorPairCount: 0,
    assistantOverlapSameAnchorPairCount: 0,
    boundaryGapDiagnostics: emptyBoundaryGapDiagnostics(),
    contentRootGapDiagnostics: emptyContentRootGapDiagnostics(),
    identityDiagnostics: emptyIdentityDiagnostics()
  };
}

test('identity evidence uses calibrated structured IDs as the strongest proof', () => {
  const left = occurrence('o1', { conversationMessageId: 'm1', role: 'user' });
  const right = occurrence('o2', {
    conversationMessageId: 'm1', role: 'user', contentSha256: 'different'
  });
  assert.deepEqual(Reconciliation.classifyIdentityEvidence(left, right), {
    kind: 'same_message', tier: 1, proofCode: 'calibrated_structured_id'
  });
});

test('DOM IDs require matching role content and neighbors', () => {
  const base = {
    sourceMessageId: 'slot-1', role: 'user', contentSha256: 'same',
    previousAnchor: 'p', nextAnchor: 'n'
  };
  assert.equal(
    Reconciliation.classifyIdentityEvidence(
      occurrence('o1', base), occurrence('o2', base)
    ).proofCode,
    'dom_id_role_content_neighbors'
  );
  assert.equal(Reconciliation.classifyIdentityEvidence(
    occurrence('o1', base),
    occurrence('o2', { ...base, contentSha256: 'recycled' })
  ).kind, 'none');
});

test('a stable DOM ID and content need one matching adjacent witness at a viewport edge', () => {
  const left = occurrence('left', {
    sourceMessageId: 'message-1', role: 'user', contentSha256: 'same',
    previousAnchor: null, nextAnchor: 'assistant:next'
  });
  const right = occurrence('right', {
    sourceMessageId: 'message-1', role: 'user', contentSha256: 'same',
    previousAnchor: 'assistant:previous', nextAnchor: 'assistant:next'
  });

  assert.deepEqual(Reconciliation.classifyIdentityEvidence(left, right), {
    kind: 'same_message', tier: 2, proofCode: 'dom_id_role_content_neighbor'
  });
});

test('content role and anchor interval form composite proof', () => {
  const base = {
    role: 'assistant', contentSha256: 'same',
    previousAnchor: 'user-1', nextAnchor: 'user-2'
  };
  const result = Reconciliation.classifyIdentityEvidence(
    occurrence('o1', base), occurrence('o2', base)
  );
  assert.deepEqual(result, {
    kind: 'same_message', tier: 3, proofCode: 'content_role_anchor_interval'
  });
});

test('a calibrated structured witness links a DOM viewport edge with one neighbor', () => {
  const structured = occurrence('structured', {
    sourceKind: 'structured', conversationMessageId: 'm1', role: 'assistant',
    contentSha256: 'same', previousAnchor: 'user:hash-user', nextAnchor: null
  });
  const dom = occurrence('dom', {
    sourceKind: 'dom', role: 'assistant', contentSha256: 'same',
    previousAnchor: 'user:hash-user', nextAnchor: null
  });

  assert.deepEqual(Reconciliation.classifyIdentityEvidence(structured, dom), {
    kind: 'same_message', tier: 3, proofCode: 'structured_content_role_neighbor'
  });
});

test('source ID alone and content alone never deduplicate genuine repeats', () => {
  const sourceOnly = Reconciliation.classifyIdentityEvidence(
    occurrence('o1', { sourceMessageId: 'reused', contentSha256: 'a' }),
    occurrence('o2', { sourceMessageId: 'reused', contentSha256: 'b' })
  );
  const contentOnly = Reconciliation.classifyIdentityEvidence(
    occurrence('o3', { role: 'user', contentSha256: 'continue' }),
    occurrence('o4', { role: 'user', contentSha256: 'continue' })
  );
  assert.equal(sourceOnly.kind, 'none');
  assert.equal(sourceOnly.proofCode, 'source_id_only');
  assert.equal(contentOnly.kind, 'none');
  assert.equal(contentOnly.proofCode, 'content_only');
});

test('unselected regenerated branches are excluded from the identity graph', () => {
  const graph = Reconciliation.buildIdentityGraph({ occurrences: [
    occurrence('active', { conversationMessageId: 'm1' }),
    occurrence('old-branch', { conversationMessageId: 'm2', selected: false })
  ] });
  assert.deepEqual(graph.nodes.map(node => node.occurrenceId), ['active']);
  assert.deepEqual(graph.exclusions, [
    { occurrenceId: 'old-branch', reasonCode: 'inactive_branch' }
  ]);
});

test('identity graph detects order inversion across virtual batches', () => {
  const graph = Reconciliation.buildIdentityGraph({ occurrences: [
    occurrence('a-old', { conversationMessageId: 'a', batchIndex: 0, positionInBatch: 0 }),
    occurrence('b-old', { conversationMessageId: 'b', batchIndex: 0, positionInBatch: 1 }),
    occurrence('b-new', { conversationMessageId: 'b', batchIndex: 1, positionInBatch: 0 }),
    occurrence('a-new', { conversationMessageId: 'a', batchIndex: 1, positionInBatch: 1 })
  ] });
  assert.equal(graph.status, 'order_conflict');
});

function sixAnchorFixture() {
  const existing = Array.from({ length: 11 }, (_, index) => occurrence(`e${index}`, {
    batchIndex: 2,
    positionInBatch: index,
    contentSha256: `existing-${index}`
  }));
  const older = Array.from({ length: 15 }, (_, index) => occurrence(`o${index}`, {
    batchIndex: 1,
    positionInBatch: index,
    contentSha256: `older-${index}`
  }));
  [0, 1, 2, 3, 4, 5].forEach((anchor, offset) => {
    const olderIndex = 2 + offset * 2;
    const existingIndex = offset * 2;
    older[olderIndex].conversationMessageId = `anchor-${anchor}`;
    existing[existingIndex].conversationMessageId = `anchor-${anchor}`;
  });
  return { older, existing };
}

test('six internal anchors align before assistant boundary policy', () => {
  const preview = Reconciliation.previewAnchorAlignment(...Object.values(sixAnchorFixture()));
  assert.deepEqual(preview.summary, {
    status: 'alignable',
    verifiedAnchorCount: 6,
    firstAnchorOlderIndex: 2,
    firstAnchorExistingIndex: 0,
    lastAnchorOlderIndex: 12,
    lastAnchorExistingIndex: 10,
    userInsideSegmentCount: 0,
    assistantInsideSegmentCount: 10
  });
  assert.doesNotMatch(JSON.stringify(preview.summary), /sourceId|content|hash/i);
});

test('anchor preview returns safe blocking reasons', () => {
  const fixture = sixAnchorFixture();
  const notPrefix = fixture.existing.map((item, index) => (
    index === 0 ? { ...item, conversationMessageId: null } : item
  ));
  assert.equal(
    Reconciliation.previewAnchorAlignment(fixture.older, notPrefix).summary.status,
    'anchor_not_at_prefix'
  );

  const withUser = fixture.older.map((item, index) => (
    index === 3 ? { ...item, role: 'user' } : item
  ));
  assert.equal(
    Reconciliation.previewAnchorAlignment(withUser, fixture.existing).summary.status,
    'user_inside_segment'
  );

  assert.equal(Reconciliation.previewAnchorAlignment([], []).summary.status, 'no_anchor');
});

test('anchor preview blocks multiple targets and relative order conflicts', () => {
  const duplicateTarget = occurrence('older', {
    conversationMessageId: 'same', contentSha256: 'older'
  });
  assert.equal(Reconciliation.previewAnchorAlignment(
    [duplicateTarget],
    [
      occurrence('new-1', { conversationMessageId: 'same' }),
      occurrence('new-2', { conversationMessageId: 'same' })
    ]
  ).summary.status, 'multiple_targets');

  const first = occurrence('older-a', { conversationMessageId: 'a' });
  const second = occurrence('older-b', { conversationMessageId: 'b' });
  assert.equal(Reconciliation.previewAnchorAlignment(
    [first, second],
    [
      occurrence('new-b', { conversationMessageId: 'b' }),
      occurrence('new-a', { conversationMessageId: 'a' })
    ]
  ).summary.status, 'order_conflict');
});

test('graph summaries and topology are deterministic under shuffled input', () => {
  const evidence = [
    occurrence('o3', { batchIndex: 1, positionInBatch: 1 }),
    occurrence('o1', { batchIndex: 0, positionInBatch: 0 }),
    occurrence('o2', { batchIndex: 1, positionInBatch: 0 })
  ];
  const baseline = Reconciliation.buildIdentityGraph({ occurrences: evidence });
  for (let index = 0; index < 20; index += 1) {
    const shuffled = evidence.slice().sort(() => Math.random() - 0.5);
    const graph = Reconciliation.buildIdentityGraph({ occurrences: shuffled });
    assert.deepEqual(graph.summary, baseline.summary);
    assert.deepEqual(
      Reconciliation.topologicalOccurrences(graph).map(item => item.occurrenceId),
      ['o1', 'o2', 'o3']
    );
  }
});

test('three structured fragments assemble by one calibrated message ID', async () => {
  const evidence = { occurrences: [
    occurrence('f1', { conversationMessageId: 'reply-1', contentMarkdown: 'part one', batchIndex: 0 }),
    occurrence('f2', { conversationMessageId: 'reply-1', contentMarkdown: 'part two', batchIndex: 1 }),
    occurrence('f3', { conversationMessageId: 'reply-1', contentMarkdown: 'part three', batchIndex: 2 })
  ] };
  const result = await Reconciliation.reconcileFrozenEvidence(evidence);

  assert.equal(result.status, 'ok');
  assert.equal(result.logicalMessages.length, 1);
  assert.equal(result.logicalMessages[0].contentMarkdown, 'part one\n\npart two\n\npart three');
  assert.equal(result.logicalMessages[0].proofCode, 'structured_message_id');
  assert.deepEqual(result.logicalMessages[0].sourceOccurrenceIds, ['f1', 'f2', 'f3']);
});

test('logical messages retain sorted unique stable source message IDs', async () => {
  const result = await Reconciliation.reconcileFrozenEvidence({ occurrences: [
    occurrence('f1', {
      conversationMessageId: 'reply-1', sourceMessageId: 'source-b',
      contentMarkdown: 'part one', batchIndex: 0
    }),
    occurrence('f2', {
      conversationMessageId: 'reply-1', sourceMessageId: 'source-a',
      contentMarkdown: 'part two', batchIndex: 1
    }),
    occurrence('f3', {
      conversationMessageId: 'reply-1', sourceMessageId: 'source-b',
      contentMarkdown: 'part three', batchIndex: 2
    })
  ] });

  assert.deepEqual(result.logicalMessages[0].sourceMessageIds, ['source-a', 'source-b']);
  assert.equal(Object.isFrozen(result.logicalMessages[0].sourceMessageIds), true);
});

test('assistant fragments merge by unit overlap only under one user anchor', async () => {
  const result = await Reconciliation.reconcileFrozenEvidence({ occurrences: [
    occurrence('f1', {
      contentMarkdown: 'paragraph one\n\nshared paragraph', previousAnchor: 'user-1',
      batchIndex: 0
    }),
    occurrence('f2', {
      contentMarkdown: 'shared paragraph\n\nparagraph three', previousAnchor: 'user-1',
      batchIndex: 1
    })
  ] });
  assert.equal(result.logicalMessages.length, 1);
  assert.equal(
    result.logicalMessages[0].contentMarkdown,
    'paragraph one\n\nshared paragraph\n\nparagraph three'
  );
  assert.equal(result.logicalMessages[0].proofCode, 'content_overlap_same_user_anchor');
});

test('multiple ordered anchors can prove a no-overlap assistant continuation', async () => {
  const anchors = ['anchor-a', 'anchor-b'];
  const result = await Reconciliation.reconcileFrozenEvidence({ occurrences: [
    occurrence('f1', { contentMarkdown: 'older half', orderedAnchorIds: anchors, batchIndex: 0 }),
    occurrence('f2', { contentMarkdown: 'newer half', orderedAnchorIds: anchors, batchIndex: 1 })
  ] });
  assert.equal(result.logicalMessages.length, 1);
  assert.equal(result.logicalMessages[0].contentMarkdown, 'older half\n\nnewer half');
  assert.equal(result.logicalMessages[0].proofCode, 'ordered_anchor_interval');
});

test('assistant adjacency, reused DOM ID, and different user anchors do not merge', async () => {
  const result = await Reconciliation.reconcileFrozenEvidence({ occurrences: [
    occurrence('a1', { sourceMessageId: 'slot', contentMarkdown: 'first', previousAnchor: 'u1' }),
    occurrence('a2', {
      sourceMessageId: 'slot', contentMarkdown: 'second', previousAnchor: 'u2',
      positionInBatch: 1
    })
  ] });
  assert.equal(result.logicalMessages.length, 2);
  assert.deepEqual(result.logicalMessages.map(item => item.contentMarkdown), ['first', 'second']);
});

test('an intervening user message prohibits assistant overlap merging', async () => {
  const result = await Reconciliation.reconcileFrozenEvidence({ occurrences: [
    occurrence('a1', {
      contentMarkdown: 'first\n\nshared', previousAnchor: 'u1', positionInBatch: 0
    }),
    occurrence('u2', { role: 'user', contentMarkdown: 'new question', positionInBatch: 1 }),
    occurrence('a2', {
      contentMarkdown: 'shared\n\nsecond', previousAnchor: 'u1', positionInBatch: 2
    })
  ] });
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.logicalMessages.map(item => item.role), ['assistant', 'user', 'assistant']);
});

test('repeated user text in separate turns remains separate', async () => {
  const result = await Reconciliation.reconcileFrozenEvidence({ occurrences: [
    occurrence('u1', { role: 'user', contentMarkdown: '继续', contentSha256: 'same', positionInBatch: 0 }),
    occurrence('a1', { contentMarkdown: '回答', positionInBatch: 1 }),
    occurrence('u2', { role: 'user', contentMarkdown: '继续', contentSha256: 'same', positionInBatch: 2 })
  ] });
  assert.deepEqual(result.logicalMessages.map(item => item.role), ['user', 'assistant', 'user']);
});

test('reused DOM slots with repeated user text and different witnesses remain separate', async () => {
  const result = await Reconciliation.reconcileFrozenEvidence({ occurrences: [
    occurrence('u1', {
      role: 'user', sourceMessageId: 'virtual-slot', contentMarkdown: '继续',
      contentSha256: 'same', nextAnchor: 'assistant:first', positionInBatch: 0
    }),
    occurrence('a1', { contentMarkdown: 'first answer', positionInBatch: 1 }),
    occurrence('u2', {
      role: 'user', sourceMessageId: 'virtual-slot', contentMarkdown: '继续',
      contentSha256: 'same', previousAnchor: 'assistant:first',
      nextAnchor: 'assistant:second', positionInBatch: 2
    })
  ] });

  assert.deepEqual(result.logicalMessages.map(item => item.role), ['user', 'assistant', 'user']);
});

test('overlapping newest-to-oldest DOM snapshots reconcile once in chronological order', async () => {
  const items = [
    occurrence('u2-new', {
      role: 'user', sourceMessageId: 'u2', contentMarkdown: 'new question',
      contentSha256: 'hash-u2', batchIndex: 0, positionInBatch: 0,
      nextAnchor: 'assistant:hash-a2'
    }),
    occurrence('a2-new', {
      sourceMessageId: 'a2', contentMarkdown: 'new answer',
      contentSha256: 'hash-a2', batchIndex: 0, positionInBatch: 1,
      previousAnchor: 'user:hash-u2'
    }),
    occurrence('u1-old', {
      role: 'user', sourceMessageId: 'u1', contentMarkdown: 'old question',
      contentSha256: 'hash-u1', batchIndex: 1, positionInBatch: 0,
      nextAnchor: 'assistant:hash-a1'
    }),
    occurrence('a1-old', {
      sourceMessageId: 'a1', contentMarkdown: 'old answer',
      contentSha256: 'hash-a1', batchIndex: 1, positionInBatch: 1,
      previousAnchor: 'user:hash-u1', nextAnchor: 'user:hash-u2'
    }),
    occurrence('u2-old', {
      role: 'user', sourceMessageId: 'u2', contentMarkdown: 'new question',
      contentSha256: 'hash-u2', batchIndex: 1, positionInBatch: 2,
      previousAnchor: 'assistant:hash-a1', nextAnchor: 'assistant:hash-a2'
    }),
    occurrence('a2-old', {
      sourceMessageId: 'a2', contentMarkdown: 'new answer',
      contentSha256: 'hash-a2', batchIndex: 1, positionInBatch: 3,
      previousAnchor: 'user:hash-u2'
    })
  ];

  const result = await Reconciliation.reconcileFrozenEvidence({
    session: { captureDirection: 'newest_to_oldest' }, occurrences: items
  });

  assert.equal(result.status, 'ok');
  assert.deepEqual(result.logicalMessages.map(item => item.contentMarkdown), [
    'old question', 'old answer', 'new question', 'new answer'
  ]);
  assert.equal(result.audit.uniquePath, true);
  assert.deepEqual(result.logicalMessages[2].sourceOccurrenceIds, ['u2-new', 'u2-old']);
  assert.deepEqual(result.logicalMessages[3].sourceOccurrenceIds, ['a2-new', 'a2-old']);
});

test('adjacent stable DOM viewports without message IDs align by unique sequence and pixel overlap', async () => {
  const evidence = {
    session: { captureDirection: 'newest_to_oldest' },
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom',
        scrollTop: 400, scrollHeight: 1000, clientHeight: 600,
        stableSampleCount: 3, diagnosticCodes: []
      },
      {
        batchId: 'older', batchIndex: 1, sourceKind: 'dom',
        scrollTop: 100, scrollHeight: 1000, clientHeight: 600,
        stableSampleCount: 3, diagnosticCodes: []
      }
    ],
    occurrences: [
      occurrence('u2-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentMarkdown: 'new question', contentSha256: 'hash-u2',
        batchIndex: 0, positionInBatch: 0
      }),
      occurrence('a2-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
        contentMarkdown: 'new answer', contentSha256: 'hash-a2',
        batchIndex: 0, positionInBatch: 1
      }),
      occurrence('u1-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentMarkdown: 'old question', contentSha256: 'hash-u1',
        batchIndex: 1, positionInBatch: 0
      }),
      occurrence('a1-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        contentMarkdown: 'old answer', contentSha256: 'hash-a1',
        batchIndex: 1, positionInBatch: 1
      }),
      occurrence('u2-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentMarkdown: 'new question', contentSha256: 'hash-u2',
        batchIndex: 1, positionInBatch: 2
      }),
      occurrence('a2-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        contentMarkdown: 'new answer', contentSha256: 'hash-a2',
        batchIndex: 1, positionInBatch: 3
      })
    ]
  };

  const result = await Reconciliation.reconcileFrozenEvidence(evidence);

  assert.equal(result.status, 'ok');
  assert.equal(result.audit.uniquePath, true);
  assert.deepEqual(result.logicalMessages.map(item => item.contentMarkdown), [
    'old question', 'old answer', 'new question', 'new answer'
  ]);
  assert.equal(result.audit.stableViewportOverlapCount, 1);
  assert.deepEqual(result.audit.viewportAlignment, {
    adjacentPairCount: 1,
    stablePairCount: 1,
    sameGeometryPairCount: 1,
    pixelOverlapPairCount: 1,
    unambiguousPairCount: 1,
    twoMessagePairCount: 1,
    boundarySequencePairCount: 1,
    uniqueSequencePairCount: 1,
    orderedSourceAnchorPairCount: 0,
    nonPixelOverlapDiagnostics: emptyNonPixelOverlapDiagnostics(),
    changedSourceContentDiagnostics: emptyChangedSourceContentDiagnostics(1),
    failedSequenceDiagnostics: emptyFailedSequenceDiagnostics()
  });
  assert.deepEqual(result.audit.topology, {
    identityComponentCount: 4,
    ambiguousChoiceCount: 0,
    maxParallelChoiceCount: 1
  });
});

test('dynamic scroll height aligns by normalized distance from bottom', async () => {
  const evidence = {
    session: { captureDirection: 'newest_to_oldest' },
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom',
        scrollTop: 400, scrollHeight: 1000, clientHeight: 600,
        stableSampleCount: 3, diagnosticCodes: []
      },
      {
        batchId: 'older', batchIndex: 1, sourceKind: 'dom',
        scrollTop: 500, scrollHeight: 1200, clientHeight: 600,
        stableSampleCount: 3, diagnosticCodes: []
      }
    ],
    occurrences: [
      occurrence('u2-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentMarkdown: 'new question', contentSha256: 'hash-u2',
        batchIndex: 0, positionInBatch: 0
      }),
      occurrence('a2-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
        contentMarkdown: 'new answer', contentSha256: 'hash-a2',
        batchIndex: 0, positionInBatch: 1
      }),
      occurrence('u1-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentMarkdown: 'old question', contentSha256: 'hash-u1',
        batchIndex: 1, positionInBatch: 0
      }),
      occurrence('a1-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        contentMarkdown: 'old answer', contentSha256: 'hash-a1',
        batchIndex: 1, positionInBatch: 1
      }),
      occurrence('u2-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentMarkdown: 'new question', contentSha256: 'hash-u2',
        batchIndex: 1, positionInBatch: 2
      }),
      occurrence('a2-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        contentMarkdown: 'new answer', contentSha256: 'hash-a2',
        batchIndex: 1, positionInBatch: 3
      })
    ]
  };

  const result = await Reconciliation.reconcileFrozenEvidence(evidence);

  assert.equal(result.status, 'ok');
  assert.equal(result.audit.uniquePath, true);
  assert.equal(result.audit.viewportAlignment.pixelOverlapPairCount, 1);
  assert.equal(result.audit.viewportAlignment.uniqueSequencePairCount, 1);
  assert.deepEqual(result.logicalMessages.map(item => item.contentMarkdown), [
    'old question', 'old answer', 'new question', 'new answer'
  ]);
});

test('ordered source anchors stitch a viewport when repeated content makes sequence ambiguous', async () => {
  const evidence = {
    session: { captureDirection: 'newest_to_oldest' },
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom',
        scrollTop: 400, scrollHeight: 1000, clientHeight: 600,
        stableSampleCount: 3, diagnosticCodes: []
      },
      {
        batchId: 'older', batchIndex: 1, sourceKind: 'dom',
        scrollTop: 100, scrollHeight: 1000, clientHeight: 600,
        stableSampleCount: 3, diagnosticCodes: []
      }
    ],
    occurrences: [
      occurrence('u2-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-u2',
        role: 'user', contentMarkdown: '继续', contentSha256: 'hash-u2',
        batchIndex: 0, positionInBatch: 0
      }),
      occurrence('a2-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-a2',
        contentMarkdown: '相同回答', contentSha256: 'hash-a2',
        batchIndex: 0, positionInBatch: 1
      }),
      occurrence('u3-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-u3',
        role: 'user', contentMarkdown: '后续问题', contentSha256: 'hash-u3',
        batchIndex: 0, positionInBatch: 2
      }),
      occurrence('a3-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-a3',
        contentMarkdown: '后续回答', contentSha256: 'hash-a3',
        batchIndex: 0, positionInBatch: 3
      }),
      occurrence('u2-repeat-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-u2-repeat',
        role: 'user', contentMarkdown: '继续', contentSha256: 'hash-u2',
        batchIndex: 1, positionInBatch: 0
      }),
      occurrence('a2-repeat-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-a2-repeat',
        contentMarkdown: '相同回答', contentSha256: 'hash-a2',
        batchIndex: 1, positionInBatch: 1
      }),
      occurrence('u1-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-u1',
        role: 'user', contentMarkdown: '较早问题', contentSha256: 'hash-u1',
        batchIndex: 1, positionInBatch: 2
      }),
      occurrence('a1-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-a1',
        contentMarkdown: '较早回答', contentSha256: 'hash-a1',
        batchIndex: 1, positionInBatch: 3
      }),
      occurrence('u2-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-u2',
        role: 'user', contentMarkdown: '继续', contentSha256: 'hash-u2',
        batchIndex: 1, positionInBatch: 4
      }),
      occurrence('a2-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-a2',
        contentMarkdown: '相同回答', contentSha256: 'hash-a2',
        batchIndex: 1, positionInBatch: 5
      })
    ]
  };

  const graph = Reconciliation.buildIdentityGraph(evidence);
  const result = await Reconciliation.reconcileFrozenEvidence(evidence);
  const proofEdges = graph.edges.filter(
    edge => edge.proofCode === 'stable_viewport_ordered_source_anchors'
  );

  assert.equal(result.status, 'ok');
  assert.equal(result.audit.uniquePath, true);
  assert.equal(proofEdges.length, 2);
  assert.equal(result.audit.viewportAlignment.orderedSourceAnchorPairCount, 1);
  assert.deepEqual(result.logicalMessages.map(item => item.contentMarkdown), [
    '继续', '相同回答', '较早问题', '较早回答',
    '继续', '相同回答', '后续问题', '后续回答'
  ]);
});

test('ordered source anchors keep two stable anchors when a third source changes content', () => {
  const evidence = {
    session: { captureDirection: 'newest_to_oldest' },
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom',
        scrollTop: 400, scrollHeight: 1000, clientHeight: 600,
        stableSampleCount: 3, diagnosticCodes: []
      },
      {
        batchId: 'older', batchIndex: 1, sourceKind: 'dom',
        scrollTop: 100, scrollHeight: 1000, clientHeight: 600,
        stableSampleCount: 3, diagnosticCodes: []
      }
    ],
    occurrences: [
      occurrence('a-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-a',
        role: 'user', contentSha256: 'stable-a', batchIndex: 0, positionInBatch: 0
      }),
      occurrence('b-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-b',
        contentSha256: 'changed-b-new', batchIndex: 0, positionInBatch: 1
      }),
      occurrence('c-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-c',
        role: 'user', contentSha256: 'stable-c', batchIndex: 0, positionInBatch: 2
      }),
      occurrence('new-only', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-new-only',
        contentSha256: 'new-only', batchIndex: 0, positionInBatch: 3
      }),
      occurrence('old-only', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-old-only',
        role: 'user', contentSha256: 'old-only', batchIndex: 1, positionInBatch: 0
      }),
      occurrence('a-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-a',
        role: 'user', contentSha256: 'stable-a', batchIndex: 1, positionInBatch: 1
      }),
      occurrence('b-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-b',
        contentSha256: 'changed-b-old', batchIndex: 1, positionInBatch: 2
      }),
      occurrence('c-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-c',
        role: 'user', contentSha256: 'stable-c', batchIndex: 1, positionInBatch: 3
      })
    ]
  };

  const graph = Reconciliation.buildIdentityGraph(evidence);
  const proofEdges = graph.edges.filter(
    edge => edge.proofCode === 'stable_viewport_ordered_source_anchors'
  );

  assert.equal(graph.summary.viewportAlignment.orderedSourceAnchorPairCount, 1);
  assert.equal(
    graph.summary.viewportAlignment.failedSequenceDiagnostics.failedSequencePairCount,
    0
  );
  assert.deepEqual(
    proofEdges.map(edge => [edge.from, edge.to]),
    [['a-old', 'a-new'], ['c-old', 'c-new']]
  );
});

function uniqueTwoMessageViewportEvidence(newerScroll, olderScroll) {
  return {
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom',
        stableSampleCount: 3, diagnosticCodes: [], ...newerScroll
      },
      {
        batchId: 'older', batchIndex: 1, sourceKind: 'dom',
        stableSampleCount: 3, diagnosticCodes: [], ...olderScroll
      }
    ],
    occurrences: [
      occurrence('u-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentSha256: 'same-u', batchIndex: 0, positionInBatch: 0
      }),
      occurrence('a-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
        contentSha256: 'same-a', batchIndex: 0, positionInBatch: 1
      }),
      occurrence('u-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentSha256: 'same-u', batchIndex: 1, positionInBatch: 0
      }),
      occurrence('a-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        contentSha256: 'same-a', batchIndex: 1, positionInBatch: 1
      })
    ]
  };
}

test('normalized viewport proof rejects movement that does not go toward older history', () => {
  const graph = Reconciliation.buildIdentityGraph(uniqueTwoMessageViewportEvidence(
    { scrollTop: 300, scrollHeight: 1000, clientHeight: 600 },
    { scrollTop: 500, scrollHeight: 1200, clientHeight: 600 }
  ));

  assert.equal(graph.summary.viewportAlignment.pixelOverlapPairCount, 0);
  assert.equal(
    graph.edges.filter(edge => edge.proofCode === 'stable_viewport_sequence_overlap').length,
    0
  );
  assert.equal(
    graph.edges.filter(
      edge => edge.proofCode === 'stable_viewport_ordered_source_anchors'
    ).length,
    0
  );
});

test('normalized viewport proof rejects a movement of at least one viewport', () => {
  const graph = Reconciliation.buildIdentityGraph(uniqueTwoMessageViewportEvidence(
    { scrollTop: 400, scrollHeight: 1000, clientHeight: 600 },
    { scrollTop: 500, scrollHeight: 1800, clientHeight: 600 }
  ));

  assert.equal(graph.summary.viewportAlignment.pixelOverlapPairCount, 0);
  assert.equal(
    graph.edges.filter(edge => edge.proofCode === 'stable_viewport_sequence_overlap').length,
    0
  );
  assert.equal(
    graph.edges.filter(
      edge => edge.proofCode === 'stable_viewport_ordered_source_anchors'
    ).length,
    0
  );
});

test('non-pixel boundary uses two stable ordered source anchors without content guessing', () => {
  const evidence = uniqueTwoMessageViewportEvidence(
    { scrollTop: 400, scrollHeight: 1000, clientHeight: 600 },
    { scrollTop: 500, scrollHeight: 1800, clientHeight: 600 }
  );
  const [uNew, aNew, uOld, aOld] = evidence.occurrences;
  evidence.occurrences = [
    { ...uNew, sourceMessageId: 'source-u', positionInBatch: 0 },
    occurrence('changed-new', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-changed',
      contentSha256: 'changed-new', batchIndex: 0, positionInBatch: 1
    }),
    { ...aNew, sourceMessageId: 'source-a', positionInBatch: 2 },
    { ...uOld, sourceMessageId: 'source-u', positionInBatch: 0 },
    occurrence('changed-old', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-changed',
      contentSha256: 'changed-old', batchIndex: 1, positionInBatch: 1
    }),
    { ...aOld, sourceMessageId: 'source-a', positionInBatch: 2 }
  ];

  const graph = Reconciliation.buildIdentityGraph(evidence);
  const diagnostic = graph.summary.viewportAlignment.nonPixelOverlapDiagnostics;

  assert.equal(diagnostic.analyzedPairCount, 1);
  assert.equal(diagnostic.nonOlderMovementPairCount, 0);
  assert.equal(diagnostic.viewportOrLargerMovementPairCount, 1);
  assert.equal(diagnostic.stableOrderedAnchorCandidatePairCount, 1);
  assert.equal(diagnostic.identityDiagnostics.multipleReliableSharedAnchorPairCount, 1);
  assert.equal(diagnostic.identityDiagnostics.stableContentSharedAnchorCount, 2);
  assert.equal(diagnostic.identityDiagnostics.changedContentSharedAnchorCount, 1);
  assert.equal(graph.summary.viewportAlignment.uniqueSequencePairCount, 1);
  assert.equal(graph.summary.viewportAlignment.orderedSourceAnchorPairCount, 1);
  assert.equal(graph.summary.stableViewportOverlapCount, 1);
  assert.deepEqual(
    graph.edges.filter(
      edge => edge.proofCode === 'stable_non_pixel_ordered_source_anchors'
    ).map(edge => [edge.from, edge.to]),
    [['a-old', 'a-new'], ['u-old', 'u-new']]
  );
});

test('changed source content diagnostics classify context and content compatibility', () => {
  const batches = [
    {
      batchId: 'newer', batchIndex: 0, sourceKind: 'dom', scrollTop: 400,
      scrollHeight: 1000, clientHeight: 600, stableSampleCount: 3,
      diagnosticCodes: []
    },
    {
      batchId: 'older', batchIndex: 1, sourceKind: 'dom', scrollTop: 500,
      scrollHeight: 1800, clientHeight: 600, stableSampleCount: 3,
      diagnosticCodes: []
    }
  ];
  const definitions = [
    ['stable-start', 'user', '开头', '开头', 'stable-start'],
    ['normalized', 'user', 'hello   world', 'hello world', 'normalized'],
    ['contained', 'assistant', '完整回答\n\n补充', '完整回答', 'contained'],
    ['overlap', 'assistant', '第一段\n\n共享段', '共享段\n\n最后段', 'overlap'],
    ['incompatible', 'assistant', '旧内容', '完全不同', 'incompatible'],
    ['stable-end', 'user', '结尾', '结尾', 'stable-end']
  ];
  const occurrences = [];
  definitions.forEach(([sourceId, role, olderContent, newerContent, hash], index) => {
    occurrences.push(occurrence(`${sourceId}-new`, {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: sourceId, role,
      contentMarkdown: newerContent,
      contentSha256: sourceId.startsWith('stable') ? hash : `${hash}-new`,
      batchIndex: 0, positionInBatch: index
    }));
    occurrences.push(occurrence(`${sourceId}-old`, {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: sourceId, role,
      contentMarkdown: olderContent,
      contentSha256: sourceId.startsWith('stable') ? hash : `${hash}-old`,
      batchIndex: 1, positionInBatch: index
    }));
  });

  const graph = Reconciliation.buildIdentityGraph({ batches, occurrences });
  const diagnostic = graph.summary.viewportAlignment.changedSourceContentDiagnostics;

  assert.deepEqual(diagnostic, {
    analyzedPairCount: 1,
    changedSourceAnchorPairCount: 1,
    changedSourceAnchorCount: 4,
    userChangedSourceAnchorCount: 1,
    assistantChangedSourceAnchorCount: 3,
    stableContextProvenCount: 4,
    normalizedEqualCount: 1,
    containmentCount: 1,
    markdownUnitOverlapCount: 1,
    incompatibleCount: 1
  });
  const contextualEdges = graph.edges.filter(
    edge => edge.proofCode === 'stable_context_changed_assistant_source'
  );
  assert.equal(contextualEdges.length, 3);
  assert.equal(contextualEdges.some(edge => /normalized/.test(`${edge.from}:${edge.to}`)), false);
  assert.doesNotMatch(JSON.stringify(diagnostic), /hello|完整|共享|旧内容|sourceId/);
});

test('context-proven assistant fragments assemble from oldest batch to newest batch', async () => {
  const batches = [0, 1, 2].map(batchIndex => ({
    batchId: `batch-${batchIndex}`,
    batchIndex,
    sourceKind: 'dom',
    scrollTop: 400 - batchIndex * 150,
    scrollHeight: 1000,
    clientHeight: 600,
    stableSampleCount: 3,
    diagnosticCodes: []
  }));
  const fragments = ['第三段', '第二段', '第一段'];
  const occurrences = batches.flatMap((batch, batchIndex) => [
    occurrence(`start-${batchIndex}`, {
      batchId: batch.batchId, sourceKind: 'dom', sourceMessageId: 'stable-start',
      role: 'user', contentMarkdown: '开始', contentSha256: 'stable-start',
      batchIndex, positionInBatch: 0
    }),
    occurrence(`answer-${batchIndex}`, {
      batchId: batch.batchId, sourceKind: 'dom', sourceMessageId: 'long-answer',
      role: 'assistant', contentMarkdown: fragments[batchIndex],
      contentSha256: `fragment-${batchIndex}`, batchIndex, positionInBatch: 1
    }),
    occurrence(`end-${batchIndex}`, {
      batchId: batch.batchId, sourceKind: 'dom', sourceMessageId: 'stable-end',
      role: 'user', contentMarkdown: '结束', contentSha256: 'stable-end',
      batchIndex, positionInBatch: 2
    })
  ]);

  const result = await Reconciliation.reconcileFrozenEvidence({
    session: { captureDirection: 'newest_to_oldest' },
    batches,
    occurrences
  });

  assert.equal(result.status, 'ok');
  assert.equal(result.audit.uniquePath, true);
  assert.deepEqual(result.logicalMessages.map(item => [item.role, item.contentMarkdown]), [
    ['user', '开始'],
    ['assistant', '第一段\n\n第二段\n\n第三段'],
    ['user', '结束']
  ]);
  assert.equal(result.logicalMessages[1].sourceOccurrenceIds.length, 3);
});

test('context-proven assistant assembly removes exact and contained fragment repeats', async () => {
  const batches = [0, 1, 2].map(batchIndex => ({
    batchId: `dedupe-${batchIndex}`, batchIndex, sourceKind: 'dom',
    scrollTop: 400 - batchIndex * 150, scrollHeight: 1000, clientHeight: 600,
    stableSampleCount: 3, diagnosticCodes: []
  }));
  const fragments = ['完整回答', '完整回答', '完整回答\n\n补充'];
  const occurrences = batches.flatMap((batch, batchIndex) => [
    occurrence(`dedupe-start-${batchIndex}`, {
      batchId: batch.batchId, sourceKind: 'dom', sourceMessageId: 'dedupe-start',
      role: 'user', contentMarkdown: '开始', contentSha256: 'dedupe-start',
      batchIndex, positionInBatch: 0
    }),
    occurrence(`dedupe-answer-${batchIndex}`, {
      batchId: batch.batchId, sourceKind: 'dom', sourceMessageId: 'dedupe-answer',
      contentMarkdown: fragments[batchIndex],
      contentSha256: batchIndex < 2 ? 'same-answer' : 'longer-answer',
      batchIndex, positionInBatch: 1
    }),
    occurrence(`dedupe-end-${batchIndex}`, {
      batchId: batch.batchId, sourceKind: 'dom', sourceMessageId: 'dedupe-end',
      role: 'user', contentMarkdown: '结束', contentSha256: 'dedupe-end',
      batchIndex, positionInBatch: 2
    })
  ]);

  const result = await Reconciliation.reconcileFrozenEvidence({
    session: { captureDirection: 'newest_to_oldest' }, batches, occurrences
  });

  assert.equal(result.status, 'ok');
  assert.equal(result.audit.uniquePath, true);
  assert.equal(result.logicalMessages[1].contentMarkdown, '完整回答\n\n补充');
});

function assistantFragmentBoundaryEvidence(newerAnchor = 'user-anchor') {
  return {
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom', scrollTop: 400,
        scrollHeight: 1000, clientHeight: 600, stableSampleCount: 3,
        diagnosticCodes: []
      },
      {
        batchId: 'older', batchIndex: 1, sourceKind: 'dom', scrollTop: 100,
        scrollHeight: 1000, clientHeight: 600, stableSampleCount: 3,
        diagnosticCodes: []
      }
    ],
    occurrences: [
      occurrence('assistant-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
        contentMarkdown: 'shared paragraph\n\nnew ending', contentSha256: 'fragment-new',
        previousAnchor: newerAnchor, batchIndex: 0, positionInBatch: 0
      }),
      occurrence('user-new', {
        batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentMarkdown: 'later question', contentSha256: 'later-user',
        batchIndex: 0, positionInBatch: 1
      }),
      occurrence('user-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        role: 'user', contentMarkdown: 'earlier question', contentSha256: 'earlier-user',
        batchIndex: 1, positionInBatch: 0
      }),
      occurrence('assistant-old', {
        batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
        contentMarkdown: 'old intro\n\nshared paragraph', contentSha256: 'fragment-old',
        previousAnchor: 'user-anchor', batchIndex: 1, positionInBatch: 1
      })
    ]
  };
}

test('failed sequence diagnostics classify an anchored assistant fragment boundary', async () => {
  const evidence = assistantFragmentBoundaryEvidence();
  const graph = Reconciliation.buildIdentityGraph(evidence);
  const result = await Reconciliation.reconcileFrozenEvidence(evidence);

  assert.deepEqual(graph.summary.viewportAlignment.failedSequenceDiagnostics, {
    failedSequencePairCount: 1,
    assistantAssistantBoundaryPairCount: 1,
    userUserBoundaryPairCount: 0,
    userAssistantBoundaryPairCount: 0,
    assistantUserBoundaryPairCount: 0,
    unknownBoundaryPairCount: 0,
    oneMessageExactPairCount: 0,
    assistantUnitOverlapPairCount: 1,
    assistantContainmentPairCount: 0,
    samePreviousAnchorPairCount: 1,
    assistantOverlapSameAnchorPairCount: 1,
    boundaryGapDiagnostics: {
      ...emptyBoundaryGapDiagnostics(),
      invalidGeometryPairCount: 1
    },
    contentRootGapDiagnostics: {
      ...emptyContentRootGapDiagnostics(),
      missingProtocolPairCount: 1
    },
    identityDiagnostics: {
      ...emptyIdentityDiagnostics(),
      analyzedPairCount: 1,
      pairWithMissingSourceCount: 1,
      zeroReliableSharedAnchorPairCount: 1
    }
  });
  assert.equal(
    graph.edges.filter(edge => edge.proofCode === 'stable_viewport_sequence_overlap').length,
    0
  );
  assert.equal(result.audit.uniquePath, false);
});

test('failed sequence diagnostics identify one reliable source anchor with changed content', () => {
  const evidence = assistantFragmentBoundaryEvidence();
  evidence.occurrences = evidence.occurrences.map(item => {
    if (item.occurrenceId === 'assistant-new') {
      return { ...item, sourceMessageId: 'shared-source' };
    }
    if (item.occurrenceId === 'assistant-old') {
      return { ...item, sourceMessageId: 'shared-source' };
    }
    return item;
  });

  const graph = Reconciliation.buildIdentityGraph(evidence);
  const identity = graph.summary.viewportAlignment.failedSequenceDiagnostics
    .identityDiagnostics;

  assert.deepEqual(identity, {
    analyzedPairCount: 1,
    pairWithMissingSourceCount: 1,
    pairWithSourceReuseCount: 0,
    pairWithRoleConflictCount: 0,
    zeroReliableSharedAnchorPairCount: 0,
    oneReliableSharedAnchorPairCount: 1,
    multipleReliableSharedAnchorPairCount: 0,
    reliableSharedAnchorCount: 1,
    stableContentSharedAnchorCount: 0,
    changedContentSharedAnchorCount: 1,
    reversedSharedAnchorPairCount: 0,
    boundarySpansSharedAnchorPairCount: 1
  });
  assert.equal(
    graph.edges.filter(edge => edge.proofCode === 'stable_viewport_sequence_overlap').length,
    0
  );
  assert.equal(
    graph.edges.filter(
      edge => edge.proofCode === 'stable_viewport_ordered_source_anchors'
    ).length,
    0
  );
  assert.equal(
    graph.edges.filter(
      edge => edge.proofCode === 'stable_context_changed_assistant_source'
    ).length,
    0
  );
  assert.doesNotMatch(JSON.stringify(identity), /shared-source|fragment-new|fragment-old/);
});

test('failed sequence diagnostics separate reuse role conflicts and reversed anchors', () => {
  const evidence = assistantFragmentBoundaryEvidence();
  evidence.occurrences = [
    occurrence('new-a', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-a', role: 'user',
      contentSha256: 'stable-a', batchIndex: 0, positionInBatch: 0
    }),
    occurrence('new-b', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-b',
      contentSha256: 'new-b', batchIndex: 0, positionInBatch: 1
    }),
    occurrence('new-dup-1', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-dup',
      contentSha256: 'dup-1', batchIndex: 0, positionInBatch: 2
    }),
    occurrence('new-dup-2', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-dup',
      contentSha256: 'dup-2', batchIndex: 0, positionInBatch: 3
    }),
    occurrence('new-conflict', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: 'source-conflict',
      role: 'user', contentSha256: 'conflict', batchIndex: 0, positionInBatch: 4
    }),
    occurrence('old-b', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-b',
      contentSha256: 'old-b', batchIndex: 1, positionInBatch: 0
    }),
    occurrence('old-a', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-a', role: 'user',
      contentSha256: 'stable-a', batchIndex: 1, positionInBatch: 1
    }),
    occurrence('old-dup', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-dup',
      contentSha256: 'dup-old', batchIndex: 1, positionInBatch: 2
    }),
    occurrence('old-conflict', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: 'source-conflict',
      contentSha256: 'conflict', batchIndex: 1, positionInBatch: 3
    })
  ];

  const graph = Reconciliation.buildIdentityGraph(evidence);
  const identity = graph.summary.viewportAlignment.failedSequenceDiagnostics
    .identityDiagnostics;

  assert.deepEqual(identity, {
    analyzedPairCount: 1,
    pairWithMissingSourceCount: 0,
    pairWithSourceReuseCount: 1,
    pairWithRoleConflictCount: 1,
    zeroReliableSharedAnchorPairCount: 0,
    oneReliableSharedAnchorPairCount: 0,
    multipleReliableSharedAnchorPairCount: 1,
    reliableSharedAnchorCount: 2,
    stableContentSharedAnchorCount: 1,
    changedContentSharedAnchorCount: 1,
    reversedSharedAnchorPairCount: 1,
    boundarySpansSharedAnchorPairCount: 1
  });
  assert.equal(
    graph.edges.filter(edge => edge.proofCode === 'stable_viewport_sequence_overlap').length,
    0
  );
  assert.equal(
    graph.edges.filter(
      edge => edge.proofCode === 'stable_viewport_ordered_source_anchors'
    ).length,
    0
  );
  assert.equal(
    graph.edges.filter(
      edge => edge.proofCode === 'stable_context_changed_assistant_source'
    ).length,
    0
  );
  assert.doesNotMatch(
    JSON.stringify(identity),
    /source-a|source-b|source-dup|source-conflict|stable-a|new-b|old-b/
  );
});

test('failed sequence diagnostics do not treat different user anchors as the same turn', () => {
  const graph = Reconciliation.buildIdentityGraph(
    assistantFragmentBoundaryEvidence('different-user-anchor')
  );

  assert.equal(
    graph.summary.viewportAlignment.failedSequenceDiagnostics.samePreviousAnchorPairCount,
    0
  );
  assert.equal(
    graph.summary.viewportAlignment.failedSequenceDiagnostics
      .assistantOverlapSameAnchorPairCount,
    0
  );
});

test('failed sequence diagnostics classify roles without exposing boundary evidence', () => {
  const evidence = assistantFragmentBoundaryEvidence();
  evidence.occurrences = evidence.occurrences.map(item => (
    item.occurrenceId === 'assistant-old'
      ? {
          ...item,
          role: 'user',
          contentMarkdown: 'PRIVATE BOUNDARY TEXT',
          contentSha256: 'secret-boundary-hash',
          previousAnchor: 'secret-anchor-value'
        }
      : item
  ));
  const graph = Reconciliation.buildIdentityGraph(evidence);
  const diagnostics = graph.summary.viewportAlignment.failedSequenceDiagnostics;
  const serialized = JSON.stringify(diagnostics);

  assert.equal(diagnostics.failedSequencePairCount, 1);
  assert.equal(diagnostics.userAssistantBoundaryPairCount, 1);
  assert.doesNotMatch(
    serialized,
    /PRIVATE BOUNDARY TEXT|secret-boundary-hash|secret-anchor-value|assistant-old|assistant-new/i
  );
});

test('normalized boundary gap diagnostics aggregate dynamic viewport geometry', () => {
  const evidence = {
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom', scrollTop: 400,
        scrollHeight: 1000, clientHeight: 600, stableSampleCount: 3,
        diagnosticCodes: []
      },
      {
        batchId: 'middle', batchIndex: 1, sourceKind: 'dom', scrollTop: 500,
        scrollHeight: 1200, clientHeight: 600, stableSampleCount: 3,
        diagnosticCodes: []
      },
      {
        batchId: 'older', batchIndex: 2, sourceKind: 'dom', scrollTop: 600,
        scrollHeight: 1400, clientHeight: 600, stableSampleCount: 3,
        diagnosticCodes: []
      }
    ],
    occurrences: [
      occurrence('newer-user', {
        batchId: 'newer', sourceKind: 'dom', role: 'user',
        contentMarkdown: 'later user', contentSha256: 'later-user',
        batchIndex: 0, positionInBatch: 0,
        visibilityEvidence: {
          insideSelectedScrollContainer: true, top: 100, bottom: 140,
          geometryProtocol: 2, geometryKind: 'content_roots', contentRootCount: 1,
          contentTopInContainer: 120, contentBottomInContainer: 150
        }
      }),
      occurrence('newer-assistant', {
        batchId: 'newer', sourceKind: 'dom', contentMarkdown: 'later answer',
        contentSha256: 'later-answer', batchIndex: 0, positionInBatch: 1
      }),
      occurrence('middle-assistant-first', {
        batchId: 'middle', sourceKind: 'dom', contentMarkdown: 'middle first',
        contentSha256: 'middle-first', batchIndex: 1, positionInBatch: 0,
        visibilityEvidence: {
          insideSelectedScrollContainer: true, top: 50, bottom: 90,
          geometryProtocol: 2, geometryKind: 'content_roots', contentRootCount: 1,
          contentTopInContainer: 50, contentBottomInContainer: 90
        }
      }),
      occurrence('middle-assistant-last', {
        batchId: 'middle', sourceKind: 'dom', contentMarkdown: 'middle last',
        contentSha256: 'middle-last', batchIndex: 1, positionInBatch: 1,
        visibilityEvidence: {
          insideSelectedScrollContainer: true, top: 150, bottom: 192,
          geometryProtocol: 2, geometryKind: 'content_roots', contentRootCount: 1,
          contentTopInContainer: 160, contentBottomInContainer: 210
        }
      }),
      occurrence('older-user', {
        batchId: 'older', sourceKind: 'dom', role: 'user',
        contentMarkdown: 'older user', contentSha256: 'older-user',
        batchIndex: 2, positionInBatch: 0
      }),
      occurrence('older-assistant', {
        batchId: 'older', sourceKind: 'dom', contentMarkdown: 'older answer',
        contentSha256: 'older-answer', batchIndex: 2, positionInBatch: 1,
        visibilityEvidence: {
          insideSelectedScrollContainer: true, top: 60, bottom: 108,
          geometryProtocol: 2, geometryKind: 'content_roots', contentRootCount: 1,
          contentTopInContainer: 80, contentBottomInContainer: 120
        }
      })
    ]
  };

  const graph = Reconciliation.buildIdentityGraph(evidence);
  const gap = graph.summary.viewportAlignment.failedSequenceDiagnostics
    .boundaryGapDiagnostics;

  assert.deepEqual(gap, {
    geometryAvailablePairCount: 2,
    invalidGeometryPairCount: 0,
    negativeGapPairCount: 0,
    nonnegativeGapPairCount: 2,
    gapAtMost16PairCount: 1,
    gapAtMost64PairCount: 2,
    gapAtMost128PairCount: 2,
    gapAtMost256PairCount: 2,
    minNonnegativeGapPx: 8,
    maxNonnegativeGapPx: 42,
    assistantAssistantGeometryPairCount: 1,
    assistantUserGeometryPairCount: 1,
    assistantAssistantMaxNonnegativeGapPx: 42,
    assistantUserMaxNonnegativeGapPx: 8
  });
  assert.deepEqual(
    graph.summary.viewportAlignment.failedSequenceDiagnostics.contentRootGapDiagnostics,
    {
      protocol2PairCount: 2,
      missingProtocolPairCount: 0,
      contentRootGeometryPairCount: 2,
      wrapperFallbackPairCount: 0,
      invalidGeometryPairCount: 0,
      negativeGapPairCount: 0,
      nonnegativeGapPairCount: 2,
      gapAtMost16PairCount: 1,
      gapAtMost64PairCount: 2,
      gapAtMost128PairCount: 2,
      gapAtMost256PairCount: 2,
      minNonnegativeGapPx: 10,
      maxNonnegativeGapPx: 30,
      assistantAssistantGeometryPairCount: 1,
      assistantUserGeometryPairCount: 1,
      assistantAssistantMaxNonnegativeGapPx: 30,
      assistantUserMaxNonnegativeGapPx: 10
    }
  );
  assert.equal(
    graph.edges.filter(edge => edge.proofCode === 'stable_viewport_sequence_overlap').length,
    0
  );
});

test('normalized boundary gap diagnostics separate negative and invalid geometry safely', () => {
  const negativeEvidence = assistantFragmentBoundaryEvidence();
  negativeEvidence.occurrences = negativeEvidence.occurrences.map(item => {
    if (item.occurrenceId === 'assistant-new') {
      return {
        ...item,
        visibilityEvidence: {
          insideSelectedScrollContainer: true, top: 100, bottom: 150
        }
      };
    }
    if (item.occurrenceId === 'assistant-old') {
      return {
        ...item,
        visibilityEvidence: {
          insideSelectedScrollContainer: true, top: 360, bottom: 410
        }
      };
    }
    return item;
  });
  const negativeGraph = Reconciliation.buildIdentityGraph(negativeEvidence);
  const invalidGraph = Reconciliation.buildIdentityGraph(
    assistantFragmentBoundaryEvidence()
  );
  const negative = negativeGraph.summary.viewportAlignment.failedSequenceDiagnostics
    .boundaryGapDiagnostics;
  const invalid = invalidGraph.summary.viewportAlignment.failedSequenceDiagnostics
    .boundaryGapDiagnostics;

  assert.equal(negative.geometryAvailablePairCount, 1);
  assert.equal(negative.negativeGapPairCount, 1);
  assert.equal(negative.nonnegativeGapPairCount, 0);
  assert.equal(negative.gapAtMost256PairCount, 0);
  assert.equal(negative.minNonnegativeGapPx, 0);
  assert.equal(negative.maxNonnegativeGapPx, 0);
  assert.equal(invalid.geometryAvailablePairCount, 0);
  assert.equal(invalid.invalidGeometryPairCount, 1);
  assert.doesNotMatch(
    JSON.stringify({ negative, invalid }),
    /shared paragraph|assistant-new|user-anchor|visibilityEvidence|top|bottom/i
  );
});

test('content-root gap diagnostics separate missing protocol and wrapper fallback', () => {
  const missingGraph = Reconciliation.buildIdentityGraph(
    assistantFragmentBoundaryEvidence()
  );
  const fallbackEvidence = assistantFragmentBoundaryEvidence();
  fallbackEvidence.occurrences = fallbackEvidence.occurrences.map(item => {
    if (item.occurrenceId === 'assistant-new') {
      return {
        ...item,
        visibilityEvidence: {
          insideSelectedScrollContainer: true,
          geometryProtocol: 2,
          geometryKind: 'content_roots',
          contentRootCount: 1,
          contentTopInContainer: 100,
          contentBottomInContainer: 150
        }
      };
    }
    if (item.occurrenceId === 'assistant-old') {
      return {
        ...item,
        visibilityEvidence: {
          insideSelectedScrollContainer: true,
          geometryProtocol: 2,
          geometryKind: 'wrapper_fallback',
          contentRootCount: 1,
          contentTopInContainer: 360,
          contentBottomInContainer: 410
        }
      };
    }
    return item;
  });
  const fallbackGraph = Reconciliation.buildIdentityGraph(fallbackEvidence);
  const missing = missingGraph.summary.viewportAlignment.failedSequenceDiagnostics
    .contentRootGapDiagnostics;
  const fallback = fallbackGraph.summary.viewportAlignment.failedSequenceDiagnostics
    .contentRootGapDiagnostics;

  assert.deepEqual(missing, {
    ...emptyContentRootGapDiagnostics(),
    missingProtocolPairCount: 1
  });
  assert.deepEqual(fallback, {
    ...emptyContentRootGapDiagnostics(),
    protocol2PairCount: 1,
    wrapperFallbackPairCount: 1
  });
  assert.equal(
    fallbackGraph.edges.filter(edge => edge.proofCode === 'content_root_geometry').length,
    0
  );
  assert.doesNotMatch(
    JSON.stringify({ missing, fallback }),
    /assistant-new|assistant-old|shared paragraph|contentTopInContainer/i
  );
});

test('viewport sequence evidence is rejected when geometry is discontinuous', () => {
  const items = [
    occurrence('u-new', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
      role: 'user', contentSha256: 'same-u', batchIndex: 0, positionInBatch: 0
    }),
    occurrence('a-new', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
      contentSha256: 'same-a', batchIndex: 0, positionInBatch: 1
    }),
    occurrence('u-old', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
      role: 'user', contentSha256: 'same-u', batchIndex: 1, positionInBatch: 0
    }),
    occurrence('a-old', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
      contentSha256: 'same-a', batchIndex: 1, positionInBatch: 1
    })
  ];
  const graph = Reconciliation.buildIdentityGraph({
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom', scrollTop: 400,
        scrollHeight: 1000, clientHeight: 600, stableSampleCount: 3,
        diagnosticCodes: []
      },
      {
        batchId: 'older', batchIndex: 1, sourceKind: 'dom', scrollTop: 100,
        scrollHeight: 1200, clientHeight: 700, stableSampleCount: 3,
        diagnosticCodes: []
      }
    ],
    occurrences: items
  });

  assert.equal(
    graph.edges.filter(edge => edge.proofCode === 'stable_viewport_sequence_overlap').length,
    0
  );
  assert.deepEqual(graph.summary.viewportAlignment, {
    adjacentPairCount: 1,
    stablePairCount: 1,
    sameGeometryPairCount: 0,
    pixelOverlapPairCount: 0,
    unambiguousPairCount: 0,
    twoMessagePairCount: 0,
    boundarySequencePairCount: 0,
    uniqueSequencePairCount: 0,
    orderedSourceAnchorPairCount: 0,
    nonPixelOverlapDiagnostics: emptyNonPixelOverlapDiagnostics(),
    changedSourceContentDiagnostics: emptyChangedSourceContentDiagnostics(),
    failedSequenceDiagnostics: emptyFailedSequenceDiagnostics()
  });
});

test('viewport sequence evidence is rejected when the overlap sequence is not unique', () => {
  const repeatedPair = [
    occurrence('u-a', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
      role: 'user', contentSha256: 'repeat-u', batchIndex: 0, positionInBatch: 0
    }),
    occurrence('a-a', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
      contentSha256: 'repeat-a', batchIndex: 0, positionInBatch: 1
    }),
    occurrence('u-b', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
      role: 'user', contentSha256: 'repeat-u', batchIndex: 0, positionInBatch: 2
    }),
    occurrence('a-b', {
      batchId: 'newer', sourceKind: 'dom', sourceMessageId: null,
      contentSha256: 'repeat-a', batchIndex: 0, positionInBatch: 3
    }),
    occurrence('u-old', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
      role: 'user', contentSha256: 'repeat-u', batchIndex: 1, positionInBatch: 0
    }),
    occurrence('a-old', {
      batchId: 'older', sourceKind: 'dom', sourceMessageId: null,
      contentSha256: 'repeat-a', batchIndex: 1, positionInBatch: 1
    })
  ];
  const graph = Reconciliation.buildIdentityGraph({
    batches: [
      {
        batchId: 'newer', batchIndex: 0, sourceKind: 'dom', scrollTop: 400,
        scrollHeight: 1000, clientHeight: 600, stableSampleCount: 3,
        diagnosticCodes: []
      },
      {
        batchId: 'older', batchIndex: 1, sourceKind: 'dom', scrollTop: 100,
        scrollHeight: 1000, clientHeight: 600, stableSampleCount: 3,
        diagnosticCodes: []
      }
    ],
    occurrences: repeatedPair
  });

  assert.equal(
    graph.edges.filter(edge => edge.proofCode === 'stable_viewport_sequence_overlap').length,
    0
  );
});

test('two equally legal continuation targets block reconciliation', async () => {
  const result = await Reconciliation.reconcileFrozenEvidence({ occurrences: [
    occurrence('older', {
      contentMarkdown: 'opening\n\nshared', previousAnchor: 'u1', batchIndex: 0
    }),
    occurrence('target-1', {
      contentMarkdown: 'shared\n\nending one', previousAnchor: 'u1', batchIndex: 1,
      positionInBatch: 0
    }),
    occurrence('target-2', {
      contentMarkdown: 'shared\n\nending two', previousAnchor: 'u1', batchIndex: 1,
      positionInBatch: 1
    })
  ] });
  assert.equal(result.status, 'alignment_ambiguous');
  assert.equal(result.logicalMessages.length, 0);
});

test('frozen evidence reconciliation is deterministic across repeated runs', async () => {
  const evidence = { occurrences: [
    occurrence('u1', { role: 'user', contentMarkdown: 'question', positionInBatch: 0 }),
    occurrence('a1', { contentMarkdown: 'answer', positionInBatch: 1 })
  ] };
  const first = await Reconciliation.reconcileFrozenEvidence(evidence);
  const second = await Reconciliation.reconcileFrozenEvidence(evidence);
  assert.deepEqual(first, second);
  assert.match(first.sequenceHash, /^[a-f0-9]{16}$/);
});
