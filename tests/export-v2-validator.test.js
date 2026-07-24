const test = require('node:test');
const assert = require('node:assert/strict');

const Validator = require('../export-v2-validator.js');

function validInput() {
  const messages = [
    { role: 'user', contentMarkdown: 'Question', sourceOccurrenceIds: ['o1'] },
    { role: 'assistant', contentMarkdown: 'Answer', sourceOccurrenceIds: ['o2'] }
  ];
  const first = {
    status: 'ok',
    logicalMessages: messages,
    exclusions: [],
    audit: { logicalMessageCount: 2, assistantFragmentMergeCount: 0, uniquePath: true },
    sequenceHash: 'abc123'
  };
  return {
    evidence: {
      session: {
        status: 'frozen',
        bottomEvidence: { proven: true },
        topEvidence: { proven: true },
        structuredSchemaFingerprint: 'schema-1'
      },
      occurrences: [{ occurrenceId: 'o1' }, { occurrenceId: 'o2' }],
      batches: [{ sourceKind: 'dom' }],
      witnessesVerified: true
    },
    first,
    second: JSON.parse(JSON.stringify(first)),
    baselineUserCount: 1
  };
}

test('complete deterministic evidence passes the formal export gate', () => {
  const result = Validator.validateExport(validInput());
  assert.equal(result.ok, true);
  assert.deepEqual(result.blockingReasonCodes, []);
  assert.equal(result.sequenceHash, 'abc123');
  assert.deepEqual(result.roleCounts, { user: 1, assistant: 1 });
});

test('validator returns only the documented blocking reason codes', () => {
  const cases = [
    ['capture_failed', input => { input.evidence.session.status = 'failed'; }],
    ['schema_uncalibrated', input => {
      input.evidence.structuredObserved = true;
      input.evidence.session.structuredSchemaFingerprint = null;
    }],
    ['top_unproven', input => { input.evidence.session.topEvidence = {}; }],
    ['bottom_unproven', input => { input.evidence.session.bottomEvidence = {}; }],
    ['alignment_ambiguous', input => { input.first.status = 'alignment_ambiguous'; }],
    ['coverage_gap', input => { input.evidence.occurrences.push({ occurrenceId: 'orphan' }); }],
    ['role_ambiguous', input => { input.first.logicalMessages[0].role = 'unknown'; }],
    ['conversation_changed', input => { input.evidence.conversationChanged = true; }],
    ['nondeterministic_result', input => { input.second.sequenceHash = 'different'; }]
  ];
  for (const [expected, mutate] of cases) {
    const input = validInput();
    mutate(input);
    const result = Validator.validateExport(input);
    assert.equal(result.ok, false, expected);
    assert.equal(result.blockingReasonCodes.includes(expected), true, expected);
  }
  const documented = new Set(cases.map(([code]) => code));
  const allCodes = cases.flatMap(([, mutate]) => {
    const input = validInput();
    mutate(input);
    return Validator.validateExport(input).blockingReasonCodes;
  });
  assert.equal(allCodes.every(code => documented.has(code)), true);
});

test('coverage requires the baseline count, a unique path, and located witnesses', () => {
  for (const mutate of [
    input => { input.baselineUserCount = 2; },
    input => { input.first.audit.uniquePath = false; },
    input => { input.evidence.witnessesVerified = false; },
    input => { delete input.evidence.witnessesVerified; }
  ]) {
    const input = validInput();
    mutate(input);
    assert.deepEqual(Validator.validateExport(input).blockingReasonCodes, ['coverage_gap']);
  }
});

test('coverage diagnostics identify the failed proof without exposing evidence IDs', () => {
  const input = validInput();
  input.first.audit.uniquePath = false;
  input.evidence.occurrences.push({ occurrenceId: 'secret-orphan-id' });
  const validation = Validator.validateExport(input);

  assert.deepEqual(validation.coverage, {
    everyOccurrenceDisposed: false,
    undisposedOccurrenceCount: 1,
    uniquePath: false,
    witnessesVerified: true,
    baselineUserCount: 1,
    observedUserCount: 1,
    baselineMet: true
  });
  assert.doesNotMatch(JSON.stringify(validation.coverage), /secret-orphan-id/);
});

test('an exhausted structured cursor can prove the top', () => {
  const input = validInput();
  input.evidence.session.topEvidence = {};
  input.evidence.structuredCursorExhausted = true;
  assert.equal(Validator.validateExport(input).ok, true);
});

test('audit summary contains counts and versions but no message text or IDs', () => {
  const input = validInput();
  input.first.audit.viewportAlignment = {
    adjacentPairCount: 5, stablePairCount: 4, sameGeometryPairCount: 3,
    pixelOverlapPairCount: 2, unambiguousPairCount: 2, twoMessagePairCount: 1,
    boundarySequencePairCount: 1, uniqueSequencePairCount: 0
  };
  input.first.audit.topology = {
    identityComponentCount: 9, ambiguousChoiceCount: 2, maxParallelChoiceCount: 3
  };
  input.first.logicalMessages[1].contentMarkdown = 'PRIVATE ANSWER TEXT';
  input.evidence.occurrences[0].sourceMessageId = 'secret-source-id';
  const validation = Validator.validateExport(input);
  const audit = Validator.createAuditSummary({ ...input, validation });
  const serialized = JSON.stringify(audit);

  assert.equal(audit.rawOccurrenceCount, 2);
  assert.equal(audit.logicalMessageCount, 2);
  assert.equal(audit.logProtocol, 2);
  assert.deepEqual(audit.coverage, {
    everyOccurrenceDisposed: true,
    undisposedOccurrenceCount: 0,
    uniquePath: true,
    witnessesVerified: true,
    baselineUserCount: 1,
    observedUserCount: 1,
    baselineMet: true
  });
  assert.deepEqual(audit.pathDiagnostics, {
    viewportAlignment: input.first.audit.viewportAlignment,
    topology: input.first.audit.topology
  });
  assert.doesNotMatch(serialized, /PRIVATE|secret-source-id|occurrenceId|sourceMessageId/);
});

test('audit keeps only integer fragment diagnostics and drops private evidence', () => {
  const input = validInput();
  input.first.audit.viewportAlignment = {
    adjacentPairCount: 5,
    orderedSourceAnchorPairCount: 4,
    nonPixelOverlapDiagnostics: {
      analyzedPairCount: 2,
      nonOlderMovementPairCount: 1,
      viewportOrLargerMovementPairCount: 1,
      stableOrderedAnchorCandidatePairCount: 2,
      identityDiagnostics: {
        analyzedPairCount: 2,
        multipleReliableSharedAnchorPairCount: 2,
        reliableSharedAnchorCount: 8,
        stableContentSharedAnchorCount: 7,
        changedContentSharedAnchorCount: 1,
        sourceMessageId: 'secret-non-pixel-source'
      },
      privateText: 'PRIVATE NON PIXEL'
    },
    changedSourceContentDiagnostics: {
      analyzedPairCount: 5,
      changedSourceAnchorPairCount: 2,
      changedSourceAnchorCount: 4,
      userChangedSourceAnchorCount: 1,
      assistantChangedSourceAnchorCount: 3,
      stableContextProvenCount: 4,
      normalizedEqualCount: 1,
      containmentCount: 1,
      markdownUnitOverlapCount: 1,
      incompatibleCount: 1,
      sourceMessageId: 'secret-changed-source',
      privateText: 'PRIVATE CHANGED CONTENT'
    },
    failedSequenceDiagnostics: {
      failedSequencePairCount: 4,
      assistantAssistantBoundaryPairCount: 3,
      userUserBoundaryPairCount: 0,
      userAssistantBoundaryPairCount: 1,
      assistantUserBoundaryPairCount: 0,
      unknownBoundaryPairCount: 0,
      oneMessageExactPairCount: 0,
      assistantUnitOverlapPairCount: 2,
      assistantContainmentPairCount: 1,
      samePreviousAnchorPairCount: 2,
      assistantOverlapSameAnchorPairCount: 2,
      boundaryGapDiagnostics: {
        geometryAvailablePairCount: 4,
        invalidGeometryPairCount: 0,
        negativeGapPairCount: 0,
        nonnegativeGapPairCount: 4,
        gapAtMost16PairCount: 1,
        gapAtMost64PairCount: 4,
        gapAtMost128PairCount: 4,
        gapAtMost256PairCount: 4,
        minNonnegativeGapPx: 8,
        maxNonnegativeGapPx: 42,
        assistantAssistantGeometryPairCount: 1,
        assistantUserGeometryPairCount: 3,
        assistantAssistantMaxNonnegativeGapPx: 30,
        assistantUserMaxNonnegativeGapPx: 42,
        rawTop: 123,
        privateCoordinate: 'PRIVATE COORDINATE'
      },
      contentRootGapDiagnostics: {
        protocol2PairCount: 4,
        missingProtocolPairCount: 0,
        contentRootGeometryPairCount: 3,
        wrapperFallbackPairCount: 1,
        invalidGeometryPairCount: 0,
        negativeGapPairCount: 1,
        nonnegativeGapPairCount: 2,
        gapAtMost16PairCount: 1,
        gapAtMost64PairCount: 2,
        gapAtMost128PairCount: 2,
        gapAtMost256PairCount: 2,
        minNonnegativeGapPx: 10,
        maxNonnegativeGapPx: 30,
        assistantAssistantGeometryPairCount: 1,
        assistantUserGeometryPairCount: 2,
        assistantAssistantMaxNonnegativeGapPx: 30,
        assistantUserMaxNonnegativeGapPx: 10,
        privateRootCoordinate: 'PRIVATE ROOT COORDINATE'
      },
      identityDiagnostics: {
        analyzedPairCount: 4,
        pairWithMissingSourceCount: 1,
        pairWithSourceReuseCount: 2,
        pairWithRoleConflictCount: 1,
        zeroReliableSharedAnchorPairCount: 1,
        oneReliableSharedAnchorPairCount: 2,
        multipleReliableSharedAnchorPairCount: 1,
        reliableSharedAnchorCount: 5,
        stableContentSharedAnchorCount: 3,
        changedContentSharedAnchorCount: 2,
        reversedSharedAnchorPairCount: 1,
        boundarySpansSharedAnchorPairCount: 3,
        sourceMessageId: 'secret-identity-source',
        contentSha256: 'secret-identity-hash',
        privateText: 'PRIVATE IDENTITY TEXT'
      },
      privateEvidence: 'PRIVATE ANSWER TEXT',
      sourceMessageId: 'secret-source-id'
    }
  };

  const validation = Validator.validateExport(input);
  const audit = Validator.createAuditSummary({ ...input, validation });
  const diagnostics = audit.pathDiagnostics.viewportAlignment.failedSequenceDiagnostics;

  assert.deepEqual(diagnostics, {
    failedSequencePairCount: 4,
    assistantAssistantBoundaryPairCount: 3,
    userUserBoundaryPairCount: 0,
    userAssistantBoundaryPairCount: 1,
    assistantUserBoundaryPairCount: 0,
    unknownBoundaryPairCount: 0,
    oneMessageExactPairCount: 0,
    assistantUnitOverlapPairCount: 2,
    assistantContainmentPairCount: 1,
    samePreviousAnchorPairCount: 2,
    assistantOverlapSameAnchorPairCount: 2,
    boundaryGapDiagnostics: {
      geometryAvailablePairCount: 4,
      invalidGeometryPairCount: 0,
      negativeGapPairCount: 0,
      nonnegativeGapPairCount: 4,
      gapAtMost16PairCount: 1,
      gapAtMost64PairCount: 4,
      gapAtMost128PairCount: 4,
      gapAtMost256PairCount: 4,
      minNonnegativeGapPx: 8,
      maxNonnegativeGapPx: 42,
      assistantAssistantGeometryPairCount: 1,
      assistantUserGeometryPairCount: 3,
      assistantAssistantMaxNonnegativeGapPx: 30,
      assistantUserMaxNonnegativeGapPx: 42
    },
    contentRootGapDiagnostics: {
      protocol2PairCount: 4,
      missingProtocolPairCount: 0,
      contentRootGeometryPairCount: 3,
      wrapperFallbackPairCount: 1,
      invalidGeometryPairCount: 0,
      negativeGapPairCount: 1,
      nonnegativeGapPairCount: 2,
      gapAtMost16PairCount: 1,
      gapAtMost64PairCount: 2,
      gapAtMost128PairCount: 2,
      gapAtMost256PairCount: 2,
      minNonnegativeGapPx: 10,
      maxNonnegativeGapPx: 30,
      assistantAssistantGeometryPairCount: 1,
      assistantUserGeometryPairCount: 2,
      assistantAssistantMaxNonnegativeGapPx: 30,
      assistantUserMaxNonnegativeGapPx: 10
    },
    identityDiagnostics: {
      analyzedPairCount: 4,
      pairWithMissingSourceCount: 1,
      pairWithSourceReuseCount: 2,
      pairWithRoleConflictCount: 1,
      zeroReliableSharedAnchorPairCount: 1,
      oneReliableSharedAnchorPairCount: 2,
      multipleReliableSharedAnchorPairCount: 1,
      reliableSharedAnchorCount: 5,
      stableContentSharedAnchorCount: 3,
      changedContentSharedAnchorCount: 2,
      reversedSharedAnchorPairCount: 1,
      boundarySpansSharedAnchorPairCount: 3
    }
  });
  assert.equal(
    audit.pathDiagnostics.viewportAlignment.orderedSourceAnchorPairCount,
    4
  );
  assert.deepEqual(
    audit.pathDiagnostics.viewportAlignment.nonPixelOverlapDiagnostics,
    {
      analyzedPairCount: 2,
      nonOlderMovementPairCount: 1,
      viewportOrLargerMovementPairCount: 1,
      stableOrderedAnchorCandidatePairCount: 2,
      identityDiagnostics: {
        analyzedPairCount: 2,
        multipleReliableSharedAnchorPairCount: 2,
        reliableSharedAnchorCount: 8,
        stableContentSharedAnchorCount: 7,
        changedContentSharedAnchorCount: 1
      }
    }
  );
  assert.deepEqual(
    audit.pathDiagnostics.viewportAlignment.changedSourceContentDiagnostics,
    {
      analyzedPairCount: 5,
      changedSourceAnchorPairCount: 2,
      changedSourceAnchorCount: 4,
      userChangedSourceAnchorCount: 1,
      assistantChangedSourceAnchorCount: 3,
      stableContextProvenCount: 4,
      normalizedEqualCount: 1,
      containmentCount: 1,
      markdownUnitOverlapCount: 1,
      incompatibleCount: 1
    }
  );
  assert.doesNotMatch(
    JSON.stringify(audit),
    /PRIVATE|secret-source-id|secret-identity|sourceMessageId|contentSha256|rawTop|privateCoordinate|privateRootCoordinate/
  );
});

test('Markdown contains visible formatting but no internal evidence metadata', () => {
  const input = validInput();
  const validation = Validator.validateExport(input);
  const markdown = Validator.serializeMarkdown({
    title: 'Long chat',
    sourceUrl: 'https://www.doubao.com/chat/123',
    exportedAt: '2026-07-17T00:00:00.000Z',
    validation,
    messages: [
      {
        role: 'user',
        contentMarkdown: '**Visible question**',
        sourceOccurrenceIds: ['secret-occurrence'],
        sourceMessageId: 'secret-source'
      },
      {
        role: 'assistant',
        contentMarkdown: '```js\nconst answer = true;\n```\n\n| A | B |',
        rawHash: 'secret-hash',
        token: 'secret-token',
        citationUrl: 'https://citation.example/private'
      }
    ]
  });

  assert.match(markdown, /## 1\. 我/);
  assert.match(markdown, /## 2\. 豆包/);
  assert.match(markdown, /```js/);
  assert.match(markdown, /\| A \| B \|/);
  assert.doesNotMatch(markdown, /secret-occurrence|secret-source|secret-hash|secret-token|citation\.example/);
});

test('formal Markdown serialization refuses failed validation', () => {
  assert.throws(() => Validator.serializeMarkdown({
    validation: { ok: false, blockingReasonCodes: ['coverage_gap'] },
    messages: []
  }), { message: 'formal_export_not_verified' });
});

function completeTurn(index = 1) {
  return {
    user: { role: 'user', contentMarkdown: `Question ${index}` },
    assistant: { role: 'assistant', contentMarkdown: `Answer ${index}` }
  };
}

function validSegmentTaskInput() {
  const turns = [completeTurn(1), completeTurn(2)];
  const merge = {
    status: 'verified',
    turns,
    joins: [{ status: 'verified', overlapTurnCount: 5 }],
    sequenceHash: 'task-sequence'
  };
  return {
    task: { taskId: 'task-1', status: 'complete', segmentIds: ['newer', 'older'] },
    segments: [
      { segmentId: 'older', session: { topEvidence: { proven: true } } },
      { segmentId: 'newer', session: { bottomEvidence: { proven: true } } }
    ],
    firstMerge: merge,
    secondMerge: JSON.parse(JSON.stringify(merge))
  };
}

test('partial segment Markdown is downloadable but labels itself non-full', () => {
  const markdown = Validator.serializeSegmentMarkdown({
    taskId: 'task-1', segmentIndex: 2,
    messages: [
      { role: 'user', contentMarkdown: 'Question' },
      { role: 'assistant', contentMarkdown: 'Answer' }
    ],
    completeTurnCount: 1,
    stopReason: 'turn_limit',
    sequenceHash: 'segment-hash'
  });

  assert.match(markdown, /task_id: "task-1"/);
  assert.match(markdown, /segment_index: 2/);
  assert.match(markdown, /complete_turns: 1/);
  assert.match(markdown, /stop_reason: "turn_limit"/);
  assert.match(markdown, /full_export_proven: false/);
  assert.match(markdown, /sequence_hash: "segment-hash"/);
});

test('task validation requires both ends, every join, roles, and deterministic hash', () => {
  const valid = Validator.validateSegmentTask(validSegmentTaskInput());
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.blockingReasonCodes, []);

  const cases = [
    ['bottom_unproven', input => { input.segments[1].session.bottomEvidence = {}; }],
    ['top_unproven', input => { input.segments[0].session.topEvidence = {}; }],
    ['segment_boundary_unproven', input => { input.firstMerge.status = 'unproven'; }],
    ['role_ambiguous', input => { input.firstMerge.turns[0].assistant.role = 'unknown'; }],
    ['nondeterministic_result', input => { input.secondMerge.sequenceHash = 'different'; }]
  ];
  for (const [code, mutate] of cases) {
    const input = validSegmentTaskInput();
    mutate(input);
    assert.equal(
      Validator.validateSegmentTask(input).blockingReasonCodes.includes(code),
      true,
      code
    );
  }
});

test('verified task Markdown is full and unverified task serialization is blocked', () => {
  const input = validSegmentTaskInput();
  const validation = Validator.validateSegmentTask(input);
  const markdown = Validator.serializeTaskMarkdown({
    taskId: 'task-1', title: 'Long chat',
    turns: input.firstMerge.turns, validation
  });
  assert.match(markdown, /full_export_proven: true/);
  assert.match(markdown, /complete_turns: 2/);
  assert.match(markdown, /## 1\. 我/);
  assert.match(markdown, /## 2\. 豆包/);
  assert.throws(() => Validator.serializeTaskMarkdown({
    validation: { ok: false }, turns: []
  }), { message: 'task_export_not_verified' });
});
