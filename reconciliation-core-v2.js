(function attachReconciliationCoreV2(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaReconciliationCoreV2 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createReconciliationCoreV2() {
  'use strict';

  function compareOccurrences(left, right) {
    return Number(left.batchIndex || 0) - Number(right.batchIndex || 0) ||
      Number(left.positionInBatch || 0) - Number(right.positionInBatch || 0) ||
      String(left.occurrenceId).localeCompare(String(right.occurrenceId));
  }

  function isInactive(occurrence) {
    return occurrence.selected === false || occurrence.isSelected === false;
  }

  function classifyIdentityEvidence(left, right) {
    if (!left || !right || isInactive(left) || isInactive(right)) {
      return { kind: 'none', tier: 0, proofCode: 'inactive_branch' };
    }
    if (left.role !== right.role) {
      return { kind: 'none', tier: 0, proofCode: 'role_conflict' };
    }
    if (
      left.conversationMessageId &&
      left.conversationMessageId === right.conversationMessageId &&
      (!left.branchId || !right.branchId || left.branchId === right.branchId) &&
      (!left.revisionId || !right.revisionId || left.revisionId === right.revisionId)
    ) {
      return { kind: 'same_message', tier: 1, proofCode: 'calibrated_structured_id' };
    }
    const sameSource = Boolean(
      left.sourceMessageId && left.sourceMessageId === right.sourceMessageId
    );
    const sameContent = Boolean(
      left.contentSha256 && left.contentSha256 === right.contentSha256
    );
    const samePrevious = Boolean(
      left.previousAnchor && left.previousAnchor === right.previousAnchor
    );
    const sameNext = Boolean(left.nextAnchor && left.nextAnchor === right.nextAnchor);
    const sameNeighbors = samePrevious && sameNext;
    const hasStructuredWitness = Boolean(
      left.conversationMessageId || right.conversationMessageId
    );
    if (sameSource && sameContent && (samePrevious || sameNext)) {
      return {
        kind: 'same_message',
        tier: 2,
        proofCode: sameNeighbors
          ? 'dom_id_role_content_neighbors'
          : 'dom_id_role_content_neighbor'
      };
    }
    if (sameContent && sameNeighbors) {
      return { kind: 'same_message', tier: 3, proofCode: 'content_role_anchor_interval' };
    }
    if (sameContent && hasStructuredWitness && (samePrevious || sameNext)) {
      return {
        kind: 'same_message', tier: 3, proofCode: 'structured_content_role_neighbor'
      };
    }
    if (sameSource) return { kind: 'none', tier: 4, proofCode: 'source_id_only' };
    if (sameContent) return { kind: 'none', tier: 5, proofCode: 'content_only' };
    return { kind: 'none', tier: 0, proofCode: 'no_identity_evidence' };
  }

  function identityOrderConflict(nodes) {
    const batches = new Map();
    nodes.forEach(node => {
      const key = node.conversationMessageId;
      if (!key) return;
      const batch = `${node.sourceKind || 'unknown'}:${node.batchId || Number(node.batchIndex || 0)}`;
      if (!batches.has(batch)) batches.set(batch, []);
      batches.get(batch).push(node);
    });
    const sequences = Array.from(batches.values()).map(items => items
      .sort(compareOccurrences)
      .map(item => item.conversationMessageId));
    for (let leftIndex = 0; leftIndex < sequences.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < sequences.length; rightIndex += 1) {
        const left = sequences[leftIndex];
        const right = sequences[rightIndex];
        const common = left.filter(key => right.includes(key));
        const rightOrder = common.map(key => right.indexOf(key));
        if (rightOrder.some((value, index) => index > 0 && value <= rightOrder[index - 1])) {
          return true;
        }
      }
    }
    return false;
  }

  function occurrenceSequenceToken(occurrence) {
    if (!['user', 'assistant'].includes(occurrence.role) || !occurrence.contentSha256) {
      return '';
    }
    return `${occurrence.role}:${occurrence.contentSha256}`;
  }

  function sequenceOccurrenceCount(tokens, pattern) {
    if (pattern.length === 0 || pattern.length > tokens.length) return 0;
    let count = 0;
    for (let index = 0; index <= tokens.length - pattern.length; index += 1) {
      if (pattern.every((token, offset) => token === tokens[index + offset])) count += 1;
    }
    return count;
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

  function emptyChangedSourceContentDiagnostics() {
    return {
      analyzedPairCount: 0,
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

  function recordChangedSourceContentDiagnostics(diagnostics, olderItems, newerItems) {
    diagnostics.analyzedPairCount += 1;
    const analysis = analyzeSourceAnchors(olderItems, newerItems);
    const stableIds = new Set(analysis.stableContent.map(anchor => anchor.id));
    const changed = analysis.reliable.filter(anchor => !stableIds.has(anchor.id));
    if (changed.length > 0) diagnostics.changedSourceAnchorPairCount += 1;
    diagnostics.changedSourceAnchorCount += changed.length;
    changed.forEach(anchor => {
      const olderItem = anchor.olderEntry.item;
      const newerItem = anchor.newerEntry.item;
      if (olderItem.role === 'user') diagnostics.userChangedSourceAnchorCount += 1;
      if (olderItem.role === 'assistant') diagnostics.assistantChangedSourceAnchorCount += 1;
      const contextWitnessCount = stableContextWitnessCount(anchor, analysis.stableContent);
      if (contextWitnessCount >= 2) diagnostics.stableContextProvenCount += 1;

      const olderContent = String(olderItem.contentMarkdown || '').trim();
      const newerContent = String(newerItem.contentMarkdown || '').trim();
      const normalizedOlder = olderContent.replace(/\s+/g, ' ');
      const normalizedNewer = newerContent.replace(/\s+/g, ' ');
      if (normalizedOlder && normalizedOlder === normalizedNewer) {
        diagnostics.normalizedEqualCount += 1;
      } else if (
        normalizedOlder && normalizedNewer &&
        (normalizedOlder.includes(normalizedNewer) || normalizedNewer.includes(normalizedOlder))
      ) {
        diagnostics.containmentCount += 1;
      } else if (
        overlapSize(olderContent, newerContent) > 0 ||
        overlapSize(newerContent, olderContent) > 0
      ) {
        diagnostics.markdownUnitOverlapCount += 1;
      } else {
        diagnostics.incompatibleCount += 1;
      }
    });
  }

  function stableContextWitnessCount(anchor, stableAnchors) {
    return stableAnchors.filter(stable => (
      Math.sign(anchor.olderEntry.index - stable.olderEntry.index) ===
      Math.sign(anchor.newerEntry.index - stable.newerEntry.index)
    )).length;
  }

  function contextualChangedAssistantMatches(olderItems, newerItems) {
    const analysis = analyzeSourceAnchors(olderItems, newerItems);
    if (
      analysis.missing ||
      analysis.reused ||
      analysis.roleConflict ||
      analysis.reversed ||
      analysis.stableContent.length < 2
    ) return [];
    const stableIds = new Set(analysis.stableContent.map(anchor => anchor.id));
    return analysis.reliable.filter(anchor => (
      !stableIds.has(anchor.id) &&
      anchor.olderEntry.item.role === 'assistant' &&
      stableContextWitnessCount(anchor, analysis.stableContent) >= 2
    ));
  }

  function appendContextualChangedAssistantEdges(edges, olderItems, newerItems) {
    contextualChangedAssistantMatches(olderItems, newerItems).forEach(match => {
      edges.push({
        type: 'same_message',
        from: match.olderEntry.item.occurrenceId,
        to: match.newerEntry.item.occurrenceId,
        tier: 2,
        proofCode: 'stable_context_changed_assistant_source'
      });
    });
  }

  function sourceIndex(items) {
    const byId = new Map();
    let missing = false;
    Array.from(items || []).forEach((item, index) => {
      const sourceId = String(item?.sourceMessageId || '');
      if (!sourceId) {
        missing = true;
        return;
      }
      if (!byId.has(sourceId)) byId.set(sourceId, []);
      byId.get(sourceId).push({ item, index });
    });
    return { byId, missing };
  }

  function analyzeSourceAnchors(olderItems, newerItems) {
    const older = sourceIndex(olderItems);
    const newer = sourceIndex(newerItems);
    const missing = older.missing || newer.missing;
    const reused = (
      Array.from(older.byId.values()).some(items => items.length > 1) ||
      Array.from(newer.byId.values()).some(items => items.length > 1)
    );
    const sharedIds = Array.from(older.byId.keys()).filter(id => newer.byId.has(id));
    const roleConflict = sharedIds.some(id => {
      const olderRoles = new Set(older.byId.get(id).map(entry => entry.item.role));
      const newerRoles = new Set(newer.byId.get(id).map(entry => entry.item.role));
      return olderRoles.size !== newerRoles.size ||
        Array.from(olderRoles).some(role => !newerRoles.has(role));
    });
    const reliable = sharedIds.flatMap(id => {
      const olderEntries = older.byId.get(id);
      const newerEntries = newer.byId.get(id);
      if (olderEntries.length !== 1 || newerEntries.length !== 1) return [];
      const olderEntry = olderEntries[0];
      const newerEntry = newerEntries[0];
      if (
        !['user', 'assistant'].includes(olderEntry.item.role) ||
        olderEntry.item.role !== newerEntry.item.role
      ) return [];
      return [{ id, olderEntry, newerEntry }];
    });
    const stableContent = reliable.filter(anchor => (
        anchor.olderEntry.item.contentSha256 &&
        anchor.olderEntry.item.contentSha256 === anchor.newerEntry.item.contentSha256
    ));
    let reversed = false;
    if (reliable.length >= 2) {
      const newerOrder = new Map(reliable.map(anchor => [anchor.id, anchor.newerEntry.index]));
      const olderOrder = reliable.slice().sort(
        (left, right) => left.olderEntry.index - right.olderEntry.index
      );
      reversed = olderOrder.some((anchor, index) => (
        index > 0 && newerOrder.get(olderOrder[index - 1].id) > newerOrder.get(anchor.id)
      ));
    }
    return { missing, reused, roleConflict, reliable, stableContent, reversed };
  }

  function recordIdentityDiagnostics(diagnostics, olderItems, newerItems) {
    diagnostics.analyzedPairCount += 1;
    const analysis = analyzeSourceAnchors(olderItems, newerItems);
    if (analysis.missing) diagnostics.pairWithMissingSourceCount += 1;
    if (analysis.reused) diagnostics.pairWithSourceReuseCount += 1;
    if (analysis.roleConflict) diagnostics.pairWithRoleConflictCount += 1;
    const reliable = analysis.reliable;
    if (reliable.length === 0) diagnostics.zeroReliableSharedAnchorPairCount += 1;
    if (reliable.length === 1) diagnostics.oneReliableSharedAnchorPairCount += 1;
    if (reliable.length >= 2) diagnostics.multipleReliableSharedAnchorPairCount += 1;
    diagnostics.reliableSharedAnchorCount += reliable.length;
    diagnostics.stableContentSharedAnchorCount += analysis.stableContent.length;
    diagnostics.changedContentSharedAnchorCount +=
      reliable.length - analysis.stableContent.length;
    if (analysis.reversed) diagnostics.reversedSharedAnchorPairCount += 1;
    if (reliable.length > 0) diagnostics.boundarySpansSharedAnchorPairCount += 1;
  }

  function orderedSourceAnchorMatches(olderItems, newerItems) {
    const analysis = analyzeSourceAnchors(olderItems, newerItems);
    if (
      analysis.missing ||
      analysis.reused ||
      analysis.roleConflict ||
      analysis.stableContent.length < 2 ||
      analysis.reversed
    ) return [];
    return analysis.stableContent.slice().sort(
      (left, right) => left.olderEntry.index - right.olderEntry.index
    );
  }

  function recordContentRootGap(diagnostics, input) {
    const olderVisibility = input.olderVisibility;
    const newerVisibility = input.newerVisibility;
    const protocol2 = Number(olderVisibility?.geometryProtocol) === 2 &&
      Number(newerVisibility?.geometryProtocol) === 2;
    if (!protocol2) {
      diagnostics.missingProtocolPairCount += 1;
      return;
    }
    diagnostics.protocol2PairCount += 1;
    if (
      olderVisibility.geometryKind === 'wrapper_fallback' ||
      newerVisibility.geometryKind === 'wrapper_fallback'
    ) {
      diagnostics.wrapperFallbackPairCount += 1;
      return;
    }
    const olderTop = Number(olderVisibility.contentTopInContainer);
    const olderBottom = Number(olderVisibility.contentBottomInContainer);
    const newerTop = Number(newerVisibility.contentTopInContainer);
    const newerBottom = Number(newerVisibility.contentBottomInContainer);
    const validGeometry = Boolean(
      olderVisibility.geometryKind === 'content_roots' &&
      newerVisibility.geometryKind === 'content_roots' &&
      olderVisibility.insideSelectedScrollContainer === true &&
      newerVisibility.insideSelectedScrollContainer === true &&
      Number(olderVisibility.contentRootCount) >= 1 &&
      Number(newerVisibility.contentRootCount) >= 1 &&
      Number.isFinite(olderTop) &&
      Number.isFinite(olderBottom) &&
      Number.isFinite(newerTop) &&
      Number.isFinite(newerBottom) &&
      olderBottom >= olderTop &&
      newerBottom >= newerTop
    );
    if (!validGeometry) {
      diagnostics.invalidGeometryPairCount += 1;
      return;
    }
    diagnostics.contentRootGeometryPairCount += 1;
    const assistantBoundary = input.olderRole === 'assistant' &&
      input.newerRole === 'assistant';
    const assistantUserBoundary = input.olderRole === 'assistant' &&
      input.newerRole === 'user';
    if (assistantBoundary) diagnostics.assistantAssistantGeometryPairCount += 1;
    if (assistantUserBoundary) diagnostics.assistantUserGeometryPairCount += 1;
    const normalizedGap = Math.round(
      (newerTop - input.newerDistanceFromBottom) -
      (olderBottom - input.olderDistanceFromBottom)
    );
    if (normalizedGap < 0) {
      diagnostics.negativeGapPairCount += 1;
      return;
    }
    const firstNonnegativeGap = diagnostics.nonnegativeGapPairCount === 0;
    diagnostics.nonnegativeGapPairCount += 1;
    if (normalizedGap <= 16) diagnostics.gapAtMost16PairCount += 1;
    if (normalizedGap <= 64) diagnostics.gapAtMost64PairCount += 1;
    if (normalizedGap <= 128) diagnostics.gapAtMost128PairCount += 1;
    if (normalizedGap <= 256) diagnostics.gapAtMost256PairCount += 1;
    diagnostics.minNonnegativeGapPx = firstNonnegativeGap
      ? normalizedGap
      : Math.min(diagnostics.minNonnegativeGapPx, normalizedGap);
    diagnostics.maxNonnegativeGapPx = Math.max(
      diagnostics.maxNonnegativeGapPx, normalizedGap
    );
    if (assistantBoundary) {
      diagnostics.assistantAssistantMaxNonnegativeGapPx = Math.max(
        diagnostics.assistantAssistantMaxNonnegativeGapPx, normalizedGap
      );
    }
    if (assistantUserBoundary) {
      diagnostics.assistantUserMaxNonnegativeGapPx = Math.max(
        diagnostics.assistantUserMaxNonnegativeGapPx, normalizedGap
      );
    }
  }

  function stableViewportOverlapEvidence(evidence, nodes) {
    const batches = Array.from(evidence.batches || [])
      .filter(batch => batch.sourceKind === 'dom')
      .sort((left, right) => Number(left.batchIndex || 0) - Number(right.batchIndex || 0));
    const nodesByBatch = new Map();
    nodes.filter(node => node.sourceKind === 'dom' && node.batchId).forEach(node => {
      if (!nodesByBatch.has(node.batchId)) nodesByBatch.set(node.batchId, []);
      nodesByBatch.get(node.batchId).push(node);
    });
    nodesByBatch.forEach(items => items.sort(compareOccurrences));
    const edges = [];
    let overlapCount = 0;
    const diagnostics = {
      adjacentPairCount: Math.max(0, batches.length - 1),
      stablePairCount: 0,
      sameGeometryPairCount: 0,
      pixelOverlapPairCount: 0,
      unambiguousPairCount: 0,
      twoMessagePairCount: 0,
      boundarySequencePairCount: 0,
      uniqueSequencePairCount: 0,
      orderedSourceAnchorPairCount: 0,
      nonPixelOverlapDiagnostics: emptyNonPixelOverlapDiagnostics(),
      changedSourceContentDiagnostics: emptyChangedSourceContentDiagnostics(),
      failedSequenceDiagnostics: {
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
        boundaryGapDiagnostics: {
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
        },
        contentRootGapDiagnostics: emptyContentRootGapDiagnostics(),
        identityDiagnostics: emptyIdentityDiagnostics()
      }
    };

    for (let index = 0; index < batches.length - 1; index += 1) {
      const newer = batches[index];
      const older = batches[index + 1];
      const newerTop = Number(newer.scrollTop || 0);
      const olderTop = Number(older.scrollTop || 0);
      const clientHeight = Number(newer.clientHeight || 0);
      const stablePair = Number(newer.stableSampleCount || 0) >= 3 &&
        Number(older.stableSampleCount || 0) >= 3;
      if (!stablePair) continue;
      diagnostics.stablePairCount += 1;
      const sameGeometry = clientHeight > 0 &&
        clientHeight === Number(older.clientHeight || 0);
      if (!sameGeometry) continue;
      diagnostics.sameGeometryPairCount += 1;
      const newerDistanceFromBottom = Math.max(
        0, Number(newer.scrollHeight || 0) - clientHeight - newerTop
      );
      const olderDistanceFromBottom = Math.max(
        0,
        Number(older.scrollHeight || 0) - Number(older.clientHeight || 0) - olderTop
      );
      const distanceDelta = olderDistanceFromBottom - newerDistanceFromBottom;
      const pixelOverlap = distanceDelta > 0 && distanceDelta < clientHeight;
      const newerItems = nodesByBatch.get(newer.batchId) || [];
      const olderItems = nodesByBatch.get(older.batchId) || [];
      recordChangedSourceContentDiagnostics(
        diagnostics.changedSourceContentDiagnostics, olderItems, newerItems
      );
      if (!pixelOverlap) {
        const nonPixel = diagnostics.nonPixelOverlapDiagnostics;
        nonPixel.analyzedPairCount += 1;
        if (distanceDelta <= 0) nonPixel.nonOlderMovementPairCount += 1;
        if (distanceDelta >= clientHeight) {
          nonPixel.viewportOrLargerMovementPairCount += 1;
        }
        recordIdentityDiagnostics(
          nonPixel.identityDiagnostics, olderItems, newerItems
        );
        const sourceAnchorMatches = orderedSourceAnchorMatches(olderItems, newerItems);
        if (sourceAnchorMatches.length >= 2) {
          nonPixel.stableOrderedAnchorCandidatePairCount += 1;
          diagnostics.boundarySequencePairCount += 1;
          diagnostics.uniqueSequencePairCount += 1;
          diagnostics.orderedSourceAnchorPairCount += 1;
          sourceAnchorMatches.forEach(match => edges.push({
            type: 'same_message',
            from: match.olderEntry.item.occurrenceId,
            to: match.newerEntry.item.occurrenceId,
            tier: 2,
            proofCode: 'stable_non_pixel_ordered_source_anchors'
          }));
          appendContextualChangedAssistantEdges(edges, olderItems, newerItems);
          overlapCount += 1;
        }
        continue;
      }
      diagnostics.pixelOverlapPairCount += 1;
      const invalidDiagnostics = [newer, older].some(batch => (
        Array.from(batch.diagnosticCodes || []).includes('ambiguous_content_root')
      ));
      if (invalidDiagnostics) continue;
      diagnostics.unambiguousPairCount += 1;

      if (newerItems.length < 2 || olderItems.length < 2) continue;
      diagnostics.twoMessagePairCount += 1;
      const newerTokens = newerItems.map(occurrenceSequenceToken);
      const olderTokens = olderItems.map(occurrenceSequenceToken);
      let matchedSize = 0;
      let boundarySequenceFound = false;
      for (let size = Math.min(newerTokens.length, olderTokens.length); size >= 2; size -= 1) {
        const pattern = olderTokens.slice(-size);
        if (pattern.some(token => !token)) continue;
        if (JSON.stringify(pattern) !== JSON.stringify(newerTokens.slice(0, size))) continue;
        boundarySequenceFound = true;
        if (
          sequenceOccurrenceCount(olderTokens, pattern) !== 1 ||
          sequenceOccurrenceCount(newerTokens, pattern) !== 1
        ) continue;
        matchedSize = size;
        break;
      }
      if (boundarySequenceFound) diagnostics.boundarySequencePairCount += 1;
      if (matchedSize < 2) {
        const sourceAnchorMatches = orderedSourceAnchorMatches(olderItems, newerItems);
        if (sourceAnchorMatches.length >= 2) {
          if (!boundarySequenceFound) diagnostics.boundarySequencePairCount += 1;
          diagnostics.uniqueSequencePairCount += 1;
          diagnostics.orderedSourceAnchorPairCount += 1;
          sourceAnchorMatches.forEach(match => edges.push({
            type: 'same_message',
            from: match.olderEntry.item.occurrenceId,
            to: match.newerEntry.item.occurrenceId,
            tier: 2,
            proofCode: 'stable_viewport_ordered_source_anchors'
          }));
          appendContextualChangedAssistantEdges(edges, olderItems, newerItems);
          overlapCount += 1;
          continue;
        }
        const failure = diagnostics.failedSequenceDiagnostics;
        const olderBoundary = olderItems[olderItems.length - 1];
        const newerBoundary = newerItems[0];
        const olderRole = String(olderBoundary?.role || 'unknown');
        const newerRole = String(newerBoundary?.role || 'unknown');
        failure.failedSequencePairCount += 1;
        if (olderRole === 'assistant' && newerRole === 'assistant') {
          failure.assistantAssistantBoundaryPairCount += 1;
        } else if (olderRole === 'user' && newerRole === 'user') {
          failure.userUserBoundaryPairCount += 1;
        } else if (olderRole === 'user' && newerRole === 'assistant') {
          failure.userAssistantBoundaryPairCount += 1;
        } else if (olderRole === 'assistant' && newerRole === 'user') {
          failure.assistantUserBoundaryPairCount += 1;
        } else {
          failure.unknownBoundaryPairCount += 1;
        }
        const olderToken = occurrenceSequenceToken(olderBoundary);
        const newerToken = occurrenceSequenceToken(newerBoundary);
        if (olderToken && olderToken === newerToken) {
          failure.oneMessageExactPairCount += 1;
        }
        const assistantBoundary = olderRole === 'assistant' && newerRole === 'assistant';
        const unitOverlap = assistantBoundary && overlapSize(
          olderBoundary?.contentMarkdown, newerBoundary?.contentMarkdown
        ) > 0;
        if (unitOverlap) failure.assistantUnitOverlapPairCount += 1;
        const olderContent = String(olderBoundary?.contentMarkdown || '').trim();
        const newerContent = String(newerBoundary?.contentMarkdown || '').trim();
        const containment = assistantBoundary && olderContent && newerContent && (
          olderContent.includes(newerContent) || newerContent.includes(olderContent)
        );
        if (containment) failure.assistantContainmentPairCount += 1;
        const samePreviousAnchor = Boolean(
          olderBoundary?.previousAnchor &&
          olderBoundary.previousAnchor === newerBoundary?.previousAnchor
        );
        if (samePreviousAnchor) failure.samePreviousAnchorPairCount += 1;
        if (unitOverlap && samePreviousAnchor) {
          failure.assistantOverlapSameAnchorPairCount += 1;
        }
        const gapDiagnostics = failure.boundaryGapDiagnostics;
        const olderVisibility = olderBoundary?.visibilityEvidence;
        const newerVisibility = newerBoundary?.visibilityEvidence;
        recordIdentityDiagnostics(
          failure.identityDiagnostics, olderItems, newerItems
        );
        recordContentRootGap(failure.contentRootGapDiagnostics, {
          olderVisibility,
          newerVisibility,
          olderRole,
          newerRole,
          olderDistanceFromBottom,
          newerDistanceFromBottom
        });
        const olderVisibilityTop = Number(olderVisibility?.top);
        const olderVisibilityBottom = Number(olderVisibility?.bottom);
        const newerVisibilityTop = Number(newerVisibility?.top);
        const newerVisibilityBottom = Number(newerVisibility?.bottom);
        const validBoundaryGeometry = Boolean(
          olderVisibility?.insideSelectedScrollContainer === true &&
          newerVisibility?.insideSelectedScrollContainer === true &&
          Number.isFinite(olderVisibilityTop) &&
          Number.isFinite(olderVisibilityBottom) &&
          Number.isFinite(newerVisibilityTop) &&
          Number.isFinite(newerVisibilityBottom) &&
          olderVisibilityBottom >= olderVisibilityTop &&
          newerVisibilityBottom >= newerVisibilityTop
        );
        if (!validBoundaryGeometry) {
          gapDiagnostics.invalidGeometryPairCount += 1;
          continue;
        }
        gapDiagnostics.geometryAvailablePairCount += 1;
        if (assistantBoundary) {
          gapDiagnostics.assistantAssistantGeometryPairCount += 1;
        }
        if (olderRole === 'assistant' && newerRole === 'user') {
          gapDiagnostics.assistantUserGeometryPairCount += 1;
        }
        const normalizedGap = Math.round(
          (newerVisibilityTop - newerDistanceFromBottom) -
          (olderVisibilityBottom - olderDistanceFromBottom)
        );
        if (normalizedGap < 0) {
          gapDiagnostics.negativeGapPairCount += 1;
          continue;
        }
        const firstNonnegativeGap = gapDiagnostics.nonnegativeGapPairCount === 0;
        gapDiagnostics.nonnegativeGapPairCount += 1;
        if (normalizedGap <= 16) gapDiagnostics.gapAtMost16PairCount += 1;
        if (normalizedGap <= 64) gapDiagnostics.gapAtMost64PairCount += 1;
        if (normalizedGap <= 128) gapDiagnostics.gapAtMost128PairCount += 1;
        if (normalizedGap <= 256) gapDiagnostics.gapAtMost256PairCount += 1;
        gapDiagnostics.minNonnegativeGapPx = firstNonnegativeGap
          ? normalizedGap
          : Math.min(gapDiagnostics.minNonnegativeGapPx, normalizedGap);
        gapDiagnostics.maxNonnegativeGapPx = Math.max(
          gapDiagnostics.maxNonnegativeGapPx, normalizedGap
        );
        if (assistantBoundary) {
          gapDiagnostics.assistantAssistantMaxNonnegativeGapPx = Math.max(
            gapDiagnostics.assistantAssistantMaxNonnegativeGapPx, normalizedGap
          );
        }
        if (olderRole === 'assistant' && newerRole === 'user') {
          gapDiagnostics.assistantUserMaxNonnegativeGapPx = Math.max(
            gapDiagnostics.assistantUserMaxNonnegativeGapPx, normalizedGap
          );
        }
        continue;
      }
      diagnostics.uniqueSequencePairCount += 1;
      const olderOverlap = olderItems.slice(-matchedSize);
      const newerOverlap = newerItems.slice(0, matchedSize);
      olderOverlap.forEach((item, offset) => edges.push({
        type: 'same_message',
        from: item.occurrenceId,
        to: newerOverlap[offset].occurrenceId,
        tier: 3,
        proofCode: 'stable_viewport_sequence_overlap'
      }));
      appendContextualChangedAssistantEdges(edges, olderItems, newerItems);
      overlapCount += 1;
    }
    diagnostics.failedSequenceDiagnostics.boundaryGapDiagnostics = Object.freeze({
      ...diagnostics.failedSequenceDiagnostics.boundaryGapDiagnostics
    });
    diagnostics.failedSequenceDiagnostics.contentRootGapDiagnostics = Object.freeze({
      ...diagnostics.failedSequenceDiagnostics.contentRootGapDiagnostics
    });
    diagnostics.failedSequenceDiagnostics = Object.freeze({
      ...diagnostics.failedSequenceDiagnostics,
      boundaryGapDiagnostics:
        diagnostics.failedSequenceDiagnostics.boundaryGapDiagnostics,
      contentRootGapDiagnostics:
        diagnostics.failedSequenceDiagnostics.contentRootGapDiagnostics
    });
    diagnostics.nonPixelOverlapDiagnostics = Object.freeze({
      ...diagnostics.nonPixelOverlapDiagnostics,
      identityDiagnostics: Object.freeze({
        ...diagnostics.nonPixelOverlapDiagnostics.identityDiagnostics
      })
    });
    diagnostics.changedSourceContentDiagnostics = Object.freeze({
      ...diagnostics.changedSourceContentDiagnostics
    });
    return { edges, overlapCount, diagnostics: Object.freeze(diagnostics) };
  }

  function buildIdentityGraph(evidence = {}) {
    const all = Array.from(evidence.occurrences || []);
    const exclusions = all.filter(isInactive)
      .map(item => ({ occurrenceId: item.occurrenceId, reasonCode: 'inactive_branch' }))
      .sort((left, right) => left.occurrenceId.localeCompare(right.occurrenceId));
    const nodes = all.filter(item => !isInactive(item)).slice().sort(compareOccurrences);
    const edges = [];
    for (let leftIndex = 0; leftIndex < nodes.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < nodes.length; rightIndex += 1) {
        const evidenceResult = classifyIdentityEvidence(nodes[leftIndex], nodes[rightIndex]);
        if (evidenceResult.kind === 'same_message') {
          edges.push({
            type: 'same_message',
            from: nodes[leftIndex].occurrenceId,
            to: nodes[rightIndex].occurrenceId,
            tier: evidenceResult.tier,
            proofCode: evidenceResult.proofCode
          });
        }
      }
    }
    const viewportEvidence = stableViewportOverlapEvidence(evidence, nodes);
    edges.push(...viewportEvidence.edges);
    const byBatch = new Map();
    nodes.forEach(node => {
      const batch = `${node.sourceKind || 'unknown'}:${node.batchId || Number(node.batchIndex || 0)}`;
      if (!byBatch.has(batch)) byBatch.set(batch, []);
      byBatch.get(batch).push(node);
    });
    byBatch.forEach(items => {
      const ordered = items.sort(compareOccurrences);
      for (let index = 0; index < ordered.length - 1; index += 1) {
        edges.push({
          type: 'ordered_before',
          from: ordered[index].occurrenceId,
          to: ordered[index + 1].occurrenceId,
          tier: 0,
          proofCode: 'dom_batch_order'
        });
      }
    });
    edges.sort((left, right) => (
      left.type.localeCompare(right.type) ||
      left.tier - right.tier ||
      left.from.localeCompare(right.from) ||
      left.to.localeCompare(right.to)
    ));
    const status = identityOrderConflict(nodes) ? 'order_conflict' : 'ok';
    return Object.freeze({
      status,
      nodes: Object.freeze(nodes),
      edges: Object.freeze(edges),
      exclusions: Object.freeze(exclusions),
      summary: Object.freeze({
        status,
        nodeCount: nodes.length,
        sameMessageEdgeCount: edges.filter(edge => edge.type === 'same_message').length,
        orderedEdgeCount: edges.filter(edge => edge.type === 'ordered_before').length,
        exclusionCount: exclusions.length,
        stableViewportOverlapCount: viewportEvidence.overlapCount,
        viewportAlignment: viewportEvidence.diagnostics
      })
    });
  }

  function previewAnchorAlignment(older = [], existing = []) {
    const matches = [];
    let multipleTargets = false;
    older.forEach((olderItem, olderIndex) => {
      const targets = existing.map((existingItem, existingIndex) => ({
        existingIndex,
        evidence: classifyIdentityEvidence(olderItem, existingItem)
      })).filter(item => item.evidence.kind === 'same_message');
      if (targets.length > 1) multipleTargets = true;
      if (targets.length === 1) {
        matches.push({ olderIndex, existingIndex: targets[0].existingIndex });
      }
    });
    let status = 'alignable';
    if (multipleTargets) status = 'multiple_targets';
    else if (matches.length === 0) status = 'no_anchor';
    else if (matches.some((match, index) => (
      index > 0 && match.existingIndex <= matches[index - 1].existingIndex
    ))) status = 'order_conflict';
    else if (matches[0].existingIndex !== 0) status = 'anchor_not_at_prefix';

    const first = matches[0];
    const last = matches[matches.length - 1];
    const segment = first && last ? older.slice(first.olderIndex, last.olderIndex) : [];
    const userInsideSegmentCount = segment.filter(item => item.role === 'user').length;
    const assistantInsideSegmentCount = segment.filter(
      item => item.role === 'assistant'
    ).length;
    if (status === 'alignable' && userInsideSegmentCount > 0) {
      status = 'user_inside_segment';
    }
    const summary = {
      status,
      verifiedAnchorCount: matches.length,
      firstAnchorOlderIndex: first?.olderIndex,
      firstAnchorExistingIndex: first?.existingIndex,
      lastAnchorOlderIndex: matches.length > 1 ? last?.olderIndex : undefined,
      lastAnchorExistingIndex: matches.length > 1 ? last?.existingIndex : undefined,
      userInsideSegmentCount,
      assistantInsideSegmentCount
    };
    return Object.freeze({
      summary: Object.freeze(Object.fromEntries(
        Object.entries(summary).filter(([, value]) => value !== undefined)
      ))
    });
  }

  function topologicalOccurrences(graph) {
    if (!graph?.nodes) return [];
    return graph.nodes.slice().sort(compareOccurrences);
  }

  function identityComponents(graph) {
    const parent = new Map(graph.nodes.map(node => [node.occurrenceId, node.occurrenceId]));
    function find(id) {
      let current = id;
      while (parent.get(current) !== current) current = parent.get(current);
      let cursor = id;
      while (parent.get(cursor) !== cursor) {
        const next = parent.get(cursor);
        parent.set(cursor, current);
        cursor = next;
      }
      return current;
    }
    function union(left, right) {
      const leftRoot = find(left);
      const rightRoot = find(right);
      if (leftRoot === rightRoot) return;
      const [first, second] = [leftRoot, rightRoot].sort();
      parent.set(second, first);
    }
    graph.edges.filter(edge => edge.type === 'same_message')
      .forEach(edge => union(edge.from, edge.to));
    const groups = new Map();
    graph.nodes.forEach(node => {
      const root = find(node.occurrenceId);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(node);
    });
    groups.forEach(items => items.sort(compareOccurrences));

    const outgoing = new Map(Array.from(groups.keys(), key => [key, new Set()]));
    const indegree = new Map(Array.from(groups.keys(), key => [key, 0]));
    graph.edges.filter(edge => edge.type === 'ordered_before').forEach(edge => {
      const from = find(edge.from);
      const to = find(edge.to);
      if (from === to || outgoing.get(from).has(to)) return;
      outgoing.get(from).add(to);
      indegree.set(to, indegree.get(to) + 1);
    });

    const groupCompare = (leftKey, rightKey) => (
      compareOccurrences(groups.get(leftKey)[0], groups.get(rightKey)[0]) ||
      leftKey.localeCompare(rightKey)
    );
    const ordered = [];
    let uniquePath = true;
    let ambiguousChoiceCount = 0;
    let maxParallelChoiceCount = 0;
    while (ordered.length < groups.size) {
      const available = Array.from(groups.keys()).filter(key => (
        !ordered.includes(key) && indegree.get(key) === 0
      )).sort(groupCompare);
      maxParallelChoiceCount = Math.max(maxParallelChoiceCount, available.length);
      if (available.length === 0) return {
        status: 'order_conflict', groups: [], uniquePath: false,
        topology: Object.freeze({
          identityComponentCount: groups.size,
          ambiguousChoiceCount,
          maxParallelChoiceCount
        })
      };
      if (available.length > 1) {
        uniquePath = false;
        ambiguousChoiceCount += 1;
      }
      const selected = available[0];
      ordered.push(selected);
      outgoing.get(selected).forEach(target => {
        indegree.set(target, indegree.get(target) - 1);
      });
    }
    return {
      status: 'ok',
      groups: ordered.map(key => groups.get(key)),
      uniquePath,
      topology: Object.freeze({
        identityComponentCount: groups.size,
        ambiguousChoiceCount,
        maxParallelChoiceCount
      })
    };
  }

  function markdownUnits(value) {
    return String(value || '').replace(/\r\n?/g, '\n').trim()
      .split(/\n{2,}/).map(unit => unit.trim()).filter(Boolean);
  }

  function overlapSize(left, right) {
    const older = markdownUnits(left);
    const newer = markdownUnits(right);
    for (let size = Math.min(older.length, newer.length); size > 0; size -= 1) {
      if (older.slice(-size).join('\n\n') === newer.slice(0, size).join('\n\n')) {
        return size;
      }
    }
    return 0;
  }

  function mergeWithOverlap(left, right) {
    const older = markdownUnits(left);
    const newer = markdownUnits(right);
    const size = overlapSize(left, right);
    if (!size) return null;
    return older.concat(newer.slice(size)).join('\n\n');
  }

  function baseLogicalMessage(occurrence) {
    return {
      role: occurrence.role,
      contentMarkdown: String(occurrence.contentMarkdown || ''),
      proofCode: 'single_occurrence',
      sourceOccurrenceIds: [occurrence.occurrenceId],
      batchIndex: Number(occurrence.batchIndex || 0),
      positionInBatch: Number(occurrence.positionInBatch || 0),
      previousAnchor: occurrence.previousAnchor || null,
      orderedAnchorIds: Array.from(occurrence.orderedAnchorIds || []),
      conversationMessageId: occurrence.conversationMessageId || null
    };
  }

  function joinDistinctContents(group) {
    const contents = [];
    group.forEach(item => {
      const content = String(item.contentMarkdown || '').trim();
      if (!content || contents.includes(content)) return;
      const containedIndex = contents.findIndex(existing => existing.includes(content));
      if (containedIndex !== -1) return;
      const shorterIndex = contents.findIndex(existing => content.includes(existing));
      if (shorterIndex !== -1) contents.splice(shorterIndex, 1, content);
      else contents.push(content);
    });
    return contents.join('\n\n');
  }

  function assembleByStructuredMessageId(group) {
    const ordered = group.slice().sort(compareOccurrences);
    const first = ordered[0];
    return {
      ...baseLogicalMessage(first),
      contentMarkdown: joinDistinctContents(ordered),
      proofCode: 'structured_message_id',
      sourceOccurrenceIds: ordered.map(item => item.occurrenceId)
    };
  }

  function mergeOrderedFragmentContents(items) {
    let combined = '';
    items.forEach(item => {
      const content = String(item.contentMarkdown || '').trim();
      if (!content) return;
      if (!combined) {
        combined = content;
        return;
      }
      const normalizedCombined = combined.replace(/\s+/g, ' ');
      const normalizedContent = content.replace(/\s+/g, ' ');
      if (normalizedCombined === normalizedContent || combined.includes(content)) return;
      if (content.includes(combined)) {
        combined = content;
        return;
      }
      combined = mergeWithOverlap(combined, content) || `${combined}\n\n${content}`;
    });
    return combined;
  }

  function assembleIdentityComponent(group, graph, captureDirection) {
    const ordered = group.slice().sort(compareOccurrences);
    const first = ordered[0];
    const messageIds = new Set(ordered.map(item => item.conversationMessageId).filter(Boolean));
    if (messageIds.size === 1) return assembleByStructuredMessageId(ordered);
    const contents = new Set(ordered.map(item => String(item.contentMarkdown || '')));
    const memberIds = new Set(ordered.map(item => item.occurrenceId));
    const proof = graph.edges.find(edge => (
      edge.type === 'same_message' && memberIds.has(edge.from) && memberIds.has(edge.to)
    ));
    if (contents.size !== 1) {
      const contextualProof = graph.edges.some(edge => (
        edge.type === 'same_message' &&
        edge.proofCode === 'stable_context_changed_assistant_source' &&
        memberIds.has(edge.from) && memberIds.has(edge.to)
      ));
      if (!contextualProof || ordered.some(item => item.role !== 'assistant')) return null;
      const fragments = ordered.slice().sort((left, right) => {
        const batchDelta = Number(left.batchIndex || 0) - Number(right.batchIndex || 0);
        return (captureDirection === 'newest_to_oldest' ? -batchDelta : batchDelta) ||
          Number(left.positionInBatch || 0) - Number(right.positionInBatch || 0) ||
          String(left.occurrenceId).localeCompare(String(right.occurrenceId));
      });
      return {
        ...baseLogicalMessage(fragments[0]),
        contentMarkdown: mergeOrderedFragmentContents(fragments),
        proofCode: 'stable_context_changed_assistant_fragments',
        sourceOccurrenceIds: fragments.map(item => item.occurrenceId)
      };
    }
    return {
      ...baseLogicalMessage(first),
      proofCode: proof?.proofCode || 'composite_identity',
      sourceOccurrenceIds: ordered.map(item => item.occurrenceId)
    };
  }

  function assembleByContentOverlap(older, newer, userAnchor) {
    if (!userAnchor || older.previousAnchor !== userAnchor || newer.previousAnchor !== userAnchor) {
      return null;
    }
    const contentMarkdown = mergeWithOverlap(older.contentMarkdown, newer.contentMarkdown);
    if (!contentMarkdown) return null;
    return {
      ...older,
      contentMarkdown,
      proofCode: 'content_overlap_same_user_anchor',
      sourceOccurrenceIds: older.sourceOccurrenceIds.concat(newer.sourceOccurrenceIds)
    };
  }

  function assembleByOrderedAnchorInterval(older, newer) {
    const left = Array.from(older.orderedAnchorIds || []);
    const right = Array.from(newer.orderedAnchorIds || []);
    if (left.length < 2 || JSON.stringify(left) !== JSON.stringify(right)) return null;
    return {
      ...older,
      contentMarkdown: [older.contentMarkdown, newer.contentMarkdown]
        .filter(Boolean).join('\n\n'),
      proofCode: 'ordered_anchor_interval',
      sourceOccurrenceIds: older.sourceOccurrenceIds.concat(newer.sourceOccurrenceIds)
    };
  }

  function sequenceFingerprint(messages) {
    const source = JSON.stringify(messages.map(item => [item.role, item.contentMarkdown]));
    let hash = 0xcbf29ce484222325n;
    for (const character of source) {
      hash ^= BigInt(character.codePointAt(0));
      hash = BigInt.asUintN(64, hash * 0x100000001b3n);
    }
    return hash.toString(16).padStart(16, '0');
  }

  function reconcileFrozenEvidence(evidence = {}) {
    const occurrenceById = new Map(
      Array.from(evidence.occurrences || []).map(item => [item.occurrenceId, item])
    );
    const graph = buildIdentityGraph(evidence);
    if (graph.status !== 'ok') {
      return Object.freeze({
        status: 'alignment_ambiguous',
        logicalMessages: Object.freeze([]),
        exclusions: graph.exclusions,
        audit: Object.freeze({ logicalMessageCount: 0, assistantFragmentMergeCount: 0 }),
        sequenceHash: sequenceFingerprint([])
      });
    }
    const components = identityComponents(graph);
    if (components.status !== 'ok') {
      return Object.freeze({
        status: 'alignment_ambiguous',
        logicalMessages: Object.freeze([]),
        exclusions: graph.exclusions,
        audit: Object.freeze({
          logicalMessageCount: 0, assistantFragmentMergeCount: 0, uniquePath: false
        }),
        sequenceHash: sequenceFingerprint([])
      });
    }
    const logical = components.groups.map(group => (
      group.length > 1
        ? assembleIdentityComponent(group, graph, evidence.session?.captureDirection)
        : baseLogicalMessage(group[0])
    ));
    if (logical.some(item => !item)) {
      return Object.freeze({
        status: 'alignment_ambiguous',
        logicalMessages: Object.freeze([]),
        exclusions: graph.exclusions,
        audit: Object.freeze({
          logicalMessageCount: 0, assistantFragmentMergeCount: 0, uniquePath: false
        }),
        sequenceHash: sequenceFingerprint([])
      });
    }
    for (let index = 0; index < logical.length; index += 1) {
      const older = logical[index];
      if (older.role !== 'assistant' || older.conversationMessageId) continue;
      const targets = logical.slice(index + 1).filter(newer => (
        newer.role === 'assistant' &&
        !newer.conversationMessageId &&
        older.previousAnchor &&
        older.previousAnchor === newer.previousAnchor &&
        overlapSize(older.contentMarkdown, newer.contentMarkdown) > 0
      ));
      if (targets.length > 1) {
        return Object.freeze({
          status: 'alignment_ambiguous',
          logicalMessages: Object.freeze([]),
          exclusions: graph.exclusions,
          audit: Object.freeze({
            logicalMessageCount: 0, assistantFragmentMergeCount: 0, uniquePath: false
          }),
          sequenceHash: sequenceFingerprint([])
        });
      }
    }

    const assembled = [];
    for (let index = 0; index < logical.length; index += 1) {
      const current = logical[index];
      const next = logical[index + 1];
      if (current.role === 'assistant' && next?.role === 'assistant') {
        const overlap = assembleByContentOverlap(current, next, current.previousAnchor);
        const anchored = overlap || assembleByOrderedAnchorInterval(current, next);
        if (anchored) {
          assembled.push(anchored);
          index += 1;
          continue;
        }
      }
      assembled.push(current);
    }
    const cleaned = assembled.map(item => Object.freeze({
      role: item.role,
      contentMarkdown: item.contentMarkdown,
      proofCode: item.proofCode,
      sourceOccurrenceIds: Object.freeze(item.sourceOccurrenceIds.slice()),
      sourceMessageIds: Object.freeze(Array.from(new Set(
        item.sourceOccurrenceIds
          .map(id => occurrenceById.get(id)?.sourceMessageId)
          .filter(Boolean)
          .map(String)
      )).sort())
    }));
    const mergeCount = cleaned.filter(item => item.sourceOccurrenceIds.length > 1).length;
    const explicitSinglePath = cleaned.length === 1 && logical.length > 0;
    return Object.freeze({
      status: 'ok',
      logicalMessages: Object.freeze(cleaned),
      exclusions: graph.exclusions,
      audit: Object.freeze({
        logicalMessageCount: cleaned.length,
        assistantFragmentMergeCount: mergeCount,
        uniquePath: components.uniquePath || explicitSinglePath,
        stableViewportOverlapCount: graph.summary.stableViewportOverlapCount,
        viewportAlignment: graph.summary.viewportAlignment,
        topology: components.topology
      }),
      sequenceHash: sequenceFingerprint(cleaned)
    });
  }

  return Object.freeze({
    classifyIdentityEvidence,
    buildIdentityGraph,
    previewAnchorAlignment,
    topologicalOccurrences,
    assembleByStructuredMessageId,
    assembleByContentOverlap,
    assembleByOrderedAnchorInterval,
    reconcileFrozenEvidence
  });
});
