(function attachChatExportCore(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaChatExportCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createChatExportCore() {
  'use strict';

  const VALID_ROLES = new Set(['user', 'assistant', 'unknown']);

  function normalizeMarkdown(value) {
    const lines = String(value || '').replace(/\r\n?/g, '\n').split('\n');
    const normalized = [];
    let inFence = false;
    let blankRun = 0;

    for (const originalLine of lines) {
      const isFence = /^\s*```/.test(originalLine);
      const line = inFence ? originalLine : originalLine.replace(/[ \t]+$/g, '');

      if (isFence) {
        normalized.push(line);
        inFence = !inFence;
        blankRun = 0;
        continue;
      }

      if (inFence) {
        normalized.push(line);
        continue;
      }

      if (line === '') {
        blankRun += 1;
        if (blankRun <= 2) normalized.push('');
      } else {
        blankRun = 0;
        normalized.push(line);
      }
    }

    while (normalized[0] === '') normalized.shift();
    while (normalized[normalized.length - 1] === '') normalized.pop();
    return normalized.join('\n');
  }

  function splitMarkdownUnits(value) {
    const markdown = normalizeMarkdown(value);
    if (!markdown) return [];
    const lines = markdown.split('\n');
    const units = [];
    let buffer = [];
    let inFence = false;

    function flush() {
      const unit = normalizeMarkdown(buffer.join('\n'));
      if (unit) units.push(unit);
      buffer = [];
    }

    lines.forEach(line => {
      const fence = /^\s*```/.test(line);
      if (inFence) {
        buffer.push(line);
        if (fence) {
          inFence = false;
          flush();
        }
        return;
      }
      if (fence) {
        flush();
        buffer.push(line);
        inFence = true;
        return;
      }
      if (line === '') {
        flush();
        return;
      }
      if (/^(?:#{1,6}\s|[-*+]\s|\d+\.\s|>\s)/.test(line)) {
        flush();
        units.push(normalizeMarkdown(line));
        return;
      }
      if (/^\|.*\|$/.test(line)) {
        if (buffer.length > 0 && !buffer.every(item => /^\|.*\|$/.test(item))) flush();
        buffer.push(line);
        return;
      }
      if (buffer.length > 0 && buffer.every(item => /^\|.*\|$/.test(item))) flush();
      buffer.push(line);
    });
    flush();
    return units;
  }

  function createContentUnits(markdown) {
    return splitMarkdownUnits(markdown).map(unit => ({
      hash: hashString(unit),
      markdown: unit
    }));
  }

  function unitSeparator(left, right) {
    if (/^(?:[-*+]\s|\d+\.\s)/.test(left.markdown) &&
        /^(?:[-*+]\s|\d+\.\s)/.test(right.markdown)) return '\n';
    if (/^\|.*\|$/m.test(left.markdown) && /^\|.*\|$/m.test(right.markdown)) return '\n';
    return '\n\n';
  }

  function joinContentUnits(units) {
    const list = Array.isArray(units) ? units : [];
    return normalizeMarkdown(list.reduce((output, unit, index) => {
      if (index === 0) return unit.markdown;
      return `${output}${unitSeparator(list[index - 1], unit)}${unit.markdown}`;
    }, ''));
  }

  function longestUnitOverlap(olderUnits, newerUnits) {
    const older = Array.isArray(olderUnits) ? olderUnits : [];
    const newer = Array.isArray(newerUnits) ? newerUnits : [];
    const maximum = Math.min(older.length, newer.length);
    for (let size = maximum; size >= 1; size -= 1) {
      const matches = older.slice(older.length - size).every((unit, index) => (
        unit.hash === newer[index].hash
      ));
      if (matches) return size;
    }
    return 0;
  }

  function longestTextOverlap(olderText, newerText, minimum = 24) {
    const older = normalizeMarkdown(olderText);
    const newer = normalizeMarkdown(newerText);
    const maximum = Math.min(older.length, newer.length);
    for (let size = maximum; size >= minimum; size -= 1) {
      if (older.slice(older.length - size) === newer.slice(0, size)) return size;
    }
    return 0;
  }

  function hashString(value) {
    let hash = 0x811c9dc5;
    const input = String(value || '');
    for (let index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function createMessage(input) {
    const role = VALID_ROLES.has(input?.role) ? input.role : 'unknown';
    const contentMarkdown = normalizeMarkdown(input?.contentMarkdown);
    const sourceId = input?.sourceId == null || input.sourceId === ''
      ? null
      : String(input.sourceId);
    const structuralSignature = String(input?.structuralSignature || '');
    const fragmentProtocol = input?.fragmentProtocol === 1 ? 1 : 0;
    const contentUnits = fragmentProtocol === 1
      ? (Array.isArray(input.contentUnits) && input.contentUnits.length > 0
        ? input.contentUnits.map(unit => ({
          hash: String(unit.hash || hashString(unit.markdown || '')),
          markdown: normalizeMarkdown(unit.markdown || '')
        })).filter(unit => unit.markdown)
        : createContentUnits(contentMarkdown))
      : [];

    return {
      role,
      sourceId,
      contentMarkdown,
      contentHash: hashString(contentMarkdown),
      structuralSignature,
      batchIndex: Number.isInteger(input?.batchIndex) ? input.batchIndex : 0,
      positionInBatch: Number.isInteger(input?.positionInBatch) ? input.positionInBatch : 0,
      contentUnits,
      fragmentProtocol,
      anchorUserToken: input?.anchorUserToken ? String(input.anchorUserToken) : null,
      continuationAtStart: Boolean(input?.continuationAtStart),
      continuationAtEnd: Boolean(input?.continuationAtEnd)
    };
  }

  function safeCharacterFallback(older, newer) {
    const olderLast = older.contentUnits?.[older.contentUnits.length - 1]?.markdown || '';
    const newerFirst = newer.contentUnits?.[0]?.markdown || '';
    if (olderLast.includes('```') || newerFirst.includes('```')) return 0;
    return longestTextOverlap(older.contentMarkdown, newer.contentMarkdown, 24);
  }

  function mergeAssistantContent(olderMessage, newerMessage, options = {}) {
    if (olderMessage?.role !== 'assistant' || newerMessage?.role !== 'assistant') return null;
    if (olderMessage.fragmentProtocol !== 1 || newerMessage.fragmentProtocol !== 1) return null;
    const olderAnchor = olderMessage.anchorUserToken;
    const newerAnchor = newerMessage.anchorUserToken;
    if (olderAnchor && newerAnchor && olderAnchor !== newerAnchor) return null;

    const unitOverlap = longestUnitOverlap(olderMessage.contentUnits, newerMessage.contentUnits);
    const textOverlap = unitOverlap === 0 ? safeCharacterFallback(olderMessage, newerMessage) : 0;
    if (options.requireOverlap && unitOverlap === 0 && textOverlap === 0) return null;

    let contentUnits;
    let contentMarkdown;
    if (unitOverlap > 0) {
      contentUnits = olderMessage.contentUnits.concat(newerMessage.contentUnits.slice(unitOverlap));
      contentMarkdown = joinContentUnits(contentUnits);
    } else if (textOverlap > 0) {
      contentMarkdown = normalizeMarkdown(
        olderMessage.contentMarkdown + newerMessage.contentMarkdown.slice(textOverlap)
      );
      contentUnits = createContentUnits(contentMarkdown);
    } else {
      contentUnits = olderMessage.contentUnits.concat(newerMessage.contentUnits);
      contentMarkdown = joinContentUnits(contentUnits);
    }

    return createMessage({
      role: 'assistant',
      sourceId: olderMessage.sourceId || newerMessage.sourceId,
      contentMarkdown,
      contentUnits,
      fragmentProtocol: 1,
      anchorUserToken: olderAnchor || newerAnchor,
      continuationAtStart: olderMessage.continuationAtStart,
      continuationAtEnd: newerMessage.continuationAtEnd,
      structuralSignature: 'assistant-fragment-aggregate',
      batchIndex: Math.min(olderMessage.batchIndex, newerMessage.batchIndex),
      positionInBatch: Math.min(olderMessage.positionInBatch, newerMessage.positionInBatch)
    });
  }

  function collapseAssistantRuns(messages) {
    const source = Array.isArray(messages) ? messages : [];
    const collapsed = [];
    let anchorUserToken = null;
    source.forEach(message => {
      if (message.role === 'user') {
        collapsed.push(message);
        anchorUserToken = logicalMessageToken(message);
        return;
      }
      if (message.role !== 'assistant') {
        collapsed.push(message);
        return;
      }
      const current = createMessage({
        ...message,
        anchorUserToken: message.anchorUserToken || anchorUserToken,
        continuationAtStart: false,
        continuationAtEnd: false
      });
      const previous = collapsed[collapsed.length - 1];
      if (previous?.role === 'assistant') {
        const merged = mergeAssistantContent(previous, current, {
          requireOverlap: false
        });
        if (merged) {
          collapsed[collapsed.length - 1] = merged;
        } else {
          collapsed.push(current);
        }
      } else {
        collapsed.push(current);
      }
    });
    return collapsed.map((message, index) => createMessage({
      ...message,
      positionInBatch: index,
      continuationAtStart: message.role === 'assistant' && index === 0,
      continuationAtEnd: message.role === 'assistant' && index === collapsed.length - 1
    }));
  }

  function fallbackToken(message) {
    return [message.role, message.contentHash, message.structuralSignature || ''].join(':');
  }

  function messageToken(message) {
    if (message?.sourceId) return `id:${message.sourceId}`;
    return `fallback:${fallbackToken(message || {})}`;
  }

  function logicalMessageToken(message) {
    return `logical:${message?.role || 'unknown'}:${message?.contentHash || ''}`;
  }

  function isSameLogicalMessage(left, right) {
    if (!left || !right) return false;
    if (left.role !== right.role) return false;
    return left.contentHash === right.contentHash;
  }

  function mergeOlderBatch(existingMessages, olderBatch) {
    const existing = Array.isArray(existingMessages) ? existingMessages.slice() : [];
    const older = Array.isArray(olderBatch) ? olderBatch.slice() : [];

    if (existing.length === 0) {
      return { messages: older, overlap: 0, gap: false };
    }
    if (older.length === 0) {
      return { messages: existing, overlap: 0, gap: false };
    }

    const maximum = Math.min(existing.length, older.length);
    for (let overlap = maximum; overlap >= 1; overlap -= 1) {
      let matches = true;
      for (let offset = 0; offset < overlap; offset += 1) {
        const olderMessage = older[older.length - overlap + offset];
        const existingMessage = existing[offset];
        if (!isSameLogicalMessage(olderMessage, existingMessage)) {
          matches = false;
          break;
        }
      }
      if (matches) {
        return {
          messages: older.slice(0, older.length - overlap).concat(existing),
          overlap,
          gap: false
        };
      }
    }

    const olderBoundary = older[older.length - 1];
    const existingBoundary = existing[0];
    if (
      olderBoundary?.role === 'assistant' &&
      existingBoundary?.role === 'assistant' &&
      olderBoundary.continuationAtEnd &&
      existingBoundary.continuationAtStart
    ) {
      const unitOverlap = longestUnitOverlap(
        olderBoundary.contentUnits,
        existingBoundary.contentUnits
      );
      const textOverlap = unitOverlap === 0
        ? safeCharacterFallback(olderBoundary, existingBoundary)
        : 0;
      const mergedBoundary = mergeAssistantContent(olderBoundary, existingBoundary, {
        requireOverlap: true
      });
      if (mergedBoundary) {
        return {
          messages: older.slice(0, -1).concat(mergedBoundary, existing.slice(1)),
          overlap: 0,
          gap: false,
          assistantContinuation: true,
          unitOverlap,
          textOverlap
        };
      }
    }

    return {
      messages: existing,
      overlap: 0,
      gap: true,
      assistantContinuation: false,
      unitOverlap: 0,
      textOverlap: 0
    };
  }

  function sequenceHash(messages) {
    return hashString((messages || []).map(logicalMessageToken).join('\n'));
  }

  function batchStabilitySignature(state = {}) {
    const messages = Array.isArray(state.messages) ? state.messages : [];
    const oldest = state.oldest || (messages[0] ? logicalMessageToken(messages[0]) : '');
    const scrollTop = Math.round(Number(state.scrollTop || 0) * 100) / 100;
    return [
      oldest,
      sequenceHash(messages),
      scrollTop,
      Number(state.scrollHeight || 0),
      Number(state.clientHeight || 0)
    ].join('|');
  }

  function hasAssistantFragmentProtocol(messages) {
    return (messages || []).every(message => (
      message.role !== 'assistant' || message.fragmentProtocol === 1
    ));
  }

  function assistantBoundaryDiagnostics(olderBatch, existingMessages) {
    const olderBoundary = olderBatch?.[olderBatch.length - 1];
    const existingBoundary = existingMessages?.[0];
    const unitOverlap = olderBoundary?.role === 'assistant' && existingBoundary?.role === 'assistant'
      ? longestUnitOverlap(olderBoundary.contentUnits, existingBoundary.contentUnits)
      : 0;
    const textOverlap = unitOverlap === 0 &&
      olderBoundary?.role === 'assistant' && existingBoundary?.role === 'assistant'
      ? safeCharacterFallback(olderBoundary, existingBoundary)
      : 0;
    return {
      olderBoundaryRole: olderBoundary?.role || 'missing',
      existingBoundaryRole: existingBoundary?.role || 'missing',
      olderUnitCount: olderBoundary?.contentUnits?.length || 0,
      existingUnitCount: existingBoundary?.contentUnits?.length || 0,
      unitOverlap,
      textOverlap
    };
  }

  function canResumeFromCheckpoint(checkpointMessages, visibleBatch, options = {}) {
    if (!Array.isArray(checkpointMessages) || checkpointMessages.length === 0) return false;
    if (!Array.isArray(visibleBatch) || visibleBatch.length === 0) return false;
    if (options.requireAssistantFragmentProtocol &&
        (!hasAssistantFragmentProtocol(checkpointMessages) ||
         !hasAssistantFragmentProtocol(visibleBatch))) return false;
    return mergeOlderBatch(checkpointMessages, visibleBatch).gap === false;
  }

  function hasCollectionProgress(before = {}, after = {}) {
    if (after.oldest && before.oldest && after.oldest !== before.oldest) return true;
    if (Number(after.scrollTop) < Number(before.scrollTop) - 1) return true;
    return Number(after.scrollHeight) !== Number(before.scrollHeight);
  }

  function bridgeScrollAttempts(anchorTop, failedStep, minimumStep = 1) {
    const anchor = Math.max(0, Math.floor(Number(anchorTop) || 0));
    let step = Math.max(0, Math.floor(Number(failedStep) || 0));
    const configuredMinimum = Math.max(1, Math.floor(Number(minimumStep) || 1));
    const effectiveMinimum = anchor > 1
      ? Math.min(configuredMinimum, Math.max(1, Math.floor(anchor / 2)))
      : configuredMinimum;
    const failedTarget = Math.max(0, anchor - step);
    const seenTargets = new Set([failedTarget]);
    const attempts = [];

    while (step > effectiveMinimum) {
      const nextStep = Math.max(effectiveMinimum, Math.floor(step / 2));
      if (nextStep >= step) break;
      const targetTop = Math.max(0, anchor - nextStep);
      if (!seenTargets.has(targetTop)) {
        attempts.push({ scrollStep: nextStep, targetTop });
        seenTargets.add(targetTop);
      }
      step = nextStep;
    }
    return attempts;
  }

  function nextAdaptiveScrollStep(acceptedStep, preferredStep) {
    const accepted = Math.max(1, Math.floor(Number(acceptedStep) || 1));
    const preferred = Math.max(1, Math.floor(Number(preferredStep) || 1));
    return Math.min(preferred, accepted * 2);
  }

  async function resolveBatchGap(options = {}) {
    const attempts = bridgeScrollAttempts(
      options.anchorTop,
      options.failedStep,
      options.minimumStep
    );
    let batch = options.initialBatch || null;
    let merge = options.initialMerge || { gap: true };
    const sampledAttempts = [];

    for (const attempt of attempts) {
      batch = await options.sampleAt(attempt);
      merge = options.mergeBatch(batch);
      sampledAttempts.push(attempt);
      if (!merge?.gap) {
        return {
          resolved: true,
          acceptedStep: attempt.scrollStep,
          batch,
          merge,
          attempts: sampledAttempts
        };
      }
    }

    return {
      resolved: false,
      acceptedStep: null,
      batch,
      merge,
      attempts: sampledAttempts
    };
  }

  function pixelSnapshotToken(snapshot) {
    const messages = Array.isArray(snapshot?.messages) ? snapshot.messages : [];
    return hashString(messages.map(message => [
      message?.sourceId || '',
      message?.role || '',
      message?.contentHash || hashString(message?.contentMarkdown || ''),
      Number(message?.fragmentProtocol || 0)
    ].join(':')).join('\n'));
  }

  function snapshotSourceIds(snapshot) {
    return (Array.isArray(snapshot?.messages) ? snapshot.messages : [])
      .map(message => message?.sourceId ? String(message.sourceId) : '');
  }

  function samePixelGeometry(snapshots) {
    if (snapshots.length === 0) return false;
    const first = snapshots[0];
    return snapshots.every(snapshot => (
      String(snapshot?.url || '') === String(first?.url || '') &&
      Number(snapshot?.scrollHeight) === Number(first?.scrollHeight) &&
      Number(snapshot?.clientHeight) === Number(first?.clientHeight)
    ));
  }

  function hasOneWayStability(snapshot) {
    const stability = snapshot?.stability || {};
    return Number(stability.stableSamples || 0) >= 3 &&
      String(stability.logicalSequenceHash || '') === sequenceHash(snapshot?.messages || []) &&
      Number(stability.scrollTop) === Number(snapshot?.scrollTop) &&
      Number(stability.scrollHeight) === Number(snapshot?.scrollHeight) &&
      Number(stability.clientHeight) === Number(snapshot?.clientHeight);
  }

  function classifySourceIdCollisions(olderMessages, existingMessages) {
    const occurrences = messages => {
      const map = new Map();
      messages.forEach((message, index) => {
        if (!message?.sourceId) return;
        const id = String(message.sourceId);
        if (!map.has(id)) map.set(id, []);
        map.get(id).push({ index, message });
      });
      return map;
    };
    const olderMap = occurrences(olderMessages);
    const existingMap = occurrences(existingMessages);
    const verifiedAnchors = [];
    const reusedSourceIds = new Set();
    const ambiguousSourceIds = new Set();
    const rekeyOlderIndexes = new Set();
    const rekeyExistingIndexes = new Set();

    olderMap.forEach((olderItems, id) => {
      const existingItems = existingMap.get(id);
      if (!existingItems) return;
      if (olderItems.length !== 1) {
        ambiguousSourceIds.add(id);
        return;
      }
      const olderItem = olderItems[0];
      const matchingExistingItems = existingItems.filter(existingItem => (
        olderItem.message.role === existingItem.message.role &&
        olderItem.message.contentHash === existingItem.message.contentHash
      ));
      if (matchingExistingItems.length > 1) {
        ambiguousSourceIds.add(id);
        return;
      }
      if (matchingExistingItems.length === 1) {
        const existingItem = matchingExistingItems[0];
        verifiedAnchors.push({
          sourceId: id,
          olderIndex: olderItem.index,
          existingIndex: existingItem.index
        });
        existingItems.forEach(item => {
          if (item.index === existingItem.index) return;
          reusedSourceIds.add(id);
          rekeyExistingIndexes.add(item.index);
        });
      } else {
        reusedSourceIds.add(id);
        rekeyOlderIndexes.add(olderItem.index);
        existingItems.forEach(item => rekeyExistingIndexes.add(item.index));
      }
    });

    verifiedAnchors.sort((left, right) => left.olderIndex - right.olderIndex);
    const anchorOrderConflict = verifiedAnchors.some((anchor, index) => (
      index > 0 && anchor.existingIndex <= verifiedAnchors[index - 1].existingIndex
    ));
    return {
      verifiedAnchors,
      reusedSourceIds,
      ambiguousSourceIds,
      anchorOrderConflict,
      rekeyOlderIndexes,
      rekeyExistingIndexes
    };
  }

  function rekeyMessagesAtIndexes(messages, indexes, side) {
    return messages.map((message, index) => {
      if (!indexes.has(index)) return message;
      return createMessage({
        ...message,
        sourceId: `virtual:${hashString([
          message.sourceId,
          message.role,
          message.contentHash,
          side,
          index
        ].join(':'))}`,
        structuralSignature: [
          message.structuralSignature,
          'rekeyed-virtual-source-id'
        ].filter(Boolean).join('|')
      });
    });
  }

  function mergeAnchorSegments(olderSegment, existingSegment) {
    if (olderSegment.length === 0) return existingSegment.slice();
    if (existingSegment.length === 0) return olderSegment.slice();
    const sameSequence = olderSegment.length === existingSegment.length &&
      olderSegment.every((message, index) => (
        isSameLogicalMessage(message, existingSegment[index])
      ));
    if (sameSequence) return existingSegment.slice();
    if (!olderSegment.every(message => message.role === 'assistant')) return null;
    return collapseAssistantRuns(olderSegment.concat(existingSegment));
  }

  function mergeByVerifiedAnchors(olderMessages, existingMessages, anchors) {
    if (anchors.length === 0) return { messages: olderMessages.concat(existingMessages) };
    if (anchors[0].existingIndex !== 0) return { reason: 'anchor_not_at_existing_prefix' };

    const merged = olderMessages.slice(0, anchors[0].olderIndex);
    for (let index = 0; index < anchors.length; index += 1) {
      const anchor = anchors[index];
      const nextAnchor = anchors[index + 1] || null;
      merged.push(existingMessages[anchor.existingIndex]);
      const olderSegment = olderMessages.slice(
        anchor.olderIndex + 1,
        nextAnchor ? nextAnchor.olderIndex : olderMessages.length
      );
      const existingSegment = existingMessages.slice(
        anchor.existingIndex + 1,
        nextAnchor ? nextAnchor.existingIndex : existingMessages.length
      );
      const mergedSegment = mergeAnchorSegments(olderSegment, existingSegment);
      if (!mergedSegment) return { reason: 'anchor_segment_ambiguous' };
      merged.push(...mergedSegment);
    }
    return { messages: collapseAssistantRuns(merged) };
  }

  function certifyOneWayPixelBoundary(options = {}) {
    const existing = Array.isArray(options.existingMessages)
      ? options.existingMessages.slice()
      : [];
    const older = options.olderSnapshot || {};
    const newer = options.newerSnapshot || {};
    const olderTop = Number(older.scrollTop);
    const newerTop = Number(newer.scrollTop);
    const positionDelta = newerTop - olderTop;
    let classificationSummary = null;
    const rejected = reason => ({
      certified: false,
      reason,
      messages: existing,
      ...(classificationSummary ? { classification: classificationSummary } : {})
    });

    if (!Number.isFinite(positionDelta) || positionDelta <= 0 || positionDelta > 1.01) {
      return rejected('positions_not_adjacent');
    }
    if (!Array.isArray(older.messages) || older.messages.length === 0 ||
        !Array.isArray(newer.messages) || newer.messages.length === 0 ||
        existing.length === 0) {
      return rejected('empty_snapshot');
    }

    if (!hasOneWayStability(newer)) {
      return rejected('unstable_newer_snapshot');
    }
    if (!hasOneWayStability(older)) {
      return rejected('unstable_older_snapshot');
    }

    const snapshots = [older, newer];
    if (!samePixelGeometry(snapshots)) {
      return rejected('geometry_changed');
    }
    if (snapshots.some(snapshot => (
      Array.isArray(snapshot.diagnostics) && snapshot.diagnostics.length > 0
    ))) {
      return rejected('diagnostics_present');
    }

    const olderIds = snapshotSourceIds(older);
    const newerIds = snapshotSourceIds(newer);
    const existingIds = existing.map(message => message?.sourceId ? String(message.sourceId) : '');
    if ([...olderIds, ...newerIds, ...existingIds].some(id => !id)) {
      return rejected('missing_source_id');
    }
    if (new Set(olderIds).size !== olderIds.length ||
        new Set(newerIds).size !== newerIds.length) {
      return rejected('duplicate_source_id');
    }
    const classification = classifySourceIdCollisions(older.messages, existing);
    classificationSummary = {
      verifiedAnchorCount: classification.verifiedAnchors.length,
      reusedSourceIdCount: classification.reusedSourceIds.size
    };
    if (classification.ambiguousSourceIds.size > 0) {
      return rejected('ambiguous_source_id_collision');
    }
    if (classification.anchorOrderConflict) return rejected('anchor_order_conflict');

    const olderBoundary = older.messages[older.messages.length - 1];
    const newerBoundary = newer.messages[0];
    if (!['user', 'assistant'].includes(olderBoundary?.role) ||
        !['user', 'assistant'].includes(newerBoundary?.role) ||
        olderBoundary.role === newerBoundary.role) {
      return rejected('boundary_roles_not_alternating');
    }
    if (mergeOlderBatch(existing, newer.messages).gap) {
      return rejected('newer_anchor_not_connected');
    }
    if (!mergeOlderBatch(existing, older.messages).gap) {
      return rejected('message_overlap_present');
    }

    const rekeyedOlder = rekeyMessagesAtIndexes(
      older.messages,
      classification.rekeyOlderIndexes,
      'older'
    );
    const rekeyedExisting = rekeyMessagesAtIndexes(
      existing,
      classification.rekeyExistingIndexes,
      'existing'
    );
    const anchorMerge = mergeByVerifiedAnchors(
      rekeyedOlder,
      rekeyedExisting,
      classification.verifiedAnchors
    );
    if (!anchorMerge.messages) return rejected(anchorMerge.reason);

    return {
      certified: true,
      reason: 'certified',
      messages: anchorMerge.messages,
      classification: classificationSummary,
      certificate: {
        protocol: 1,
        olderTop,
        newerTop,
        olderSequenceHash: pixelSnapshotToken(older),
        newerSequenceHash: pixelSnapshotToken(newer)
      }
    };
  }

  function countRoles(messages) {
    const list = Array.isArray(messages) ? messages : [];
    return {
      total: list.length,
      user: list.filter(message => message.role === 'user').length,
      assistant: list.filter(message => message.role === 'assistant').length,
      unknown: list.filter(message => message.role === 'unknown').length
    };
  }

  function nextRoleDiscoveryState(state = {}, batchMessages = [], madeProgress = false) {
    const counts = countRoles(batchMessages);
    const previous = Number(state.progressingUserOnlyBatches || 0);
    const progressingUserOnly = madeProgress && counts.user > 0 && counts.assistant === 0;
    const progressingUserOnlyBatches = counts.assistant > 0
      ? 0
      : progressingUserOnly ? previous + 1 : previous;
    return {
      progressingUserOnlyBatches,
      shouldStop: progressingUserOnlyBatches >= 3
    };
  }

  function validateSequence(messages, context = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const gaps = Array.isArray(context.gaps) ? context.gaps : [];
    const roleCounts = countRoles(list);
    const counts = {
      ...roleCounts,
      userCharacters: list
        .filter(message => message.role === 'user')
        .reduce((sum, message) => sum + message.contentMarkdown.length, 0),
      assistantCharacters: list
        .filter(message => message.role === 'assistant')
        .reduce((sum, message) => sum + message.contentMarkdown.length, 0),
      characters: list.reduce((sum, message) => sum + message.contentMarkdown.length, 0)
    };
    const blockingErrors = [];
    const warnings = [];

    if (list.length === 0) blockingErrors.push('empty_sequence');
    if (!context.confirmedTop) blockingErrors.push('top_unconfirmed');
    if (!context.confirmedBottom) blockingErrors.push('bottom_unconfirmed');
    if (gaps.length > 0) blockingErrors.push('batch_gap');
    if (counts.unknown > 0) blockingErrors.push('unknown_role');
    if (context.requireBothRoles && counts.user === 0) {
      blockingErrors.push('missing_user_messages');
    }
    if (context.requireBothRoles && counts.assistant === 0) {
      blockingErrors.push('missing_assistant_messages');
    }
    if (
      context.requireBothRoles &&
      counts.total >= 20 &&
      counts.user > 0 &&
      counts.assistant > 0 &&
      Math.max(counts.user, counts.assistant) / Math.min(counts.user, counts.assistant) >= 10
    ) {
      blockingErrors.push('role_count_imbalance');
    }

    for (let index = 1; index < list.length; index += 1) {
      const previous = list[index - 1];
      const current = list[index];
      if (
        previous.role === current.role &&
        previous.contentHash === current.contentHash &&
        previous.structuralSignature === current.structuralSignature
      ) {
        warnings.push({ code: 'adjacent_duplicate', indexes: [index - 1, index] });
      }
    }

    return {
      ok: blockingErrors.length === 0,
      blockingErrors,
      warnings,
      gaps: gaps.slice(),
      confirmedTop: Boolean(context.confirmedTop),
      confirmedBottom: Boolean(context.confirmedBottom),
      counts,
      sequenceHash: sequenceHash(list)
    };
  }

  function yamlString(value) {
    return JSON.stringify(String(value || ''));
  }

  function serializeMarkdown(messages, metadata = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const validation = metadata.validation || validateSequence(list, {
      confirmedTop: true,
      confirmedBottom: true,
      gaps: []
    });

    if (!validation.ok) {
      throw new Error(`Chat validation failed: ${validation.blockingErrors.join(', ')}`);
    }

    const createdAt = metadata.createdAt || new Date().toISOString();
    const title = String(metadata.title || 'AI对话记录');
    const parts = [
      '---',
      `created: ${yamlString(createdAt)}`,
      'type: ai-chat-export',
      `source_url: ${yamlString(metadata.sourceUrl || '')}`,
      `source_title: ${yamlString(metadata.sourceTitle || '')}`,
      `message_count: ${validation.counts.total}`,
      `user_message_count: ${validation.counts.user}`,
      `assistant_message_count: ${validation.counts.assistant}`,
      `user_character_count: ${validation.counts.userCharacters}`,
      `assistant_character_count: ${validation.counts.assistantCharacters}`,
      `character_count: ${validation.counts.characters}`,
      `pixel_boundary_certificates: ${Math.max(
        0,
        Math.floor(Number(metadata.pixelBoundaryCertificates || 0))
      )}`,
      'validation_status: passed',
      `sequence_hash: ${yamlString(validation.sequenceHash)}`,
      '---',
      '',
      `# ${title}`,
      '',
      `> 从 [${metadata.sourceTitle || metadata.sourceUrl || '豆包'}](${metadata.sourceUrl || ''}) 导出`,
      `> 导出时间：${createdAt}`,
      ''
    ];

    list.forEach((message, index) => {
      const number = String(index + 1).padStart(4, '0');
      const label = message.role === 'user' ? '我' : '豆包';
      parts.push(`## 第 ${number} 条 · ${label}`, '', message.contentMarkdown, '');
      if (index < list.length - 1) parts.push('---', '');
    });

    return `${parts.join('\n').trim()}\n`;
  }

  return {
    normalizeMarkdown,
    splitMarkdownUnits,
    createContentUnits,
    joinContentUnits,
    longestUnitOverlap,
    longestTextOverlap,
    hashString,
    createMessage,
    mergeAssistantContent,
    collapseAssistantRuns,
    messageToken,
    logicalMessageToken,
    mergeOlderBatch,
    canResumeFromCheckpoint,
    hasAssistantFragmentProtocol,
    assistantBoundaryDiagnostics,
    hasCollectionProgress,
    bridgeScrollAttempts,
    nextAdaptiveScrollStep,
    resolveBatchGap,
    certifyOneWayPixelBoundary,
    countRoles,
    nextRoleDiscoveryState,
    validateSequence,
    sequenceHash,
    batchStabilitySignature,
    serializeMarkdown
  };
});
