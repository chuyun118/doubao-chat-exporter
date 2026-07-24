(function attachSegmentBoundaryCore(root, factory) {
  const turnCore = root.ColaSegmentTurnCore || (
    typeof module !== 'undefined' && module.exports
      ? require('./segment-turn-core.js')
      : null
  );
  const api = factory(turnCore);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaSegmentBoundaryCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this,
  function createSegmentBoundaryCore(TurnCore) {
    'use strict';

    if (!TurnCore) throw new Error('segment_turn_core_unavailable');

    const TARGET_OVERLAP_TURNS = 5;
    const MINIMUM_OVERLAP_TURNS = 3;

    function normalizeContent(value) {
      return String(value || '').replace(/\r\n?/g, '\n').trim();
    }

    function sourceIds(message = {}) {
      return Array.from(new Set(
        Array.from(message.sourceMessageIds || [], value => String(value || '')).filter(Boolean)
      )).sort();
    }

    function messageMatches(left = {}, right = {}) {
      if (left.role !== right.role) return false;
      if (normalizeContent(left.contentMarkdown) !== normalizeContent(right.contentMarkdown)) {
        return false;
      }
      const leftIds = sourceIds(left);
      const rightIds = sourceIds(right);
      if (!leftIds.length || !rightIds.length) return true;
      const rightSet = new Set(rightIds);
      return leftIds.some(id => rightSet.has(id));
    }

    function turnMatches(left = {}, right = {}) {
      return messageMatches(left.user, right.user) &&
        messageMatches(left.assistant, right.assistant);
    }

    function sequenceMatches(values, start, pattern) {
      return pattern.every((turn, index) => turnMatches(values[start + index], turn));
    }

    function matchingPositions(values, pattern) {
      const result = [];
      for (let index = 0; index + pattern.length <= values.length; index += 1) {
        if (sequenceMatches(values, index, pattern)) result.push(index);
      }
      return result;
    }

    function failure(reasonCode, values = {}) {
      return Object.freeze({
        status: 'unproven',
        reasonCode,
        overlapTurnCount: Number(values.overlapTurnCount || 0)
      });
    }

    function createBoundary(turns = [], side = 'oldest', targetCount = TARGET_OVERLAP_TURNS) {
      const selected = Array.from(turns || []);
      const count = Math.max(0, Math.floor(Number(targetCount || 0)));
      if (!['oldest', 'newest'].includes(side)) throw new Error('invalid_boundary_side');
      const boundaryTurns = side === 'oldest'
        ? selected.slice(0, count)
        : selected.slice(Math.max(0, selected.length - count));
      return Object.freeze({
        side,
        turns: Object.freeze(boundaryTurns),
        fingerprints: Object.freeze(boundaryTurns.map(TurnCore.turnFingerprint))
      });
    }

    function matchBoundary(newerSegment = {}, olderSegment = {}, options = {}) {
      const minimum = Math.max(1, Math.floor(Number(
        options.minimumOverlapTurns || MINIMUM_OVERLAP_TURNS
      )));
      const target = Math.max(minimum, Math.floor(Number(
        options.targetOverlapTurns || TARGET_OVERLAP_TURNS
      )));
      const olderTurns = Array.from(olderSegment.turns || []);
      const newerTurns = Array.from(newerSegment.turns || []);
      const maximum = Math.min(target, olderTurns.length, newerTurns.length);
      for (let size = maximum; size >= minimum; size -= 1) {
        const olderStartIndex = olderTurns.length - size;
        const pattern = olderTurns.slice(olderStartIndex);
        if (!sequenceMatches(newerTurns, 0, pattern)) continue;
        const olderPositions = matchingPositions(olderTurns, pattern);
        const newerPositions = matchingPositions(newerTurns, pattern);
        if (olderPositions.length !== 1 || newerPositions.length !== 1) {
          return failure('multiple_overlap_paths', { overlapTurnCount: size });
        }
        return Object.freeze({
          status: 'verified',
          reasonCode: null,
          overlapTurnCount: size,
          olderStartIndex,
          newerStartIndex: 0
        });
      }
      return failure('insufficient_contiguous_overlap');
    }

    function matchVisibleBoundary(expectedBoundary = {}, visibleTurns = [], options = {}) {
      const expected = Array.from(expectedBoundary.turns || []);
      const visible = Array.from(visibleTurns || []);
      const minimum = Math.max(1, Math.floor(Number(
        options.minimumOverlapTurns || MINIMUM_OVERLAP_TURNS
      )));
      const maximum = Math.min(expected.length, visible.length);
      for (let size = maximum; size >= minimum; size -= 1) {
        const candidates = [];
        for (let expectedStartIndex = 0;
          expectedStartIndex + size <= expected.length;
          expectedStartIndex += 1) {
          const pattern = expected.slice(expectedStartIndex, expectedStartIndex + size);
          matchingPositions(visible, pattern).forEach(visibleStartIndex => candidates.push({
            expectedStartIndex, visibleStartIndex, pattern
          }));
        }
        if (candidates.length > 1) {
          return failure('multiple_overlap_paths', { overlapTurnCount: size });
        }
        if (candidates.length === 1) {
          return Object.freeze({
            status: 'verified',
            reasonCode: null,
            overlapTurnCount: size,
            expectedStartIndex: candidates[0].expectedStartIndex,
            visibleStartIndex: candidates[0].visibleStartIndex
          });
        }
      }
      return failure('insufficient_contiguous_overlap');
    }

    function sequenceHash(turns = []) {
      const source = JSON.stringify(Array.from(turns || [], turn => (
        TurnCore.turnFingerprint(turn)
      )));
      let hash = 0xcbf29ce484222325n;
      for (const character of source) {
        hash ^= BigInt(character.codePointAt(0));
        hash = BigInt.asUintN(64, hash * 0x100000001b3n);
      }
      return hash.toString(16).padStart(16, '0');
    }

    function mergeSegments(segments = []) {
      const ordered = Array.from(segments || []);
      if (!ordered.length) return Object.freeze({
        status: 'verified', turns: Object.freeze([]), joins: Object.freeze([]),
        sequenceHash: sequenceHash([])
      });
      let merged = Array.from(ordered[0].turns || []);
      const joins = [];
      for (let index = 1; index < ordered.length; index += 1) {
        const older = ordered[index - 1];
        const newer = ordered[index];
        const proof = matchBoundary(newer, older);
        if (proof.status !== 'verified') {
          return Object.freeze({
            status: 'unproven',
            reasonCode: proof.reasonCode,
            failedJoinIndex: index - 1,
            turns: Object.freeze(merged),
            joins: Object.freeze(joins)
          });
        }
        merged = merged.concat(Array.from(newer.turns || []).slice(proof.overlapTurnCount));
        joins.push(Object.freeze({
          olderSegmentId: String(older.segmentId || ''),
          newerSegmentId: String(newer.segmentId || ''),
          ...proof
        }));
      }
      return Object.freeze({
        status: 'verified',
        reasonCode: null,
        turns: Object.freeze(merged),
        joins: Object.freeze(joins),
        sequenceHash: sequenceHash(merged)
      });
    }

    return Object.freeze({
      TARGET_OVERLAP_TURNS,
      MINIMUM_OVERLAP_TURNS,
      createBoundary,
      matchBoundary,
      matchVisibleBoundary,
      mergeSegments
    });
  });
