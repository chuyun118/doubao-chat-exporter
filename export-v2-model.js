(function attachExportV2Model(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaExportV2Model = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createExportV2Model() {
  'use strict';

  const LOG_PROTOCOL = 2;
  const SESSION_STATUS = Object.freeze([
    'capturing',
    'frozen',
    'reconciling',
    'verified',
    'failed',
    'cancelled'
  ]);
  const SOURCE_KINDS = Object.freeze(['dom', 'structured']);
  const ROLES = Object.freeze(['user', 'assistant', 'unknown']);
  const CAPTURE_PHASES = Object.freeze([
    'locating_checkpoint',
    'capturing_gap',
    'awaiting_top_confirmation'
  ]);
  const TASK_STATUS = Object.freeze([
    'capturing',
    'waiting_manual_handoff',
    'ready_for_next_segment',
    'complete',
    'failed',
    'cancelled'
  ]);
  const SEGMENT_STATUS = Object.freeze(['capturing', 'complete', 'superseded']);
  const HANDOFF_STATUS = Object.freeze(['none', 'waiting', 'ready']);

  function requireString(value, field) {
    const result = String(value || '');
    if (!result) throw new Error(`missing_${field}`);
    return result;
  }

  function optionalString(value) {
    return value == null ? null : String(value);
  }

  function nonNegativeNumber(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? Math.max(0, number) : 0;
  }

  function freezeRecord(value) {
    return Object.freeze({ ...(value || {}) });
  }

  function freezeRecordArray(values) {
    return Object.freeze(Array.from(values || [], value => freezeRecord(value)));
  }

  async function sha256Text(value, cryptoApi = globalThis.crypto) {
    if (!cryptoApi?.subtle) throw new Error('web_crypto_unavailable');
    const bytes = new TextEncoder().encode(String(value || ''));
    const digest = await cryptoApi.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('');
  }

  function createSession(input = {}) {
    const status = String(input.status || 'capturing');
    if (!SESSION_STATUS.includes(status)) throw new Error('invalid_session_status');
    const capturePhase = input.capturePhase == null || input.capturePhase === ''
      ? null
      : String(input.capturePhase);
    if (capturePhase != null && !CAPTURE_PHASES.includes(capturePhase)) {
      throw new Error('invalid_capture_phase');
    }
    const segmentStatus = String(input.segmentStatus || 'capturing');
    if (!SEGMENT_STATUS.includes(segmentStatus)) throw new Error('invalid_segment_status');
    return Object.freeze({
      sessionId: requireString(input.sessionId, 'session_id'),
      schemaVersion: LOG_PROTOCOL,
      conversationKey: requireString(input.conversationKey, 'conversation_key'),
      sourceUrl: String(input.sourceUrl || ''),
      sourceTitle: String(input.sourceTitle || ''),
      exporterVersion: String(input.exporterVersion || ''),
      status,
      capturePhase,
      startedAt: nonNegativeNumber(input.startedAt),
      updatedAt: nonNegativeNumber(input.updatedAt),
      frozenAt: input.frozenAt == null ? null : nonNegativeNumber(input.frozenAt),
      bottomEvidence: freezeRecord(input.bottomEvidence),
      topEvidence: freezeRecord(input.topEvidence),
      topConfirmationPending: freezeRecord(input.topConfirmationPending),
      reopenReasonCode: optionalString(input.reopenReasonCode),
      structuredSchemaFingerprint: optionalString(input.structuredSchemaFingerprint),
      lastCommittedCursor: freezeRecord(input.lastCommittedCursor),
      baselineUserCount: nonNegativeNumber(input.baselineUserCount),
      captureDirection: String(input.captureDirection || 'newest_to_oldest'),
      witnessesVerified: input.witnessesVerified == null
        ? null
        : Boolean(input.witnessesVerified),
      structuredObserved: Boolean(input.structuredObserved),
      taskId: optionalString(input.taskId),
      segmentIndex: nonNegativeNumber(input.segmentIndex),
      segmentStatus,
      segmentStopReason: optionalString(input.segmentStopReason),
      completeTurnCount: nonNegativeNumber(input.completeTurnCount),
      oldestBoundary: freezeRecord(input.oldestBoundary),
      newestBoundary: freezeRecord(input.newestBoundary)
    });
  }

  function createExportTask(input = {}) {
    const status = String(input.status || 'capturing');
    if (!TASK_STATUS.includes(status)) throw new Error('invalid_task_status');
    const handoffStatus = String(input.handoffStatus || 'none');
    if (!HANDOFF_STATUS.includes(handoffStatus)) throw new Error('invalid_handoff_status');
    return Object.freeze({
      taskId: requireString(input.taskId, 'task_id'),
      schemaVersion: LOG_PROTOCOL,
      conversationKey: requireString(input.conversationKey, 'conversation_key'),
      sourceUrl: String(input.sourceUrl || ''),
      sourceTitle: String(input.sourceTitle || ''),
      exporterVersion: String(input.exporterVersion || ''),
      status,
      startedAt: nonNegativeNumber(input.startedAt),
      updatedAt: nonNegativeNumber(input.updatedAt),
      segmentIds: Object.freeze(Array.from(input.segmentIds || [], String)),
      activeSegmentId: optionalString(input.activeSegmentId),
      bottomEvidence: freezeRecord(input.bottomEvidence),
      topEvidence: freezeRecord(input.topEvidence),
      handoffStatus,
      boundaryProofs: freezeRecordArray(input.boundaryProofs),
      verifiedSequenceHash: optionalString(input.verifiedSequenceHash)
    });
  }

  function createBatch(input = {}) {
    const sourceKind = String(input.sourceKind || 'dom');
    if (!SOURCE_KINDS.includes(sourceKind)) throw new Error('invalid_source_kind');
    return Object.freeze({
      batchId: requireString(input.batchId, 'batch_id'),
      sessionId: requireString(input.sessionId || 'unbound', 'session_id'),
      batchIndex: nonNegativeNumber(input.batchIndex),
      capturedAt: nonNegativeNumber(input.capturedAt),
      sourceKind,
      scrollTop: nonNegativeNumber(input.scrollTop),
      scrollHeight: nonNegativeNumber(input.scrollHeight),
      clientHeight: nonNegativeNumber(input.clientHeight),
      stableSampleCount: nonNegativeNumber(input.stableSampleCount),
      logicalSequenceHash: String(input.logicalSequenceHash || ''),
      historyCursorBefore: optionalString(input.historyCursorBefore),
      historyCursorAfter: optionalString(input.historyCursorAfter),
      hasMoreHistory: input.hasMoreHistory == null ? null : Boolean(input.hasMoreHistory),
      wrapperCount: nonNegativeNumber(input.wrapperCount),
      occurrenceCount: nonNegativeNumber(input.occurrenceCount),
      diagnosticCodes: Object.freeze(
        Array.from(input.diagnosticCodes || [], code => String(code))
      )
    });
  }

  function createOccurrence(input = {}) {
    const role = String(input.role || 'unknown');
    if (!ROLES.includes(role)) throw new Error('invalid_role');
    const sourceKind = String(input.sourceKind || 'dom');
    if (!SOURCE_KINDS.includes(sourceKind)) throw new Error('invalid_source_kind');
    return Object.freeze({
      occurrenceId: requireString(input.occurrenceId, 'occurrence_id'),
      sessionId: requireString(input.sessionId || 'unbound', 'session_id'),
      batchId: requireString(input.batchId || 'unbound', 'batch_id'),
      sourceKind,
      sourceMessageId: optionalString(input.sourceMessageId),
      conversationMessageId: optionalString(input.conversationMessageId),
      branchId: optionalString(input.branchId),
      turnId: optionalString(input.turnId),
      revisionId: optionalString(input.revisionId),
      role,
      roleEvidence: freezeRecord(input.roleEvidence),
      contentBlobId: optionalString(input.contentBlobId),
      contentSha256: String(input.contentSha256 || ''),
      contentLength: nonNegativeNumber(input.contentLength),
      batchIndex: nonNegativeNumber(input.batchIndex),
      domOrder: input.domOrder == null ? null : nonNegativeNumber(input.domOrder),
      structuredOrder: input.structuredOrder == null
        ? null
        : nonNegativeNumber(input.structuredOrder),
      positionInBatch: nonNegativeNumber(input.positionInBatch),
      visibilityEvidence: freezeRecord(input.visibilityEvidence),
      structuralSignature: String(input.structuralSignature || ''),
      exclusionCandidateReason: optionalString(input.exclusionCandidateReason),
      previousAnchor: optionalString(input.previousAnchor),
      nextAnchor: optionalString(input.nextAnchor),
      orderedAnchorIds: Object.freeze(
        Array.from(input.orderedAnchorIds || [], value => String(value))
      ),
      selected: input.selected == null ? null : Boolean(input.selected)
    });
  }

  function safeClassificationSummary(input = {}) {
    const anchors = Array.isArray(input.verifiedAnchors) ? input.verifiedAnchors : [];
    const first = anchors[0];
    const last = anchors.length > 1 ? anchors[anchors.length - 1] : null;
    const summary = {
      status: String(input.status || '') || undefined,
      verifiedAnchorCount: anchors.length,
      reusedSourceIdCount: input.reusedSourceIds?.size || 0,
      firstAnchorOlderIndex: first?.olderIndex,
      firstAnchorExistingIndex: first?.existingIndex,
      lastAnchorOlderIndex: last?.olderIndex,
      lastAnchorExistingIndex: last?.existingIndex,
      userInsideSegmentCount: input.userInsideSegmentCount,
      assistantInsideSegmentCount: input.assistantInsideSegmentCount
    };
    return Object.freeze(Object.fromEntries(
      Object.entries(summary).filter(([, value]) => value !== undefined)
    ));
  }

  return Object.freeze({
    LOG_PROTOCOL,
    SESSION_STATUS,
    CAPTURE_PHASES,
    TASK_STATUS,
    SEGMENT_STATUS,
    HANDOFF_STATUS,
    SOURCE_KINDS,
    ROLES,
    sha256Text,
    createExportTask,
    createSession,
    createBatch,
    createOccurrence,
    safeClassificationSummary
  });
});
