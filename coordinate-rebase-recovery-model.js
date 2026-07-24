(function attachCoordinateRebaseRecoveryModel(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaCoordinateRebaseRecoveryModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this,
  function createCoordinateRebaseRecoveryModel() {
    'use strict';

    const HISTORY_TRIGGER_MAX_TOP_PX = 16;
    const CANDIDATE_POSITION_TOLERANCE_PX = 3;
    const MIN_CHANGE_PX = 64;

    function finiteNumber(value) {
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    }

    function geometry(value) {
      if (!value) return null;
      const scrollTop = finiteNumber(value.scrollTop);
      const scrollHeight = finiteNumber(value.scrollHeight);
      const clientHeight = finiteNumber(value.clientHeight);
      if (scrollTop == null || scrollHeight == null || clientHeight == null) return null;
      return { scrollTop, scrollHeight, clientHeight };
    }

    function planResult(input, values = {}) {
      return Object.freeze({
        status: String(values.status || 'rejected'),
        reasonCode: values.reasonCode == null ? null : String(values.reasonCode),
        addedHeight: finiteNumber(values.addedHeight) || 0,
        candidateTop: finiteNumber(values.candidateTop) || 0,
        maxTop: finiteNumber(values.maxTop) || 0,
        newHistoryRange: Object.freeze({
          start: 0,
          end: Math.max(0, finiteNumber(values.addedHeight) || 0)
        }),
        stableResetPx: finiteNumber(values.stableResetPx) || 0,
        stableTop: finiteNumber(values.stableTop) || 0,
        containerStable: Boolean(input.containerStable)
      });
    }

    function planRecovery(input = {}) {
      if (!input.containerStable) {
        return planResult(input, { reasonCode: 'container_unstable' });
      }
      const before = geometry(input.beforeMove);
      const afterWrite = geometry(input.afterWrite);
      const afterStable = geometry(input.afterStable);
      const requestedTop = finiteNumber(input.requestedTop);
      if (!before || !afterWrite || !afterStable || requestedTop == null) {
        return planResult(input, { reasonCode: 'insufficient_geometry' });
      }
      if (
        requestedTop < 0 || requestedTop > HISTORY_TRIGGER_MAX_TOP_PX ||
        afterWrite.scrollTop < 0 || afterWrite.scrollTop > HISTORY_TRIGGER_MAX_TOP_PX
      ) {
        return planResult(input, { reasonCode: 'top_not_reached' });
      }
      const addedHeight = afterStable.scrollHeight - before.scrollHeight;
      const candidateTop = before.scrollTop + addedHeight;
      const maxTop = Math.max(0, afterStable.scrollHeight - afterStable.clientHeight);
      const stableResetPx = afterStable.scrollTop - afterWrite.scrollTop;
      const common = {
        addedHeight, candidateTop, maxTop, stableResetPx,
        stableTop: afterStable.scrollTop
      };
      if (addedHeight < MIN_CHANGE_PX) {
        return planResult(input, { ...common, reasonCode: 'no_history_growth' });
      }
      if (stableResetPx < MIN_CHANGE_PX) {
        return planResult(input, { ...common, reasonCode: 'no_coordinate_reset' });
      }
      if (candidateTop < 0 || candidateTop > maxTop) {
        return planResult(input, { ...common, reasonCode: 'candidate_out_of_range' });
      }
      return planResult(input, { ...common, status: 'planned', reasonCode: null });
    }

    function certifyRecovery(plan = {}, observation = {}) {
      const candidateTop = finiteNumber(plan.candidateTop) || 0;
      const observedTop = finiteNumber(observation.observedTop);
      const containerStable = Boolean(observation.containerStable);
      const writeReachedCandidate = Boolean(observation.writeReachedCandidate);
      const anchorMatches = Boolean(observation.anchorMatches);
      const positionErrorPx = observedTop == null
        ? 0
        : Math.abs(observedTop - candidateTop);
      let status = 'rejected';
      let reasonCode = null;
      if (plan.status !== 'planned') reasonCode = 'plan_not_ready';
      else if (!containerStable) reasonCode = 'container_unstable';
      else if (!writeReachedCandidate) reasonCode = 'candidate_write_mismatch';
      else if (observedTop == null) reasonCode = 'candidate_position_mismatch';
      else if (!anchorMatches) reasonCode = 'anchor_mismatch';
      else status = positionErrorPx <= CANDIDATE_POSITION_TOLERANCE_PX
        ? 'verified'
        : 'verified_rebased';
      return Object.freeze({
        status,
        reasonCode,
        candidateTop,
        observedTop: observedTop || 0,
        positionErrorPx,
        containerStable,
        writeReachedCandidate,
        anchorMatches
      });
    }

    return Object.freeze({ planRecovery, certifyRecovery });
  });
