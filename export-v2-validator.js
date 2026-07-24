(function attachExportV2Validator(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaExportV2Validator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createExportV2Validator() {
  'use strict';

  const VALID_ROLES = new Set(['user', 'assistant']);
  const BLOCKING_CODES = Object.freeze([
    'capture_failed',
    'schema_uncalibrated',
    'top_unproven',
    'bottom_unproven',
    'alignment_ambiguous',
    'coverage_gap',
    'role_ambiguous',
    'conversation_changed',
    'nondeterministic_result'
  ]);
  const TASK_BLOCKING_CODES = Object.freeze([
    'bottom_unproven',
    'top_unproven',
    'segment_boundary_unproven',
    'role_ambiguous',
    'nondeterministic_result'
  ]);
  const VIEWPORT_COUNT_KEYS = Object.freeze([
    'adjacentPairCount',
    'stablePairCount',
    'sameGeometryPairCount',
    'pixelOverlapPairCount',
    'unambiguousPairCount',
    'twoMessagePairCount',
    'boundarySequencePairCount',
    'uniqueSequencePairCount',
    'orderedSourceAnchorPairCount'
  ]);
  const FAILED_SEQUENCE_COUNT_KEYS = Object.freeze([
    'failedSequencePairCount',
    'assistantAssistantBoundaryPairCount',
    'userUserBoundaryPairCount',
    'userAssistantBoundaryPairCount',
    'assistantUserBoundaryPairCount',
    'unknownBoundaryPairCount',
    'oneMessageExactPairCount',
    'assistantUnitOverlapPairCount',
    'assistantContainmentPairCount',
    'samePreviousAnchorPairCount',
    'assistantOverlapSameAnchorPairCount'
  ]);
  const BOUNDARY_GAP_COUNT_KEYS = Object.freeze([
    'geometryAvailablePairCount',
    'invalidGeometryPairCount',
    'negativeGapPairCount',
    'nonnegativeGapPairCount',
    'gapAtMost16PairCount',
    'gapAtMost64PairCount',
    'gapAtMost128PairCount',
    'gapAtMost256PairCount',
    'minNonnegativeGapPx',
    'maxNonnegativeGapPx',
    'assistantAssistantGeometryPairCount',
    'assistantUserGeometryPairCount',
    'assistantAssistantMaxNonnegativeGapPx',
    'assistantUserMaxNonnegativeGapPx'
  ]);
  const CONTENT_ROOT_GAP_COUNT_KEYS = Object.freeze([
    'protocol2PairCount',
    'missingProtocolPairCount',
    'contentRootGeometryPairCount',
    'wrapperFallbackPairCount',
    'invalidGeometryPairCount',
    'negativeGapPairCount',
    'nonnegativeGapPairCount',
    'gapAtMost16PairCount',
    'gapAtMost64PairCount',
    'gapAtMost128PairCount',
    'gapAtMost256PairCount',
    'minNonnegativeGapPx',
    'maxNonnegativeGapPx',
    'assistantAssistantGeometryPairCount',
    'assistantUserGeometryPairCount',
    'assistantAssistantMaxNonnegativeGapPx',
    'assistantUserMaxNonnegativeGapPx'
  ]);
  const IDENTITY_DIAGNOSTIC_COUNT_KEYS = Object.freeze([
    'analyzedPairCount',
    'pairWithMissingSourceCount',
    'pairWithSourceReuseCount',
    'pairWithRoleConflictCount',
    'zeroReliableSharedAnchorPairCount',
    'oneReliableSharedAnchorPairCount',
    'multipleReliableSharedAnchorPairCount',
    'reliableSharedAnchorCount',
    'stableContentSharedAnchorCount',
    'changedContentSharedAnchorCount',
    'reversedSharedAnchorPairCount',
    'boundarySpansSharedAnchorPairCount'
  ]);
  const NON_PIXEL_OVERLAP_COUNT_KEYS = Object.freeze([
    'analyzedPairCount',
    'nonOlderMovementPairCount',
    'viewportOrLargerMovementPairCount',
    'stableOrderedAnchorCandidatePairCount'
  ]);
  const CHANGED_SOURCE_CONTENT_COUNT_KEYS = Object.freeze([
    'analyzedPairCount',
    'changedSourceAnchorPairCount',
    'changedSourceAnchorCount',
    'userChangedSourceAnchorCount',
    'assistantChangedSourceAnchorCount',
    'stableContextProvenCount',
    'normalizedEqualCount',
    'containmentCount',
    'markdownUnitOverlapCount',
    'incompatibleCount'
  ]);

  function safeCountRecord(input, keys) {
    if (!input || typeof input !== 'object') return null;
    return Object.freeze(Object.fromEntries(keys
      .filter(key => Object.prototype.hasOwnProperty.call(input, key))
      .map(key => {
        const value = Number(input[key]);
        return [key, Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0];
      })));
  }

  function safeViewportAlignment(input) {
    const safe = safeCountRecord(input, VIEWPORT_COUNT_KEYS);
    if (!safe) return null;
    const failedSequenceCounts = safeCountRecord(
      input.failedSequenceDiagnostics, FAILED_SEQUENCE_COUNT_KEYS
    );
    const boundaryGapDiagnostics = safeCountRecord(
      input.failedSequenceDiagnostics?.boundaryGapDiagnostics,
      BOUNDARY_GAP_COUNT_KEYS
    );
    const contentRootGapDiagnostics = safeCountRecord(
      input.failedSequenceDiagnostics?.contentRootGapDiagnostics,
      CONTENT_ROOT_GAP_COUNT_KEYS
    );
    const identityDiagnostics = safeCountRecord(
      input.failedSequenceDiagnostics?.identityDiagnostics,
      IDENTITY_DIAGNOSTIC_COUNT_KEYS
    );
    const nonPixelCounts = safeCountRecord(
      input.nonPixelOverlapDiagnostics, NON_PIXEL_OVERLAP_COUNT_KEYS
    );
    const nonPixelIdentity = safeCountRecord(
      input.nonPixelOverlapDiagnostics?.identityDiagnostics,
      IDENTITY_DIAGNOSTIC_COUNT_KEYS
    );
    const nonPixelOverlapDiagnostics = nonPixelCounts
      ? Object.freeze({
          ...nonPixelCounts,
          ...(nonPixelIdentity ? { identityDiagnostics: nonPixelIdentity } : {})
        })
      : null;
    const changedSourceContentDiagnostics = safeCountRecord(
      input.changedSourceContentDiagnostics,
      CHANGED_SOURCE_CONTENT_COUNT_KEYS
    );
    const failedSequenceDiagnostics = failedSequenceCounts
      ? Object.freeze({
          ...failedSequenceCounts,
          ...(boundaryGapDiagnostics ? { boundaryGapDiagnostics } : {}),
          ...(contentRootGapDiagnostics ? { contentRootGapDiagnostics } : {}),
          ...(identityDiagnostics ? { identityDiagnostics } : {})
        })
      : null;
    return Object.freeze({
      ...safe,
      ...(nonPixelOverlapDiagnostics ? { nonPixelOverlapDiagnostics } : {}),
      ...(changedSourceContentDiagnostics ? { changedSourceContentDiagnostics } : {}),
      ...(failedSequenceDiagnostics ? { failedSequenceDiagnostics } : {})
    });
  }

  function countRoles(messages) {
    return messages.reduce((counts, message) => {
      if (message.role === 'user') counts.user += 1;
      if (message.role === 'assistant') counts.assistant += 1;
      return counts;
    }, { user: 0, assistant: 0 });
  }

  function validateExport(input = {}) {
    const evidence = input.evidence || {};
    const session = evidence.session || {};
    const first = input.first || {};
    const second = input.second || {};
    const messages = Array.from(first.logicalMessages || []);
    const codes = [];
    const add = code => {
      if (!codes.includes(code)) codes.push(code);
    };

    if (!['frozen', 'reconciling', 'verified'].includes(session.status)) {
      add('capture_failed');
    }
    if (evidence.structuredObserved && !session.structuredSchemaFingerprint) {
      add('schema_uncalibrated');
    }
    if (!session.topEvidence?.proven && !evidence.structuredCursorExhausted) {
      add('top_unproven');
    }
    if (!session.bottomEvidence?.proven) add('bottom_unproven');
    if (first.status !== 'ok' || second.status !== 'ok') add('alignment_ambiguous');

    const acceptedIds = new Set(messages.flatMap(message => (
      Array.from(message.sourceOccurrenceIds || [])
    )));
    const excludedIds = new Set(Array.from(first.exclusions || [])
      .map(item => item.occurrenceId).filter(Boolean));
    const undisposedOccurrenceCount = Array.from(evidence.occurrences || []).filter(item => !(
      acceptedIds.has(item.occurrenceId) || excludedIds.has(item.occurrenceId)
    )).length;
    const everyOccurrenceDisposed = undisposedOccurrenceCount === 0;
    const roleCounts = countRoles(messages);
    const baselineUserCount = Number(input.baselineUserCount || 0);
    const coverage = Object.freeze({
      everyOccurrenceDisposed,
      undisposedOccurrenceCount,
      uniquePath: first.audit?.uniquePath === true,
      witnessesVerified: evidence.witnessesVerified === true,
      baselineUserCount,
      observedUserCount: roleCounts.user,
      baselineMet: roleCounts.user >= baselineUserCount
    });
    if (
      !everyOccurrenceDisposed ||
      first.audit?.uniquePath !== true ||
      evidence.witnessesVerified !== true ||
      roleCounts.user < baselineUserCount
    ) {
      add('coverage_gap');
    }
    if (messages.some(message => !VALID_ROLES.has(message.role))) add('role_ambiguous');
    if (evidence.conversationChanged) add('conversation_changed');
    if (
      !first.sequenceHash ||
      !second.sequenceHash ||
      first.sequenceHash !== second.sequenceHash ||
      JSON.stringify(first.logicalMessages || []) !== JSON.stringify(second.logicalMessages || [])
    ) {
      add('nondeterministic_result');
    }

    const orderedCodes = BLOCKING_CODES.filter(code => codes.includes(code));
    return Object.freeze({
      ok: orderedCodes.length === 0,
      blockingReasonCodes: Object.freeze(orderedCodes),
      sequenceHash: first.sequenceHash || null,
      roleCounts: Object.freeze(roleCounts),
      coverage,
      logicalMessageCount: messages.length,
      rawOccurrenceCount: Array.from(evidence.occurrences || []).length
    });
  }

  function createAuditSummary(input = {}) {
    const evidence = input.evidence || {};
    const first = input.first || {};
    const second = input.second || {};
    const validation = input.validation || validateExport(input);
    const batches = Array.from(evidence.batches || []);
    return Object.freeze({
      logProtocol: 2,
      reconcilerVersion: '2.0.0',
      validatorVersion: '2.0.0',
      domBatchCount: batches.filter(batch => batch.sourceKind === 'dom').length,
      structuredBatchCount: batches.filter(batch => batch.sourceKind === 'structured').length,
      rawOccurrenceCount: Array.from(evidence.occurrences || []).length,
      logicalMessageCount: Array.from(first.logicalMessages || []).length,
      excludedOccurrenceCount: Array.from(first.exclusions || []).length,
      assistantFragmentMergeCount: Number(first.audit?.assistantFragmentMergeCount || 0),
      topProven: Boolean(
        evidence.session?.topEvidence?.proven || evidence.structuredCursorExhausted
      ),
      bottomProven: Boolean(evidence.session?.bottomEvidence?.proven),
      firstSequenceHash: first.sequenceHash || null,
      secondSequenceHash: second.sequenceHash || null,
      verifiedSequenceHash: validation.ok ? validation.sequenceHash : null,
      blockingReasonCodes: Object.freeze(
        Array.from(validation.blockingReasonCodes || [])
      ),
      coverage: validation.coverage || null,
      pathDiagnostics: Object.freeze({
        viewportAlignment: safeViewportAlignment(first.audit?.viewportAlignment),
        topology: first.audit?.topology || null
      })
    });
  }

  function yamlString(value) {
    return String(value || '').replace(/[\r\n]+/g, ' ').replace(/"/g, '\\"');
  }

  function serializeMarkdown(input = {}) {
    if (!input.validation?.ok) throw new Error('formal_export_not_verified');
    const messages = Array.from(input.messages || []);
    const counts = countRoles(messages);
    const characters = messages.reduce((result, message) => {
      if (message.role === 'user') result.user += String(message.contentMarkdown || '').length;
      if (message.role === 'assistant') {
        result.assistant += String(message.contentMarkdown || '').length;
      }
      return result;
    }, { user: 0, assistant: 0 });
    const header = [
      '---',
      `title: "${yamlString(input.title || '豆包对话')}"`,
      `source_url: "${yamlString(input.sourceUrl || '')}"`,
      `exported_at: "${yamlString(input.exportedAt || new Date().toISOString())}"`,
      `user_messages: ${counts.user}`,
      `assistant_messages: ${counts.assistant}`,
      `user_characters: ${characters.user}`,
      `assistant_characters: ${characters.assistant}`,
      'reconciler_version: "2.0.0"',
      `sequence_hash: "${yamlString(input.validation.sequenceHash || '')}"`,
      '---',
      '',
      `# ${String(input.title || '豆包对话').replace(/[\r\n]+/g, ' ')}`,
      ''
    ];
    const body = messages.flatMap((message, index) => [
      `## ${index + 1}. ${message.role === 'user' ? '我' : '豆包'}`,
      '',
      String(message.contentMarkdown || '').trim(),
      ''
    ]);
    return header.concat(body).join('\n').trimEnd() + '\n';
  }

  function messageBody(messages) {
    return Array.from(messages || []).flatMap((message, index) => [
      `## ${index + 1}. ${message.role === 'user' ? '我' : '豆包'}`,
      '',
      String(message.contentMarkdown || '').trim(),
      ''
    ]);
  }

  function serializeSegmentMarkdown(input = {}) {
    const messages = Array.from(input.messages || []);
    const completeTurnCount = Number(
      input.completeTurnCount ?? Math.floor(messages.length / 2)
    );
    const header = [
      '---',
      `title: "${yamlString(input.title || '豆包对话分段')}"`,
      `task_id: "${yamlString(input.taskId || '')}"`,
      `segment_index: ${Math.max(0, Number(input.segmentIndex || 0))}`,
      `complete_turns: ${Math.max(0, completeTurnCount)}`,
      `stop_reason: "${yamlString(input.stopReason || '')}"`,
      'full_export_proven: false',
      `sequence_hash: "${yamlString(input.sequenceHash || '')}"`,
      `source_url: "${yamlString(input.sourceUrl || '')}"`,
      `exported_at: "${yamlString(input.exportedAt || new Date().toISOString())}"`,
      '---',
      '',
      `# ${String(input.title || '豆包对话分段').replace(/[\r\n]+/g, ' ')}`,
      '',
      '> 这是可独立检查的分段文件，不代表已证明的全量对话。',
      ''
    ];
    return header.concat(messageBody(messages)).join('\n').trimEnd() + '\n';
  }

  function validateSegmentTask(input = {}) {
    const task = input.task || {};
    const segments = Array.from(input.segments || []);
    const first = input.firstMerge || {};
    const second = input.secondMerge || {};
    const codes = [];
    const add = code => {
      if (!codes.includes(code)) codes.push(code);
    };
    const oldest = segments[0]?.session || segments[0] || {};
    const newest = segments[segments.length - 1]?.session ||
      segments[segments.length - 1] || {};
    if (!newest.bottomEvidence?.proven) add('bottom_unproven');
    if (task.status !== 'complete' || !oldest.topEvidence?.proven) add('top_unproven');
    const expectedJoinCount = Math.max(0, segments.length - 1);
    if (
      first.status !== 'verified' ||
      second.status !== 'verified' ||
      Array.from(first.joins || []).length !== expectedJoinCount ||
      Array.from(second.joins || []).length !== expectedJoinCount ||
      Array.from(first.joins || []).some(join => join.status !== 'verified') ||
      Array.from(second.joins || []).some(join => join.status !== 'verified')
    ) add('segment_boundary_unproven');
    const turns = Array.from(first.turns || []);
    if (turns.some(turn => (
      turn?.user?.role !== 'user' || turn?.assistant?.role !== 'assistant'
    ))) add('role_ambiguous');
    if (
      !first.sequenceHash ||
      !second.sequenceHash ||
      first.sequenceHash !== second.sequenceHash ||
      JSON.stringify(first.turns || []) !== JSON.stringify(second.turns || [])
    ) add('nondeterministic_result');
    const orderedCodes = TASK_BLOCKING_CODES.filter(code => codes.includes(code));
    return Object.freeze({
      ok: orderedCodes.length === 0,
      blockingReasonCodes: Object.freeze(orderedCodes),
      sequenceHash: first.sequenceHash || null,
      segmentCount: segments.length,
      completeTurnCount: turns.length
    });
  }

  function serializeTaskMarkdown(input = {}) {
    if (!input.validation?.ok) throw new Error('task_export_not_verified');
    const turns = Array.from(input.turns || []);
    const messages = turns.flatMap(turn => [turn.user, turn.assistant]);
    const header = [
      '---',
      `title: "${yamlString(input.title || '豆包对话')}"`,
      `task_id: "${yamlString(input.taskId || '')}"`,
      `segment_count: ${Math.max(0, Number(input.validation.segmentCount || 0))}`,
      `complete_turns: ${turns.length}`,
      'full_export_proven: true',
      `sequence_hash: "${yamlString(input.validation.sequenceHash || '')}"`,
      `source_url: "${yamlString(input.sourceUrl || '')}"`,
      `exported_at: "${yamlString(input.exportedAt || new Date().toISOString())}"`,
      '---',
      '',
      `# ${String(input.title || '豆包对话').replace(/[\r\n]+/g, ' ')}`,
      ''
    ];
    return header.concat(messageBody(messages)).join('\n').trimEnd() + '\n';
  }

  return Object.freeze({
    BLOCKING_CODES,
    TASK_BLOCKING_CODES,
    validateExport,
    createAuditSummary,
    serializeMarkdown,
    serializeSegmentMarkdown,
    validateSegmentTask,
    serializeTaskMarkdown
  });
});
