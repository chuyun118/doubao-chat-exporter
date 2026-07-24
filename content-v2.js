(function attachContentV2(root, factory) {
  const load = (globalName, localPath) => root[globalName] || (
    typeof module !== 'undefined' && module.exports ? require(localPath) : null
  );
  const api = factory({
    defaultAdapter: load('ColaDoubaoAdapter', './doubao-adapter.js'),
    defaultVirtualListProbe: load('ColaVirtualListProbe', './virtual-list-probe.js'),
    defaultRecoveryModel: load(
      'ColaCoordinateRebaseRecoveryModel', './coordinate-rebase-recovery-model.js'
    ),
    defaultRecoveryProbe: load(
      'ColaCoordinateRebaseRecoveryProbe', './coordinate-rebase-recovery-probe.js'
    ),
    defaultCalibrator: load('ColaStructuredCalibrator', './structured-calibrator.js'),
    defaultJournalClientModule: load(
      'ColaExportV2JournalClient', './export-v2-journal-client.js'
    ),
    defaultReadableJournalCore: load(
      'ColaReadableJournalCore', './readable-journal-core.js'
    ),
    defaultTraceCore: load('ColaCaptureTraceCore', './capture-trace-core.js'),
    defaultCheckpointSeekModel: load(
      'ColaCheckpointSeekModel', './checkpoint-seek-model.js'
    ),
    defaultStateMachine: load('ColaCaptureStateMachine', './capture-state-machine.js'),
    defaultReconciler: load('ColaReconciliationCoreV2', './reconciliation-core-v2.js'),
    defaultValidator: load('ColaExportV2Validator', './export-v2-validator.js'),
    defaultTurnCore: load('ColaSegmentTurnCore', './segment-turn-core.js'),
    defaultBoundaryCore: load('ColaSegmentBoundaryCore', './segment-boundary-core.js'),
    defaultCapturePolicy: load('ColaSegmentCapturePolicy', './segment-capture-policy.js')
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaContentV2 = api;
  if (root.window === root && root.chrome?.runtime?.onMessage && root.document) {
    api.installBrowserEntrypoint(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createContentV2(defaults) {
  'use strict';

  const STRUCTURED_EVENT_TYPE = 'COLA_DOUBAO_STRUCTURED_V2';
  const MAX_CAPTURE_BATCHES = 20000;
  const ENTRYPOINT_MARK = Symbol.for('cola.doubao.content.v2');

  function scalarAt(value, path) {
    if (!path) return null;
    return String(path).split('.').reduce((current, key) => current?.[key], value);
  }

  function normalizeRole(value) {
    const role = String(value || '').toLowerCase();
    if (role === 'user' || role === 'human') return 'user';
    if (role === 'assistant' || role === 'ai' || role === 'bot') return 'assistant';
    return 'unknown';
  }

  function sourceRoleKey(item) {
    const sourceMessageId = String(item?.sourceMessageId ?? item?.sourceId ?? '');
    const role = normalizeRole(item?.role);
    return sourceMessageId && role !== 'unknown'
      ? `${sourceMessageId}\u0000${role}`
      : '';
  }

  function buildResumeCheckpoint(evidence = {}) {
    const batches = Array.from(evidence.batches || [])
      .filter(batch => batch.sourceKind === 'dom')
      .sort((left, right) => Number(right.batchIndex) - Number(left.batchIndex));
    const occurrences = Array.from(evidence.occurrences || []);
    const roleSets = new Map();
    for (const item of occurrences) {
      const sourceMessageId = String(item.sourceMessageId ?? item.sourceId ?? '');
      const role = normalizeRole(item.role);
      if (!sourceMessageId || role === 'unknown') continue;
      if (!roleSets.has(sourceMessageId)) roleSets.set(sourceMessageId, new Set());
      roleSets.get(sourceMessageId).add(role);
    }
    const batch = batches.find(candidate => occurrences.some(
      item => item.batchId === candidate.batchId
    ));
    if (!batch) throw new Error('checkpoint_batch_missing');
    const inBatch = occurrences.filter(item => item.batchId === batch.batchId)
      .sort((left, right) => Number(left.positionInBatch) - Number(right.positionInBatch));
    const counts = new Map();
    for (const item of inBatch) {
      const key = sourceRoleKey(item);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    const anchors = inBatch.flatMap(item => {
      const key = sourceRoleKey(item);
      const sourceMessageId = String(item.sourceMessageId ?? item.sourceId ?? '');
      const role = normalizeRole(item.role);
      if (!key || counts.get(key) !== 1 || roleSets.get(sourceMessageId)?.size !== 1) return [];
      return [{ sourceMessageId, role }];
    });
    if (anchors.length < 2) throw new Error('checkpoint_anchor_insufficient');
    return Object.freeze({
      batchId: String(batch.batchId),
      batchIndex: Number(batch.batchIndex),
      anchors: Object.freeze(anchors)
    });
  }

  function matchResumeCheckpoint(checkpoint, stable) {
    const live = Array.from(stable?.occurrences || []);
    const counts = new Map();
    live.forEach(item => {
      const key = sourceRoleKey(item);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    });
    const positions = new Map();
    live.forEach((item, index) => {
      const key = sourceRoleKey(item);
      if (key && counts.get(key) === 1) positions.set(key, index);
    });
    const matchedPositions = Array.from(checkpoint?.anchors || []).flatMap(anchor => {
      const key = sourceRoleKey(anchor);
      return positions.has(key) ? [positions.get(key)] : [];
    });
    const orderMatches = matchedPositions.every((position, index) => (
      index === 0 || position > matchedPositions[index - 1]
    ));
    return Object.freeze({
      matched: matchedPositions.length >= 2 && orderMatches,
      matchedAnchorCount: matchedPositions.length,
      orderMatches
    });
  }

  function captureWindowFingerprint(stable) {
    const occurrences = Array.from(stable?.occurrences || []);
    if (!occurrences.length) return '';
    return JSON.stringify(occurrences.map(item => [
      normalizeRole(item.role),
      String(item.sourceMessageId ?? item.sourceId ?? ''),
      String(item.contentHash ?? item.contentSha256 ?? item.contentMarkdown ?? '')
    ]));
  }

  function isAssistantBoundaryComplete(stable = {}) {
    const occurrences = Array.from(stable.occurrences || []);
    const last = occurrences[occurrences.length - 1];
    const visibility = last?.visibilityEvidence || {};
    const top = Number(visibility.contentTopInContainer);
    const bottom = Number(visibility.contentBottomInContainer);
    const clientHeight = Number(stable.scroll?.clientHeight);
    return Boolean(
      last?.role === 'assistant' &&
      Number(visibility.geometryProtocol) === 2 &&
      visibility.geometryKind === 'content_roots' &&
      visibility.insideSelectedScrollContainer === true &&
      Number(visibility.contentRootCount) >= 1 &&
      Number.isFinite(top) &&
      Number.isFinite(bottom) &&
      Number.isFinite(clientHeight) &&
      top >= -1 &&
      bottom >= top &&
      bottom <= clientHeight + 1
    );
  }

  function occurrenceAnchorSummary(beforeStable, candidateStable) {
    function index(stable) {
      const counts = new Map();
      let missingCount = 0;
      Array.from(stable?.occurrences || []).forEach(item => {
        const sourceId = String(item.sourceMessageId ?? item.sourceId ?? '');
        const role = normalizeRole(item.role);
        if (!sourceId || role === 'unknown') {
          missingCount += 1;
          return;
        }
        const key = `${sourceId}\u0000${role}`;
        counts.set(key, (counts.get(key) || 0) + 1);
      });
      return {
        orderedValid: Array.from(stable?.occurrences || []).map(item => {
          const sourceId = String(item.sourceMessageId ?? item.sourceId ?? '');
          const role = normalizeRole(item.role);
          return sourceId && role !== 'unknown' ? `${sourceId}\u0000${role}` : null;
        }).filter(key => key && counts.get(key) === 1),
        collisionCount: Array.from(counts.values()).filter(count => count > 1).length,
        missingCount
      };
    }
    const before = index(beforeStable);
    const candidate = index(candidateStable);
    const candidatePositions = new Map(
      candidate.orderedValid.map((key, index) => [key, index])
    );
    const shared = before.orderedValid.filter(key => candidatePositions.has(key));
    const candidateOrder = shared.map(key => candidatePositions.get(key));
    const orderMatches = candidateOrder.every((position, index) => (
      index === 0 || position > candidateOrder[index - 1]
    ));
    const sharedAnchorCount = shared.length;
    return Object.freeze({
      sharedAnchorCount,
      orderMatches,
      anchorMatches: Boolean(
        sharedAnchorCount >= 2 &&
        before.collisionCount === 0 &&
        candidate.collisionCount === 0 &&
        orderMatches
      )
    });
  }

  function idPart(value) {
    return String(value || '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 80) || 'item';
  }

  function nextId(prefix, clock, sequence) {
    return `${prefix}-${Number(clock())}-${sequence}`;
  }

  function enrichNeighborEvidence(occurrences) {
    const items = Array.from(occurrences || []);
    const token = item => [
      String(item.role || 'unknown'),
      String(item.contentHash || item.contentSha256 || item.contentMarkdown || '')
    ].join(':');
    return items.map((item, index) => ({
      ...item,
      sourceMessageId: item.sourceMessageId ?? item.sourceId ?? null,
      previousAnchor: item.previousAnchor ?? (index > 0 ? token(items[index - 1]) : null),
      nextAnchor: item.nextAnchor ?? (index + 1 < items.length ? token(items[index + 1]) : null),
      orderedAnchorIds: Array.from(item.orderedAnchorIds || [])
    }));
  }

  function hydrateEvidence(evidence = {}) {
    const blobById = new Map(Array.from(evidence.blobs || []).map(blob => (
      [blob.contentBlobId, blob]
    )));
    const batchById = new Map(Array.from(evidence.batches || []).map(batch => (
      [batch.batchId, batch]
    )));
    const grouped = new Map();
    Array.from(evidence.occurrences || []).forEach(occurrence => {
      const batch = batchById.get(occurrence.batchId) || {};
      const hydrated = {
        ...occurrence,
        batchIndex: occurrence.batchIndex ?? batch.batchIndex ?? 0,
        sourceKind: occurrence.sourceKind || batch.sourceKind || 'dom',
        contentMarkdown: occurrence.contentMarkdown ??
          blobById.get(occurrence.contentBlobId)?.normalizedMarkdown ?? ''
      };
      const key = occurrence.batchId || `unbound:${hydrated.batchIndex}`;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(hydrated);
    });
    const enriched = [];
    grouped.forEach(items => {
      enrichNeighborEvidence(items.sort((left, right) => (
        Number(left.positionInBatch || 0) - Number(right.positionInBatch || 0)
      ))).forEach(item => enriched.push(item));
    });
    const batches = Array.from(evidence.batches || []);
    const occurrenceBatchIds = new Set(enriched.map(item => item.batchId));
    const domBatches = batches.filter(batch => batch.sourceKind === 'dom');
    const derivedWitnessesVerified = Boolean(
      evidence.session?.topEvidence?.proven &&
      evidence.session?.bottomEvidence?.proven &&
      domBatches.length > 0 &&
      domBatches.every(batch => occurrenceBatchIds.has(batch.batchId))
    );
    return {
      ...evidence,
      occurrences: enriched,
      structuredObserved: Boolean(
        evidence.session?.structuredObserved ||
        batches.some(batch => batch.sourceKind === 'structured')
      ),
      structuredCursorExhausted: batches.some(batch => (
        batch.sourceKind === 'structured' && batch.hasMoreHistory === false
      )),
      witnessesVerified: evidence.witnessesVerified ??
        evidence.session?.witnessesVerified ?? derivedWitnessesVerified
    };
  }

  function structuredOccurrences(calibration, sessionId, batchIndex, clock) {
    const mapping = calibration.mapping || {};
    return Array.from(calibration.activeItems || []).map((item, positionInBatch) => ({
      occurrenceId: [
        idPart(sessionId), 'structured', batchIndex, positionInBatch,
        idPart(scalarAt(item, mapping.idPath) || Number(clock()))
      ].join('-'),
      conversationMessageId: scalarAt(item, mapping.idPath),
      branchId: scalarAt(item, mapping.branchPath),
      role: normalizeRole(scalarAt(item, mapping.rolePath)),
      roleEvidence: { kind: 'calibrated_structured_schema' },
      contentMarkdown: String(scalarAt(item, mapping.textPath) || '').replace(/\r\n?/g, '\n'),
      structuredOrder: scalarAt(item, mapping.orderPath),
      positionInBatch,
      selected: mapping.selectedPath ? scalarAt(item, mapping.selectedPath) !== false : true,
      structuralSignature: `structured:${calibration.fingerprint}`
    })).filter(item => item.contentMarkdown);
  }

  function candidateArrays(events) {
    return Array.from(events || []).flatMap(event => (
      Array.from(event?.candidateArrays || [])
    ));
  }

  function cursorValue(candidate, kind) {
    const list = kind === 'cursor'
      ? candidate?.cursorCandidates
      : candidate?.hasMoreCandidates;
    return Array.from(list || [])[0]?.value;
  }

  function createV2Coordinator(options = {}) {
    const {
      adapter,
      calibrator,
      journalClient,
      stateMachine,
      reconciler,
      validator,
      downloader
    } = options;
    const traceCore = options.traceCore || defaults.defaultTraceCore;
    const recoveryModel = options.recoveryModel || defaults.defaultRecoveryModel;
    const turnCore = options.turnCore || defaults.defaultTurnCore;
    const boundaryCore = options.boundaryCore || defaults.defaultBoundaryCore;
    const capturePolicy = options.capturePolicy || defaults.defaultCapturePolicy;
    const readableJournalCore = options.readableJournalCore ||
      defaults.defaultReadableJournalCore;
    const clock = options.clock || (() => Date.now());
    if (!journalClient) throw new Error('journal_client_unavailable');
    let idSequence = 0;

    function advance(state, to) {
      return stateMachine.transition(state, { type: 'advance', to });
    }

    async function reprocess(sessionId) {
      const rawEvidence = await journalClient.loadEvidence(sessionId);
      const evidence = hydrateEvidence(rawEvidence);
      const first = await reconciler.reconcileFrozenEvidence(evidence);
      const second = await reconciler.reconcileFrozenEvidence(evidence);
      const baselineUserCount = Number(evidence.session?.baselineUserCount || 0);
      const validation = validator.validateExport({
        evidence, first, second, baselineUserCount
      });
      const audit = validator.createAuditSummary({ evidence, first, second, validation });
      const run = await journalClient.recordRun(sessionId, {
        runId: nextId('run', clock, ++idSequence),
        reconcilerVersion: '2.0.0',
        validatorVersion: '2.0.0',
        status: validation.ok ? 'verified' : 'failed',
        blockingReasonCodes: validation.blockingReasonCodes,
        sequenceHash: validation.sequenceHash,
        audit
      });
      return {
        run,
        validation,
        messages: validation.ok ? Array.from(first.logicalMessages || []) : [],
        evidence
      };
    }

    async function appendDomBatch(context, stable) {
      const batchIndex = context.batchIndex;
      const raw = Array.from(stable.occurrences || []).map((item, index) => ({
        ...item,
        sourceMessageId: item.sourceMessageId ?? item.sourceId ?? null,
        occurrenceId: item.occurrenceId || [
          idPart(context.sessionId), 'dom', batchIndex, index, ++idSequence
        ].join('-'),
        positionInBatch: item.positionInBatch ?? index
      }));
      const scroll = stable.scroll || {};
      await journalClient.appendBatch(context.sessionId, {
        batch: {
          batchId: `${idPart(context.sessionId)}-dom-${batchIndex}`,
          batchIndex,
          sourceKind: 'dom',
          scrollTop: scroll.scrollTop,
          scrollHeight: scroll.scrollHeight,
          clientHeight: scroll.clientHeight,
          stableSampleCount: stable.stableSampleCount,
          wrapperCount: stable.wrapperCount,
          diagnosticCodes: Array.from(stable.diagnostics || [], item => item.code || item)
        },
        occurrences: raw,
        cursor: {
          ...(stable.cursor || {}),
          batchIndex,
          oldestFingerprint: raw[0]?.contentHash || raw[0]?.contentSha256 || ''
        }
      });
      return raw;
    }

    async function appendStructured(context, domSamples, events) {
      const arrays = candidateArrays(events);
      if (arrays.length === 0) return null;
      const calibration = calibrator.calibrate({
        domSamples,
        structuredCandidates: arrays
      });
      if (calibration.status !== 'calibrated') {
        context.structuredObserved = true;
        const occurrences = arrays.map((candidate, positionInBatch) => ({
          occurrenceId: [
            idPart(context.sessionId), 'structured-raw', context.batchIndex,
            positionInBatch, ++idSequence
          ].join('-'),
          role: 'unknown',
          roleEvidence: { kind: 'uncalibrated_structured_candidate' },
          contentMarkdown: JSON.stringify(candidate),
          positionInBatch,
          selected: false,
          exclusionCandidateReason: 'uncalibrated_structured_candidate',
          structuralSignature: `structured-raw:${idPart(candidate.arrayPath)}`
        }));
        const firstCandidate = arrays[0];
        await journalClient.appendBatch(context.sessionId, {
          batch: {
            batchId: `${idPart(context.sessionId)}-structured-raw-${context.batchIndex}-${++idSequence}`,
            batchIndex: context.batchIndex,
            sourceKind: 'structured',
            stableSampleCount: 1,
            historyCursorAfter: cursorValue(firstCandidate, 'cursor'),
            hasMoreHistory: cursorValue(firstCandidate, 'hasMore') ?? null,
            diagnosticCodes: ['schema_uncalibrated']
          },
          occurrences,
          cursor: {
            ...(context.lastCursor || {}),
            batchIndex: context.batchIndex,
            structuredSchemaFingerprint: null
          }
        });
        return { ...calibration, appendedOccurrenceCount: occurrences.length };
      }
      context.structuredObserved = true;
      context.structuredSchemaFingerprint = calibration.fingerprint;
      const matchedCandidate = arrays.find(candidate => (
        !calibration.mapping?.arrayPath ||
        candidate.arrayPath === calibration.mapping.arrayPath
      )) || arrays[0];
      const occurrences = structuredOccurrences(
        calibration, context.sessionId, context.batchIndex, clock
      );
      if (occurrences.length === 0) return calibration;
      const hasMore = cursorValue(matchedCandidate, 'hasMore');
      await journalClient.appendBatch(context.sessionId, {
        batch: {
          batchId: `${idPart(context.sessionId)}-structured-${context.batchIndex}-${++idSequence}`,
          batchIndex: context.batchIndex,
          sourceKind: 'structured',
          stableSampleCount: 1,
          historyCursorAfter: cursorValue(matchedCandidate, 'cursor'),
          hasMoreHistory: hasMore == null ? null : Boolean(hasMore)
        },
        occurrences,
        cursor: {
          ...(context.lastCursor || {}),
          batchIndex: context.batchIndex,
          structuredSchemaFingerprint: calibration.fingerprint,
          structuredCursor: cursorValue(matchedCandidate, 'cursor') ?? null,
          structuredHasMore: hasMore == null ? null : Boolean(hasMore)
        }
      });
      return { ...calibration, appendedOccurrenceCount: occurrences.length };
    }

    async function captureLoop(context, initialState) {
      let state = initialState;
      let domSamples = [];
      const recentWindowFingerprints = new Set();
      const fingerprintOrder = [];
      let previousWindowFingerprint = '';
      let pendingMoveTrace = null;
      let pendingMoveBeforeStable = null;

      async function createRecoveryAttempt(diagnostic, stable, batchIndex) {
        if (
          diagnostic?.classification !== 'coordinate_rebase' ||
          !pendingMoveBeforeStable ||
          !adapter.probeCoordinateRecovery ||
          !recoveryModel?.planRecovery ||
          !recoveryModel?.certifyRecovery
        ) return null;
        const plan = recoveryModel.planRecovery({
          ...(pendingMoveTrace || {}),
          afterStable: stable.scroll
        });
        if (plan.status !== 'planned') {
          return Object.freeze({
            witness: Object.freeze({
              status: 'rejected',
              reasonCode: plan.reasonCode,
              candidateTop: plan.candidateTop,
              observedTop: 0,
              positionErrorPx: 0,
              sharedAnchorCount: 0,
              anchorOrderMatches: false
            }),
            recoveredStable: null
          });
        }
        try {
          const observation = await adapter.probeCoordinateRecovery({
            candidateTop: plan.candidateTop,
            batchIndex,
            state,
            beforeStable: pendingMoveBeforeStable,
            resetTop: Number(stable.scroll?.scrollTop || 0)
          });
          const anchors = occurrenceAnchorSummary(
            pendingMoveBeforeStable,
            observation?.candidate
          );
          const certificate = recoveryModel.certifyRecovery(plan, {
            observedTop: observation?.candidate?.scroll?.scrollTop,
            containerStable: Boolean(observation?.containerStable),
            writeReachedCandidate: Math.abs(
              Number(observation?.afterWrite?.scrollTop) - plan.candidateTop
            ) <= 3,
            anchorMatches: anchors.anchorMatches
          });
          const probeWriteTop = Number(observation?.afterWrite?.scrollTop);
          const probeWriteHeight = Number(observation?.afterWrite?.scrollHeight);
          const probeStableHeight = Number(observation?.candidate?.scroll?.scrollHeight);
          const witness = Object.freeze({
            status: certificate.status,
            reasonCode: certificate.reasonCode,
            candidateTop: certificate.candidateTop,
            observedTop: certificate.observedTop,
            positionErrorPx: certificate.positionErrorPx,
            sharedAnchorCount: anchors.sharedAnchorCount,
            anchorOrderMatches: anchors.orderMatches,
            probeWriteTop: Number.isFinite(probeWriteTop) ? probeWriteTop : 0,
            probeWriteHeight: Number.isFinite(probeWriteHeight) ? probeWriteHeight : 0,
            probeStableHeight: Number.isFinite(probeStableHeight) ? probeStableHeight : 0,
            probeHeightGrowth: Number.isFinite(probeWriteHeight) &&
              Number.isFinite(probeStableHeight)
              ? probeStableHeight - probeWriteHeight
              : 0
          });
          const accepted = certificate.status === 'verified' ||
            certificate.status === 'verified_rebased';
          if (!accepted) {
            await adapter.restoreCoordinateRecovery?.({
              resetTop: Number(stable.scroll?.scrollTop || 0)
            });
          }
          return Object.freeze({
            witness,
            recoveredStable: accepted ? observation.candidate : null
          });
        } catch (_error) {
          return Object.freeze({
            witness: Object.freeze({
              status: 'rejected',
              reasonCode: 'probe_failed',
              candidateTop: plan.candidateTop,
              observedTop: 0,
              positionErrorPx: 0,
              sharedAnchorCount: 0,
              anchorOrderMatches: false
            }),
            recoveredStable: null
          });
        }
      }

      for (; context.batchIndex < MAX_CAPTURE_BATCHES; context.batchIndex += 1) {
        let stable = context.initialStable || await adapter.captureStableBatch({
          sessionId: context.sessionId,
          batchIndex: context.batchIndex,
          state,
          cursor: context.lastCursor
        });
        context.initialStable = null;
        let windowFingerprint = captureWindowFingerprint(stable);
        if (
          windowFingerprint &&
          windowFingerprint !== previousWindowFingerprint &&
          recentWindowFingerprints.has(windowFingerprint)
        ) {
          const traceInput = {
            ...(pendingMoveTrace || {}),
            cycleDetected: true,
            batchIndex: context.batchIndex,
            containerStable: Boolean(pendingMoveTrace?.containerStable),
            afterStable: stable.scroll
          };
          if (!traceCore?.provesOlderCoordinateProgress?.(traceInput)) {
            const diagnostic = traceCore?.classifyCycleTrace?.(traceInput) || null;
            const recoveryAttempt = await createRecoveryAttempt(
              diagnostic, stable, context.batchIndex
            );
            if (recoveryAttempt?.recoveredStable) {
              stable = recoveryAttempt.recoveredStable;
              windowFingerprint = captureWindowFingerprint(stable);
            } else {
              const error = new Error('capture_cycle_detected');
              error.diagnostic = recoveryAttempt?.witness
                ? Object.freeze({
                  ...diagnostic,
                  recoveryWitness: recoveryAttempt.witness
                })
                : diagnostic;
              throw error;
            }
          }
        }
        if (windowFingerprint && windowFingerprint !== previousWindowFingerprint) {
          recentWindowFingerprints.add(windowFingerprint);
          fingerprintOrder.push(windowFingerprint);
          if (fingerprintOrder.length > 2048) {
            recentWindowFingerprints.delete(fingerprintOrder.shift());
          }
        }
        previousWindowFingerprint = windowFingerprint;
        const appended = await appendDomBatch(context, stable);
        domSamples = domSamples.concat(appended).slice(-200);
        context.lastCursor = { ...(stable.cursor || {}), batchIndex: context.batchIndex };
        state = stateMachine.transition(state, {
          type: 'commit_cursor', cursor: context.lastCursor
        });
        const events = adapter.takeStructuredCandidates?.() || [];
        const structured = await appendStructured(context, domSamples, events);
        context.structuredOccurrenceCount += Number(
          structured?.appendedOccurrenceCount || 0
        );
        options.onProgress?.({
          stage: state.stage,
          committedBatchCount: context.batchIndex + 1,
          domOccurrenceCount: context.domOccurrenceCount += appended.length,
          structuredOccurrenceCount: context.structuredOccurrenceCount,
          cursor: { batchIndex: context.batchIndex },
          reasonCode: null
        });
        if (stable.atTop) {
          state = advance(state, 'confirming_top');
          const topEvidence = await adapter.confirmTop({ stable, state });
          if (!topEvidence?.proven) {
            if (topEvidence?.confirmationRequired) {
              await journalClient.markTopPending(context.sessionId, {
                kind: 'dom_top_requires_confirmation',
                batchIndex: context.batchIndex
              });
            }
            throw new Error(
              topEvidence?.confirmationRequired
                ? 'top_confirmation_required'
                : 'top_unproven'
            );
          }
          state = advance(state, 'frozen');
          const frozen = await journalClient.freezeSession(context.sessionId, {
            bottomEvidence: context.bottomEvidence,
            topEvidence,
            structuredSchemaFingerprint: context.structuredSchemaFingerprint || null,
            baselineUserCount: context.baselineUserCount,
            captureDirection: 'newest_to_oldest',
            structuredObserved: context.structuredObserved
          });
          return { state, frozen };
        }
        pendingMoveBeforeStable = stable;
        pendingMoveTrace = await adapter.moveOlder({
          sessionId: context.sessionId,
          batchIndex: context.batchIndex,
          committedCursor: context.lastCursor,
          stable
        });
      }
      throw new Error('capture_batch_limit');
    }

    async function finishCapture(context, state) {
      const captured = await captureLoop(context, state);
      let finalState = advance(captured.state, 'reconciling');
      const result = await reprocess(context.sessionId);
      finalState = advance(finalState, 'validating');
      finalState = advance(finalState, result.validation.ok ? 'verified' : 'failed');
      return {
        sessionId: context.sessionId,
        stage: finalState.stage,
        ...result
      };
    }

    async function start(input = {}) {
      let state = stateMachine.initialState(clock());
      state = advance(state, 'identifying_conversation');
      const identity = await adapter.identifyConversation(input);
      if (!identity?.conversationKey) throw new Error('conversation_not_identified');
      state = advance(state, 'opening_journal');
      const sessionId = String(input.sessionId || nextId('session', clock, ++idSequence));
      state = advance(state, 'confirming_bottom');
      const bottomEvidence = await adapter.confirmBottom({ identity });
      if (!bottomEvidence?.proven) throw new Error('bottom_unproven');
      await journalClient.createSession({
        sessionId,
        conversationKey: identity.conversationKey,
        sourceUrl: identity.sourceUrl || '',
        sourceTitle: identity.sourceTitle || '',
        exporterVersion: '2.0.0',
        baselineUserCount: Number(identity.baselineUserCount || input.baselineUserCount || 0),
        captureDirection: 'newest_to_oldest',
        bottomEvidence
      });
      state = advance(state, 'calibrating_structured_data');
      state = advance(state, 'capturing_history');
      return finishCapture({
        sessionId,
        batchIndex: 0,
        lastCursor: {},
        bottomEvidence,
        baselineUserCount: Number(identity.baselineUserCount || input.baselineUserCount || 0),
        structuredSchemaFingerprint: null,
        structuredObserved: false,
        domOccurrenceCount: 0,
        structuredOccurrenceCount: 0
      }, state);
    }

    async function resume(sessionId) {
      const rawEvidence = await journalClient.loadEvidence(sessionId);
      const session = rawEvidence.session;
      if (!session || session.status !== 'capturing') throw new Error('session_not_resumable');
      const checks = await adapter.verifyResume({ session, evidence: rawEvidence });
      if (!checks?.conversationMatches) throw new Error('conversation_changed');
      if (!checks?.schemaMatches) throw new Error('schema_changed');
      const checkpoint = buildResumeCheckpoint(rawEvidence);
      await journalClient.setCapturePhase(sessionId, {
        capturePhase: 'locating_checkpoint'
      });
      let state = stateMachine.initialState(clock());
      for (const stage of [
        'identifying_conversation', 'opening_journal', 'confirming_bottom',
        'calibrating_structured_data', 'capturing_history'
      ]) state = advance(state, stage);
      const cursor = session.lastCommittedCursor || {};
      const seek = await adapter.seekCheckpoint({
        session, checkpoint, state,
        batchIndex: Number(cursor.batchIndex ?? -1) + 1
      });
      if (seek?.found && seek.topConfirmationRequired) {
        await journalClient.markTopPending(sessionId, {
          kind: 'dom_top_requires_confirmation',
          batchIndex: Number(cursor.batchIndex ?? 0)
        });
        throw new Error('top_confirmation_required');
      }
      if (!seek?.found || !seek.nextStable) {
        throw new Error(seek?.reasonCode || 'checkpoint_not_found');
      }
      await journalClient.setCapturePhase(sessionId, {
        capturePhase: 'capturing_gap'
      });
      return finishCapture({
        sessionId,
        batchIndex: Number(cursor.batchIndex ?? -1) + 1,
        lastCursor: cursor,
        bottomEvidence: session.bottomEvidence?.proven
          ? session.bottomEvidence
          : { proven: true, kind: 'resumed_committed_bottom' },
        baselineUserCount: Number(session.baselineUserCount || 0),
        structuredSchemaFingerprint: session.structuredSchemaFingerprint ||
          cursor.structuredSchemaFingerprint || null,
        structuredObserved: Boolean(cursor.structuredSchemaFingerprint),
        initialStable: seek.nextStable,
        domOccurrenceCount: rawEvidence.occurrences?.filter(
          item => item.sourceKind === 'dom'
        ).length || 0,
        structuredOccurrenceCount: rawEvidence.occurrences?.filter(
          item => item.sourceKind === 'structured'
        ).length || 0
      }, state);
    }

    async function reopenFalseTop(sessionId) {
      return journalClient.reopenSession(String(sessionId || ''), {
        reasonCode: 'false_dom_top_after_page_freeze'
      });
    }

    async function confirmVisibleFirstMessage(sessionId) {
      const rawEvidence = await journalClient.loadEvidence(sessionId);
      const session = rawEvidence.session;
      if (!session || session.status !== 'capturing') throw new Error('session_not_confirmable');
      if (session.topConfirmationPending?.kind !== 'dom_top_requires_confirmation') {
        throw new Error('top_confirmation_not_pending');
      }
      const check = await adapter.confirmVisibleFirstMessage({ session });
      if (!check?.conversationMatches) throw new Error('conversation_changed');
      if (!check?.atDomTop) throw new Error('visible_first_message_not_at_top');
      await journalClient.freezeSession(sessionId, {
        topEvidence: {
          proven: true,
          kind: 'user_confirmed_visible_first_message',
          confirmedAt: Number(clock())
        },
        topConfirmationPending: {}
      });
      return reprocess(sessionId);
    }

    async function download(sessionId, metadata = {}) {
      const result = await reprocess(sessionId);
      if (!result.validation.ok) {
        throw new Error(result.validation.blockingReasonCodes[0] || 'formal_export_not_verified');
      }
      const markdown = validator.serializeMarkdown({
        messages: result.messages,
        validation: result.validation,
        title: metadata.title || result.evidence.session?.sourceTitle,
        sourceUrl: metadata.sourceUrl || result.evidence.session?.sourceUrl,
        exportedAt: metadata.exportedAt
      });
      return downloader(markdown, metadata);
    }

    async function downloadCurrentJournal(sessionId, metadata = {}) {
      const rawEvidence = await journalClient.loadEvidence(String(sessionId || ''));
      if (!rawEvidence?.session) throw new Error('journal_not_found');
      const evidence = hydrateEvidence(rawEvidence);
      const organized = readableJournalCore.organizeEvidence(evidence);
      const markdown = readableJournalCore.serializeInspectionMarkdown({
        evidence,
        messages: organized.messages,
        report: organized.report,
        exportedAt: metadata.exportedAt || new Date(clock()).toISOString()
      });
      return downloader(markdown, {
        ...metadata,
        title: `${evidence.session.sourceTitle || '豆包对话'}-当前日志检查稿`
      });
    }

    function segmentedInitialState() {
      let state = stateMachine.initialState(clock());
      for (const stage of [
        'identifying_conversation', 'opening_journal', 'confirming_bottom',
        'calibrating_structured_data', 'capturing_segment'
      ]) state = advance(state, stage);
      return state;
    }

    function stableSegmentMessages(stable) {
      return Array.from(stable?.occurrences || []).map(item => ({
        role: normalizeRole(item.role),
        contentMarkdown: String(item.contentMarkdown || ''),
        contentSha256: String(item.contentSha256 || item.contentHash || ''),
        sourceMessageIds: Object.freeze(Array.from(new Set([
          item.sourceMessageId ?? item.sourceId ?? null
        ].filter(Boolean).map(String))))
      }));
    }

    async function reconcileSegment(sessionId) {
      const rawEvidence = await journalClient.loadEvidence(sessionId);
      const evidence = hydrateEvidence(rawEvidence);
      const first = await reconciler.reconcileFrozenEvidence(evidence);
      const second = await reconciler.reconcileFrozenEvidence(evidence);
      if (
        first.status !== 'ok' ||
        second.status !== 'ok' ||
        first.sequenceHash !== second.sequenceHash
      ) throw new Error('segment_reconciliation_unproven');
      const built = turnCore.buildCompleteTurns(first.logicalMessages || []);
      return { evidence, first, second, turns: built.turns };
    }

    async function closeCurrentSegment(context, state, input = {}) {
      const topReached = input.topReached === true;
      const topEvidence = input.topEvidence || {
        proven: false,
        kind: 'verified_segment_boundary'
      };
      await journalClient.freezeSession(context.sessionId, {
        bottomEvidence: context.bottomEvidence,
        topEvidence,
        structuredSchemaFingerprint: context.structuredSchemaFingerprint || null,
        captureDirection: 'newest_to_oldest',
        structuredObserved: context.structuredObserved
      });
      const reconciled = await reconcileSegment(context.sessionId);
      const oldestBoundary = boundaryCore.createBoundary(reconciled.turns, 'oldest');
      const newestBoundary = boundaryCore.createBoundary(reconciled.turns, 'newest');
      const taskStatus = topReached ? 'complete' : 'waiting_manual_handoff';
      const closed = await journalClient.closeSegment(context.sessionId, {
        segmentStopReason: input.reasonCode,
        completeTurnCount: reconciled.turns.length,
        oldestBoundary,
        newestBoundary,
        taskStatus,
        handoffStatus: topReached ? 'none' : 'waiting'
      });
      let finalState = advance(state, 'segment_complete');
      finalState = advance(finalState, topReached ? 'task_complete' : 'waiting_manual_handoff');
      return Object.freeze({
        taskId: context.taskId,
        sessionId: context.sessionId,
        stage: finalState.stage,
        segmentStopReason: String(input.reasonCode || ''),
        completeTurnCount: reconciled.turns.length,
        task: closed.task,
        segment: closed.session
      });
    }

    async function captureSegment(context, initialState) {
      let state = initialState;
      const tracker = capturePolicy.createTracker({ maxTurns: context.maxTurns || 600 });
      for (; context.batchIndex < MAX_CAPTURE_BATCHES; context.batchIndex += 1) {
        const stable = context.initialStable || await adapter.captureStableBatch({
          sessionId: context.sessionId,
          batchIndex: context.batchIndex,
          state,
          cursor: context.lastCursor
        });
        context.initialStable = null;
        if (stable.coordinateRebaseDetected === true && context.batchIndex > 0) {
          return closeCurrentSegment(context, state, {
            reasonCode: 'coordinate_rebase_handoff'
          });
        }
        const appended = await appendDomBatch(context, stable);
        context.lastCursor = { ...(stable.cursor || {}), batchIndex: context.batchIndex };
        state = stateMachine.transition(state, {
          type: 'commit_cursor', cursor: context.lastCursor
        });
        const structured = await appendStructured(
          context,
          appended,
          adapter.takeStructuredCandidates?.() || []
        );
        context.structuredOccurrenceCount += Number(structured?.appendedOccurrenceCount || 0);
        tracker.observeStableBatch({
          messages: stableSegmentMessages({ occurrences: appended }),
          assistantBoundaryComplete: stable.assistantBoundaryComplete === true
        });
        if (stable.atTop) {
          const topEvidence = await adapter.confirmTop({ stable, state });
          if (!topEvidence?.proven) {
            if (topEvidence?.confirmationRequired) {
              await journalClient.markTopPending(context.sessionId, {
                kind: 'dom_top_requires_confirmation',
                batchIndex: context.batchIndex
              });
              return Object.freeze({
                taskId: context.taskId,
                sessionId: context.sessionId,
                stage: 'awaiting_top_confirmation',
                segmentStopReason: 'top_confirmation_required'
              });
            }
            throw new Error('top_unproven');
          }
          return closeCurrentSegment(context, state, {
            reasonCode: 'conversation_top', topReached: true, topEvidence
          });
        }
        const limitDecision = tracker.decision();
        if (limitDecision.shouldStop) {
          return closeCurrentSegment(context, state, {
            reasonCode: limitDecision.reasonCode
          });
        }
        const plan = adapter.planOlderMove();
        const moveDecision = tracker.decision({ nextMove: plan });
        if (moveDecision.shouldStop) {
          return closeCurrentSegment(context, state, {
            reasonCode: moveDecision.reasonCode
          });
        }
        await adapter.commitPlannedMove(plan);
      }
      throw new Error('capture_batch_limit');
    }

    async function startSegmented(input = {}) {
      if (!turnCore || !boundaryCore || !capturePolicy) {
        throw new Error('segmented_export_modules_unavailable');
      }
      const identity = await adapter.identifyConversation(input);
      if (!identity?.conversationKey) throw new Error('conversation_not_identified');
      const bottomEvidence = await adapter.confirmBottom({ identity });
      if (!bottomEvidence?.proven) throw new Error('bottom_unproven');
      const taskId = String(input.taskId || nextId('task', clock, ++idSequence));
      const sessionId = String(input.sessionId || nextId('segment', clock, ++idSequence));
      await journalClient.createTask({
        taskId,
        conversationKey: identity.conversationKey,
        sourceUrl: identity.sourceUrl || '',
        sourceTitle: identity.sourceTitle || '',
        exporterVersion: '2.1.0'
      });
      await journalClient.createSession({
        sessionId,
        taskId,
        segmentIndex: 0,
        segmentStatus: 'capturing',
        conversationKey: identity.conversationKey,
        sourceUrl: identity.sourceUrl || '',
        sourceTitle: identity.sourceTitle || '',
        exporterVersion: '2.1.0',
        captureDirection: 'newest_to_oldest',
        bottomEvidence
      });
      return captureSegment({
        taskId, sessionId, batchIndex: 0, lastCursor: {}, bottomEvidence,
        maxTurns: input.maxTurns || 600,
        structuredSchemaFingerprint: null, structuredObserved: false,
        structuredOccurrenceCount: 0
      }, segmentedInitialState());
    }

    async function inspectSegmentHandoff(taskId) {
      const task = await journalClient.loadTask(String(taskId || ''));
      const segmentIds = Array.from(task.segmentIds || []);
      if (!segmentIds.length) throw new Error('task_has_no_segments');
      const latest = await journalClient.loadEvidence(segmentIds[segmentIds.length - 1]);
      const expectedBoundary = latest.session?.oldestBoundary || {};
      const stable = await adapter.captureStableBatch({
        batchIndex: 0,
        state: stateMachine.initialState(clock()),
        seekMode: true
      });
      const visibleTurns = turnCore.buildCompleteTurns(
        stableSegmentMessages(stable)
      ).turns;
      const proof = boundaryCore.matchVisibleBoundary(expectedBoundary, visibleTurns);
      return { task, stable, proof };
    }

    async function probeSegmentHandoff(taskId) {
      const inspection = await inspectSegmentHandoff(taskId);
      return Object.freeze({
        status: inspection.proof.status,
        reasonCode: inspection.proof.reasonCode,
        matchedTurnCount: Number(inspection.proof.overlapTurnCount || 0)
      });
    }

    async function continueSegmentedExport(taskId, input = {}) {
      const inspection = await inspectSegmentHandoff(taskId);
      if (inspection.proof.status !== 'verified') {
        return Object.freeze({
          stage: 'waiting_manual_handoff',
          status: inspection.proof.status,
          reasonCode: inspection.proof.reasonCode,
          matchedTurnCount: Number(inspection.proof.overlapTurnCount || 0)
        });
      }
      const identity = await adapter.identifyConversation(input);
      if (identity?.conversationKey !== inspection.task.conversationKey) {
        throw new Error('conversation_changed');
      }
      const segmentIndex = Array.from(inspection.task.segmentIds || []).length;
      const sessionId = String(
        input.sessionId || nextId('segment', clock, ++idSequence)
      );
      const bottomEvidence = {
        proven: true,
        kind: 'verified_segment_overlap',
        overlapTurnCount: inspection.proof.overlapTurnCount
      };
      await journalClient.createSession({
        sessionId,
        taskId: inspection.task.taskId,
        segmentIndex,
        segmentStatus: 'capturing',
        conversationKey: inspection.task.conversationKey,
        sourceUrl: identity.sourceUrl || '',
        sourceTitle: identity.sourceTitle || '',
        exporterVersion: '2.1.0',
        captureDirection: 'newest_to_oldest',
        bottomEvidence
      });
      return captureSegment({
        taskId: inspection.task.taskId,
        sessionId,
        batchIndex: 0,
        lastCursor: {},
        bottomEvidence,
        maxTurns: input.maxTurns || 600,
        structuredSchemaFingerprint: null,
        structuredObserved: false,
        structuredOccurrenceCount: 0,
        initialStable: inspection.stable
      }, segmentedInitialState());
    }

    async function downloadSegment(sessionId, metadata = {}) {
      const reconciled = await reconcileSegment(String(sessionId || ''));
      const session = reconciled.evidence.session || {};
      const markdown = validator.serializeSegmentMarkdown({
        taskId: session.taskId,
        segmentIndex: session.segmentIndex,
        completeTurnCount: session.completeTurnCount || reconciled.turns.length,
        stopReason: session.segmentStopReason,
        sequenceHash: reconciled.first.sequenceHash,
        messages: reconciled.first.logicalMessages,
        title: metadata.title || session.sourceTitle,
        sourceUrl: metadata.sourceUrl || session.sourceUrl,
        exportedAt: metadata.exportedAt
      });
      return downloader(markdown, {
        ...metadata,
        title: metadata.title || `${session.sourceTitle || '豆包对话'}-分段${
          Number(session.segmentIndex || 0) + 1
        }`
      });
    }

    async function confirmSegmentedTop(taskId, sessionId) {
      const task = await journalClient.loadTask(String(taskId || ''));
      const evidence = await journalClient.loadEvidence(String(sessionId || ''));
      const session = evidence.session || {};
      if (session.taskId !== task.taskId || task.activeSegmentId !== session.sessionId) {
        throw new Error('segment_not_active');
      }
      if (session.topConfirmationPending?.kind !== 'dom_top_requires_confirmation') {
        throw new Error('top_confirmation_not_pending');
      }
      const check = await adapter.confirmVisibleFirstMessage({ session });
      if (!check?.conversationMatches) throw new Error('conversation_changed');
      if (!check?.atDomTop) throw new Error('visible_first_message_not_at_top');
      const topEvidence = {
        proven: true,
        kind: 'user_confirmed_visible_first_message',
        confirmedAt: Number(clock())
      };
      await journalClient.freezeSession(session.sessionId, {
        topEvidence,
        topConfirmationPending: {}
      });
      const reconciled = await reconcileSegment(session.sessionId);
      const closed = await journalClient.closeSegment(session.sessionId, {
        segmentStopReason: 'conversation_top',
        completeTurnCount: reconciled.turns.length,
        oldestBoundary: boundaryCore.createBoundary(reconciled.turns, 'oldest'),
        newestBoundary: boundaryCore.createBoundary(reconciled.turns, 'newest'),
        taskStatus: 'complete',
        handoffStatus: 'none'
      });
      return Object.freeze({
        taskId: task.taskId,
        sessionId: session.sessionId,
        stage: 'task_complete',
        segmentStopReason: 'conversation_top',
        task: closed.task,
        segment: closed.session
      });
    }

    async function downloadSegmentedTask(taskId, metadata = {}) {
      const task = await journalClient.loadTask(String(taskId || ''));
      const capturedOrder = [];
      for (const sessionId of Array.from(task.segmentIds || [])) {
        const reconciled = await reconcileSegment(sessionId);
        capturedOrder.push({
          segmentId: sessionId,
          session: reconciled.evidence.session,
          turns: reconciled.turns
        });
      }
      const chronological = capturedOrder.reverse();
      const firstMerge = boundaryCore.mergeSegments(chronological);
      const secondMerge = boundaryCore.mergeSegments(chronological);
      const validation = validator.validateSegmentTask({
        task,
        segments: chronological,
        firstMerge,
        secondMerge
      });
      if (!validation.ok) {
        throw new Error(validation.blockingReasonCodes[0] || 'task_export_not_verified');
      }
      const markdown = validator.serializeTaskMarkdown({
        taskId: task.taskId,
        turns: firstMerge.turns,
        validation,
        title: metadata.title || task.sourceTitle,
        sourceUrl: metadata.sourceUrl || task.sourceUrl,
        exportedAt: metadata.exportedAt
      });
      return downloader(markdown, {
        ...metadata,
        title: metadata.title || `${task.sourceTitle || '豆包对话'}-全量已验证`
      });
    }

    return Object.freeze({
      start, resume, reopenFalseTop, confirmVisibleFirstMessage, reprocess, download,
      downloadCurrentJournal,
      startSegmented,
      continueSegmentedExport,
      probeSegmentHandoff,
      confirmSegmentedTop,
      downloadSegment,
      downloadSegmentedTask
    });
  }

  function wait(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
  }

  function createBrowserAdapter(windowApi, doubaoAdapter, stateMachine) {
    const structuredQueue = [];
    const seekModel = defaults.defaultCheckpointSeekModel;
    let pinnedScrollContainer = null;
    windowApi.addEventListener('message', event => {
      if (
        event.source === windowApi &&
        event.origin === windowApi.location.origin &&
        event.data?.type === STRUCTURED_EVENT_TYPE &&
        event.data?.protocol === 2
      ) structuredQueue.push(event.data);
    });

    function conversationKey() {
      const url = new URL(windowApi.location.href);
      return url.pathname.split('/').filter(Boolean).pop() || url.pathname;
    }

    function requirePinnedContainer() {
      if (!pinnedScrollContainer || pinnedScrollContainer.isConnected === false) {
        throw new Error('scroll_container_changed');
      }
      return pinnedScrollContainer;
    }

    function scrollGeometry(container) {
      return {
        scrollTop: Number(container.scrollTop),
        scrollHeight: Number(container.scrollHeight),
        clientHeight: Number(container.clientHeight)
      };
    }

    function sample(batchIndex) {
      const result = doubaoAdapter.collectVisibleOccurrences(batchIndex);
      const container = requirePinnedContainer();
      if (result.scrollContainer !== container) {
        throw new Error('scroll_container_changed');
      }
      const sampled = {
        ...result,
        scroll: {
          scrollTop: Number(container.scrollTop),
          scrollHeight: Number(container.scrollHeight),
          clientHeight: Number(container.clientHeight)
        },
        cursor: {
          scrollTop: Number(container.scrollTop),
          scrollHeight: Number(container.scrollHeight)
        },
        atTop: Number(container.scrollTop) <= 1
      };
      return {
        ...sampled,
        assistantBoundaryComplete: isAssistantBoundaryComplete(sampled)
      };
    }

    async function captureStableBatch({ batchIndex, state, seekMode = false }) {
      let currentState = state;
      let previousSignature = '';
      let stableSampleCount = 0;
      while (true) {
        const current = sample(batchIndex);
        const signature = JSON.stringify({
          scrollTop: Math.round(current.scroll.scrollTop),
          scrollHeight: current.scroll.scrollHeight,
          messages: current.occurrences.map(item => [
            item.role, item.sourceId || '', item.contentHash || item.contentMarkdown
          ])
        });
        stableSampleCount = signature === previousSignature ? stableSampleCount + 1 : 1;
        previousSignature = signature;
        if (seekMode && stableSampleCount >= 3) {
          return { ...current, stableSampleCount };
        }
        const waitingAtTop = current.atTop;
        const decision = stateMachine.nextWaitDecision(currentState, {
          messageCount: current.occurrences.length,
          scrollHeight: current.scroll.scrollHeight,
          oldestFingerprint: current.occurrences[0]?.contentHash ||
            current.occurrences[0]?.contentMarkdown || '',
          historyLoading: waitingAtTop
        }, Date.now());
        currentState = decision.state;
        if (!waitingAtTop && stableSampleCount >= 3) {
          return { ...current, stableSampleCount };
        }
        if (waitingAtTop && decision.action === 'timeout') {
          return {
            ...current,
            stableSampleCount,
            topSettled: false,
            topConfirmationRequired: true
          };
        }
        if (!waitingAtTop && decision.action === 'timeout') {
          throw new Error(decision.reasonCode);
        }
        await wait(250);
      }
    }

    function planMoveInDirection(direction) {
      const container = requirePinnedContainer();
      const beforeMove = scrollGeometry(container);
      const step = Math.max(120, Math.floor(container.clientHeight * 0.5));
      const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
      const requestedTop = direction === 'newer'
        ? Math.min(maxTop, container.scrollTop + step)
        : Math.max(0, container.scrollTop - step);
      return Object.freeze({
        direction,
        beforeTop: beforeMove.scrollTop,
        beforeMove: Object.freeze(beforeMove),
        requestedTop,
        containerToken: container
      });
    }

    async function commitPlannedMove(plan) {
      const container = requirePinnedContainer();
      if (container !== plan?.containerToken) throw new Error('scroll_container_changed');
      container.scrollTop = Number(plan.requestedTop);
      const afterWrite = scrollGeometry(requirePinnedContainer());
      await wait(50);
      return {
        containerStable: true,
        beforeMove: plan.beforeMove,
        requestedTop: plan.requestedTop,
        afterWrite
      };
    }

    async function moveInDirection(direction) {
      return commitPlannedMove(planMoveInDirection(direction));
    }

    return Object.freeze({
      async identifyConversation(input = {}) {
        return {
          conversationKey: conversationKey(),
          sourceUrl: windowApi.location.href,
          sourceTitle: windowApi.document.title,
          baselineUserCount: Number(input.baselineUserCount || 0)
        };
      },
      async confirmBottom() {
        const container = doubaoAdapter.findScrollContainer();
        if (!container) throw new Error('scroll_container_missing');
        pinnedScrollContainer = container;
        container.scrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
        const stable = await captureStableBatch({
          batchIndex: 0, state: stateMachine.initialState(Date.now())
        });
        const proven = stable.scroll.scrollHeight - stable.scroll.clientHeight -
          stable.scroll.scrollTop <= 3;
        return { proven, kind: 'stable_bottom', stableSampleCount: stable.stableSampleCount };
      },
      captureStableBatch,
      planOlderMove() {
        return planMoveInDirection('older');
      },
      commitPlannedMove,
      takeStructuredCandidates() { return structuredQueue.splice(0); },
      async moveOlder() {
        return moveInDirection('older');
      },
      async moveNewer() {
        return moveInDirection('newer');
      },
      async probeCoordinateRecovery({ candidateTop, resetTop, batchIndex, state }) {
        const container = requirePinnedContainer();
        const target = Number(candidateTop);
        const restoreTarget = Number(resetTop);
        if (!Number.isFinite(target) || !Number.isFinite(restoreTarget)) {
          throw new Error('invalid_recovery_geometry');
        }
        container.scrollTop = target;
        const afterWrite = scrollGeometry(requirePinnedContainer());
        try {
          const candidate = await captureStableBatch({ batchIndex, state });
          return {
            candidate,
            afterWrite,
            containerStable: requirePinnedContainer() === container
          };
        } catch (error) {
          if (container.isConnected !== false) {
            container.scrollTop = restoreTarget;
            await wait(50);
          }
          throw error;
        }
      },
      async restoreCoordinateRecovery({ resetTop }) {
        const container = requirePinnedContainer();
        const restoreTarget = Number(resetTop);
        if (!Number.isFinite(restoreTarget)) {
          throw new Error('invalid_recovery_geometry');
        }
        container.scrollTop = restoreTarget;
        await wait(50);
        if (requirePinnedContainer() !== container) {
          throw new Error('scroll_container_changed');
        }
        return { restoredTop: Number(container.scrollTop) };
      },
      async confirmTop() {
        const container = requirePinnedContainer();
        return {
          proven: false,
          confirmationRequired: container.scrollTop <= 1,
          kind: container.scrollTop <= 1
            ? 'dom_top_requires_confirmation'
            : 'dom_top_not_reached',
          scrollHeight: Number(container.scrollHeight)
        };
      },
      async confirmVisibleFirstMessage({ session }) {
        const container = pinnedScrollContainer?.isConnected === false
          ? null
          : (pinnedScrollContainer || doubaoAdapter.findScrollContainer());
        if (!container) throw new Error('scroll_container_changed');
        pinnedScrollContainer = container;
        return {
          conversationMatches: conversationKey() === session.conversationKey,
          atDomTop: Number(container.scrollTop) <= 1
        };
      },
      async verifyResume({ session }) {
        const container = doubaoAdapter.findScrollContainer();
        if (!container) throw new Error('scroll_container_changed');
        pinnedScrollContainer = container;
        return {
          conversationMatches: conversationKey() === session.conversationKey,
          schemaMatches: true
        };
      },
      async seekCheckpoint({ checkpoint, state, batchIndex }) {
        if (!seekModel) throw new Error('checkpoint_seek_model_unavailable');

        async function finishMatch(stable, match, searchDirection) {
          if (stable.atTop) {
            return {
              found: true,
              topConfirmationRequired: true,
              matchedAnchorCount: match.matchedAnchorCount,
              searchDirection
            };
          }
          let previous = stable;
          const checkpointFingerprint = captureWindowFingerprint(stable);
          for (let advance = 0; advance < 20; advance += 1) {
            await moveInDirection('older');
            const nextStable = await captureStableBatch({
              batchIndex, state, seekMode: true
            });
            if (captureWindowFingerprint(nextStable) !== checkpointFingerprint) {
              return {
                found: true,
                nextStable,
                matchedAnchorCount: match.matchedAnchorCount,
                searchDirection
              };
            }
            if (!seekModel.provesDirectionalProgress(
              previous.scroll, nextStable.scroll, 'older'
            )) {
              return { found: false, reasonCode: 'checkpoint_no_older_progress' };
            }
            previous = nextStable;
          }
          return { found: false, reasonCode: 'checkpoint_no_older_progress' };
        }

        async function scan(direction, searchDirection) {
          const seen = new Map();
          for (let step = 0; step < MAX_CAPTURE_BATCHES; step += 1) {
            const stable = await captureStableBatch({
              batchIndex, state, seekMode: true
            });
            const fingerprint = captureWindowFingerprint(stable);
            const match = matchResumeCheckpoint(checkpoint, stable);
            if (match.matched) return finishMatch(stable, match, searchDirection);

            const previousGeometry = fingerprint ? seen.get(fingerprint) : null;
            if (
              previousGeometry &&
              !seekModel.provesDirectionalProgress(
                previousGeometry, stable.scroll, direction
              )
            ) {
              return { found: false, reasonCode: 'checkpoint_seek_cycle' };
            }
            if (fingerprint) seen.set(fingerprint, { ...(stable.scroll || {}) });

            const exhausted = direction === 'newer'
              ? seekModel.isAtBottom(stable.scroll)
              : stable.atTop;
            if (exhausted) return { found: false, exhausted: true };
            await moveInDirection(direction);
          }
          return { found: false, reasonCode: 'checkpoint_seek_limit' };
        }

        const newer = await scan('newer', 'newer');
        if (newer.found || !newer.exhausted) return newer;
        const older = await scan('older', 'older_fallback');
        if (older.found || older.reasonCode) return older;
        return { found: false, reasonCode: 'checkpoint_not_found' };
      }
    });
  }

  function defaultDownloader(windowApi) {
    return (markdown, metadata = {}) => {
      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = windowApi.document.createElement('a');
      link.href = url;
      link.download = `${String(metadata.title || windowApi.document.title || '豆包对话')
        .replace(/[\\/:*?"<>|]+/g, '-')}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { downloaded: true };
    };
  }

  function createBrowserActionController(options = {}) {
    const coordinator = options.coordinator;
    const probeRunner = options.probeRunner;
    const recoveryProbeRunner = options.recoveryProbeRunner;
    const onStatus = options.onStatus || (() => {});
    const createSessionId = options.createSessionId || (() => (
      globalThis.crypto?.randomUUID?.() || `session-${Date.now()}`
    ));
    let activeTask = null;
    let activeKind = null;

    function safeReasonCode(error) {
      const code = String(error?.message || error || 'v2_export_failed');
      return /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : 'v2_export_failed';
    }

    function busyCode() {
      if (!activeTask) return null;
      return activeKind === 'probe' ? 'probe_in_progress' : 'export_in_progress';
    }

    function begin(kind, payload = {}) {
      const blocked = busyCode();
      if (blocked) return { started: false, alreadyRunning: true, code: blocked };
      const sessionId = kind === 'resume'
        ? String(payload.sessionId || '')
        : String(payload.sessionId || createSessionId());
      if (!sessionId) throw new Error('missing_session_id');
      const input = { ...payload, sessionId };
      onStatus({ stage: kind === 'resume' ? 'resuming' : 'starting' });
      activeKind = 'export';
      activeTask = (async () => {
        try {
          const result = kind === 'resume'
            ? await coordinator.resume(sessionId)
            : await coordinator.start(input);
          if (result.stage === 'verified') {
            await coordinator.download(sessionId, input);
          }
          onStatus({
            stage: result.stage,
            reasonCode: result.validation?.blockingReasonCodes?.[0] || null,
            coverage: result.validation?.coverage || null
          });
          return result;
        } catch (error) {
          const errorCode = safeReasonCode(error);
          onStatus({
            stage: 'failed',
            reasonCode: errorCode,
            diagnostic: error?.diagnostic || null
          });
          return { stage: 'failed', errorCode };
        } finally {
          activeTask = null;
          activeKind = null;
        }
      })();
      return { started: true, sessionId };
    }

    function beginSegmented(kind, payload = {}) {
      const blocked = busyCode();
      if (blocked) return { started: false, alreadyRunning: true, code: blocked };
      const taskId = String(payload.taskId || createSessionId());
      const sessionId = String(payload.sessionId || createSessionId());
      if (!taskId) throw new Error('missing_task_id');
      const input = { ...payload, taskId, sessionId };
      onStatus({ stage: kind === 'continue' ? 'continuing_segment' : 'starting_segment' });
      activeKind = 'export';
      activeTask = (async () => {
        try {
          const result = kind === 'continue'
            ? await coordinator.continueSegmentedExport(taskId, input)
            : await coordinator.startSegmented(input);
          onStatus({
            stage: result.stage,
            reasonCode: result.segmentStopReason || result.reasonCode || null
          });
          return result;
        } catch (error) {
          const errorCode = safeReasonCode(error);
          onStatus({ stage: 'failed', reasonCode: errorCode });
          return { stage: 'failed', errorCode };
        } finally {
          activeTask = null;
          activeKind = null;
        }
      })();
      return { started: true, taskId, sessionId };
    }

    async function probeSegmentHandoff(taskId) {
      const blocked = busyCode();
      if (blocked) throw new Error(blocked);
      activeKind = 'probe';
      activeTask = coordinator.probeSegmentHandoff(String(taskId || ''));
      try {
        return await activeTask;
      } finally {
        activeTask = null;
        activeKind = null;
      }
    }

    async function diagnoseVirtualList() {
      const blocked = busyCode();
      if (blocked) throw new Error(blocked);
      if (!probeRunner?.run) throw new Error('probe_unavailable');
      activeKind = 'probe';
      activeTask = Promise.resolve().then(() => probeRunner.run());
      try {
        return await activeTask;
      } finally {
        activeTask = null;
        activeKind = null;
      }
    }

    async function diagnoseCoordinateRecovery() {
      const blocked = busyCode();
      if (blocked) throw new Error(blocked);
      if (!recoveryProbeRunner?.run) throw new Error('recovery_probe_unavailable');
      activeKind = 'probe';
      activeTask = Promise.resolve().then(() => recoveryProbeRunner.run());
      try {
        return await activeTask;
      } finally {
        activeTask = null;
        activeKind = null;
      }
    }

    async function handle(action, payload = {}) {
      if (action === 'exportChatV2') return begin('start', payload);
      if (action === 'resumeExportV2') return begin('resume', payload);
      if (action === 'startSegmentedExportV2') return beginSegmented('start', payload);
      if (action === 'continueSegmentedExportV2') return beginSegmented('continue', payload);
      if (action === 'probeSegmentHandoffV2') {
        return probeSegmentHandoff(String(payload.taskId || ''));
      }
      if (action === 'confirmSegmentedTopV2') {
        return coordinator.confirmSegmentedTop(
          String(payload.taskId || ''), String(payload.sessionId || '')
        );
      }
      if (action === 'downloadSegmentV2') {
        return coordinator.downloadSegment(String(payload.sessionId || ''), payload);
      }
      if (action === 'downloadSegmentedTaskV2') {
        return coordinator.downloadSegmentedTask(String(payload.taskId || ''), payload);
      }
      if (action === 'reopenFalseTopV2') {
        return coordinator.reopenFalseTop(String(payload.sessionId || ''));
      }
      if (action === 'confirmVisibleFirstMessageV2') {
        return coordinator.confirmVisibleFirstMessage(String(payload.sessionId || ''));
      }
      if (action === 'diagnoseVirtualList') return diagnoseVirtualList();
      if (action === 'diagnoseCoordinateRecovery') return diagnoseCoordinateRecovery();
      if (action === 'reconcileJournalV2') {
        const result = await coordinator.reprocess(String(payload.sessionId || ''));
        return {
          validation: result.validation,
          run: {
            status: result.run?.status || null,
            blockingReasonCodes: Array.from(result.run?.blockingReasonCodes || []),
            sequenceHash: result.run?.sequenceHash || null,
            audit: result.run?.audit || null
          }
        };
      }
      if (action === 'downloadJournalV2') {
        return coordinator.download(String(payload.sessionId || ''), payload);
      }
      if (action === 'downloadCurrentJournalV2') {
        return coordinator.downloadCurrentJournal(String(payload.sessionId || ''), payload);
      }
      throw new Error('v2_action_unknown');
    }

    return Object.freeze({
      handle,
      whenIdle: async () => activeTask ? activeTask : null,
      isRunning: () => Boolean(activeTask)
    });
  }

  function formatCaptureReason(reasonCode) {
    const code = String(reasonCode || '');
    const messages = {
      scroll_container_changed: '豆包在采集中替换了滚动容器，进度已保存',
      capture_cycle_detected: '检测到页面重新进入已采集内容，已停止重复写入并保存进度'
    };
    return messages[code] || code;
  }

  function formatCaptureDiagnostic(diagnostic = {}) {
    const allowed = new Set([
      'history_prepend_anchor', 'coordinate_rebase', 'history_page_repeated',
      'plugin_write_anomaly', 'insufficient_trace', 'normal_progress'
    ]);
    const classification = allowed.has(String(diagnostic.classification || ''))
      ? String(diagnostic.classification)
      : 'insufficient_trace';
    const number = value => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? Math.round(parsed) : 0;
    };
    const parts = [
      classification,
      `第 ${number(diagnostic.batchIndex)} 批`,
      `位置 ${number(diagnostic.beforeTop)}→请求${number(diagnostic.requestedTop)}` +
        `→写后${number(diagnostic.afterWriteTop)}→稳定${number(diagnostic.stableTop)}`,
      `高度 ${number(diagnostic.beforeHeight)}→${number(diagnostic.stableHeight)}`,
      diagnostic.containerStable ? '容器相同' : '容器不稳定'
    ];
    const witness = diagnostic.recoveryWitness;
    const witnessStatus = witness?.status === 'verified'
      ? 'verified'
      : witness?.status === 'rejected' ? 'rejected' : null;
    if (witnessStatus) {
      const reasonCode = /^[a-z][a-z0-9_]{0,63}$/.test(String(witness.reasonCode || ''))
        ? String(witness.reasonCode)
        : '';
      parts.push(
        `恢复 ${witnessStatus}${reasonCode ? `/${reasonCode}` : ''}`,
        `候选${number(witness.candidateTop)}→实际${number(witness.observedTop)}`,
        `误差${number(witness.positionErrorPx)}px`,
        `匿名锚点${Math.max(0, number(witness.sharedAnchorCount))}`
      );
      if (
        Number.isFinite(Number(witness.probeWriteHeight)) &&
        Number.isFinite(Number(witness.probeStableHeight))
      ) {
        parts.push(
          `探针写后${number(witness.probeWriteTop)}`,
          `探针高度${number(witness.probeWriteHeight)}→${number(witness.probeStableHeight)}`,
          `二次增长${number(witness.probeHeightGrowth)}px`
        );
      }
    }
    return parts.join(' · ');
  }

  function createPageProgress(windowApi) {
    const panel = windowApi.document.createElement('div');
    panel.id = 'cola-export-v2-progress';
    panel.style.cssText = [
      'position:fixed', 'top:20px', 'right:20px', 'z-index:2147483647',
      'max-width:360px', 'padding:12px 14px', 'border-radius:10px',
      'background:#18182c', 'color:#f2f2f2', 'font:13px/1.5 sans-serif',
      'box-shadow:0 8px 30px rgba(0,0,0,.35)'
    ].join(';');
    panel.hidden = true;
    windowApi.document.documentElement.appendChild(panel);
    return summary => {
      const stage = String(summary?.stage || 'capturing_history');
      const counts = [
        summary?.committedBatchCount == null
          ? ''
          : `${Number(summary.committedBatchCount)} 个已提交批次`,
        summary?.domOccurrenceCount == null
          ? ''
          : `DOM ${Number(summary.domOccurrenceCount)} 条`,
        summary?.structuredOccurrenceCount == null
          ? ''
          : `结构化 ${Number(summary.structuredOccurrenceCount)} 条`
      ].filter(Boolean).join(' · ');
      const reason = summary?.reasonCode
        ? ` · ${formatCaptureReason(summary.reasonCode)}`
        : '';
      const diagnostic = summary?.diagnostic
        ? `\n${formatCaptureDiagnostic(summary.diagnostic)}`
        : '';
      const coverage = summary?.coverage;
      const coverageFailures = [];
      if (coverage && !coverage.everyOccurrenceDisposed) {
        coverageFailures.push(`未处置 ${Number(coverage.undisposedOccurrenceCount || 0)} 条`);
      }
      if (coverage && !coverage.uniquePath) coverageFailures.push('唯一路径未证明');
      if (coverage && !coverage.witnessesVerified) coverageFailures.push('批次见证未证明');
      if (coverage && !coverage.baselineMet) {
        coverageFailures.push(
          `用户数 ${Number(coverage.observedUserCount || 0)}/${Number(coverage.baselineUserCount || 0)}`
        );
      }
      const detail = coverageFailures.length ? `\n${coverageFailures.join(' · ')}` : '';
      panel.textContent = `灵感记录器 2.0：${stage}${counts ? `\n${counts}` : ''}` +
        `${reason}${diagnostic}${detail}`;
      panel.style.whiteSpace = 'pre-line';
      panel.hidden = false;
    };
  }

  function installBrowserEntrypoint(windowApi) {
    if (windowApi[ENTRYPOINT_MARK]) return false;
    Object.defineProperty(windowApi, ENTRYPOINT_MARK, { value: true });
    const journalClient = defaults.defaultJournalClientModule.create(windowApi.chrome);
    const reportProgress = createPageProgress(windowApi);
    const adapter = createBrowserAdapter(
      windowApi, defaults.defaultAdapter, defaults.defaultStateMachine
    );
    const coordinator = createV2Coordinator({
      adapter,
      calibrator: defaults.defaultCalibrator,
      journalClient,
      stateMachine: defaults.defaultStateMachine,
      reconciler: defaults.defaultReconciler,
      validator: defaults.defaultValidator,
      downloader: defaultDownloader(windowApi),
      onProgress: reportProgress
    });
    const probeRunner = defaults.defaultVirtualListProbe.createRunner({
      adapter: defaults.defaultAdapter,
      wait
    });
    const recoveryProbeRunner = defaults.defaultRecoveryProbe.createRunner({
      adapter: defaults.defaultAdapter,
      recoveryModel: defaults.defaultRecoveryModel,
      virtualProbe: defaults.defaultVirtualListProbe,
      wait
    });
    const actionController = createBrowserActionController({
      coordinator,
      probeRunner,
      recoveryProbeRunner,
      onStatus: reportProgress
    });
    windowApi.chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
      if (request?.action === 'colaExportV2Ping') {
        sendResponse({
          ok: true,
          protocol: 2,
          version: windowApi.chrome.runtime.getManifest().version
        });
        return false;
      }
      const supported = new Set([
        'exportChatV2', 'resumeExportV2', 'reopenFalseTopV2',
        'startSegmentedExportV2', 'continueSegmentedExportV2',
        'probeSegmentHandoffV2',
        'confirmSegmentedTopV2',
        'downloadSegmentV2', 'downloadSegmentedTaskV2',
        'confirmVisibleFirstMessageV2',
        'reconcileJournalV2', 'downloadJournalV2', 'downloadCurrentJournalV2',
        'diagnoseVirtualList', 'diagnoseCoordinateRecovery'
      ]);
      if (!supported.has(request?.action)) return false;
      actionController.handle(request.action, request.payload || {}).then(
        result => sendResponse({ ok: true, result }),
        error => sendResponse({ ok: false, code: String(error?.message || 'v2_export_failed') })
      );
      return true;
    });
    return true;
  }

  return Object.freeze({
    STRUCTURED_EVENT_TYPE,
    createV2Coordinator,
    buildResumeCheckpoint,
    matchResumeCheckpoint,
    isAssistantBoundaryComplete,
    hydrateEvidence,
    createBrowserAdapter,
    createBrowserActionController,
    formatCaptureReason,
    formatCaptureDiagnostic,
    installBrowserEntrypoint
  });
});
