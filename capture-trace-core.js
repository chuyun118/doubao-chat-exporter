(function attachCaptureTraceCore(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaCaptureTraceCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createCaptureTraceCore() {
  'use strict';

  const SIGNIFICANT_CHANGE_PX = 64;

  function finiteNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function completeGeometry(value) {
    if (!value) return null;
    const scrollTop = finiteNumber(value.scrollTop);
    const scrollHeight = finiteNumber(value.scrollHeight);
    const clientHeight = finiteNumber(value.clientHeight);
    if (scrollTop == null || scrollHeight == null || clientHeight == null) return null;
    return { scrollTop, scrollHeight, clientHeight };
  }

  function safeDiagnostic(classification, input, geometry = {}) {
    const before = geometry.before || {};
    const afterWrite = geometry.afterWrite || {};
    const afterStable = geometry.afterStable || {};
    const topDelta = finiteNumber(afterStable.scrollTop) != null &&
      finiteNumber(afterWrite.scrollTop) != null
      ? afterStable.scrollTop - afterWrite.scrollTop
      : 0;
    const heightDelta = finiteNumber(afterStable.scrollHeight) != null &&
      finiteNumber(afterWrite.scrollHeight) != null
      ? afterStable.scrollHeight - afterWrite.scrollHeight
      : 0;
    return Object.freeze({
      classification,
      batchIndex: Math.max(0, Math.floor(finiteNumber(input.batchIndex) || 0)),
      containerStable: Boolean(input.containerStable),
      beforeTop: finiteNumber(before.scrollTop) || 0,
      requestedTop: finiteNumber(input.requestedTop) || 0,
      afterWriteTop: finiteNumber(afterWrite.scrollTop) || 0,
      stableTop: finiteNumber(afterStable.scrollTop) || 0,
      beforeHeight: finiteNumber(before.scrollHeight) || 0,
      stableHeight: finiteNumber(afterStable.scrollHeight) || 0,
      topDeltaAfterWrite: topDelta,
      heightDeltaAfterWrite: heightDelta
    });
  }

  function classifyCycleTrace(input = {}) {
    const before = completeGeometry(input.beforeMove);
    const afterWrite = completeGeometry(input.afterWrite);
    const afterStable = completeGeometry(input.afterStable);
    const geometry = { before, afterWrite, afterStable };
    if (!input.cycleDetected) return safeDiagnostic('normal_progress', input, geometry);
    const requestedTop = finiteNumber(input.requestedTop);
    if (!before || !afterWrite || !afterStable || requestedTop == null) {
      return safeDiagnostic('insufficient_trace', input, geometry);
    }
    if (requestedTop < before.scrollTop && afterWrite.scrollTop > before.scrollTop) {
      return safeDiagnostic('plugin_write_anomaly', input, geometry);
    }
    const topDelta = afterStable.scrollTop - afterWrite.scrollTop;
    const heightDelta = afterStable.scrollHeight - afterWrite.scrollHeight;
    const anchorTolerance = Math.max(16, heightDelta * 0.05);
    if (
      topDelta >= SIGNIFICANT_CHANGE_PX &&
      heightDelta >= SIGNIFICANT_CHANGE_PX &&
      Math.abs(topDelta - heightDelta) <= anchorTolerance
    ) {
      return safeDiagnostic('history_prepend_anchor', input, geometry);
    }
    if (topDelta >= SIGNIFICANT_CHANGE_PX) {
      return safeDiagnostic('coordinate_rebase', input, geometry);
    }
    return safeDiagnostic('history_page_repeated', input, geometry);
  }

  function provesOlderCoordinateProgress(input = {}) {
    if (!input.containerStable) return false;
    const before = completeGeometry(input.beforeMove);
    const afterWrite = completeGeometry(input.afterWrite);
    const afterStable = completeGeometry(input.afterStable);
    const requestedTop = finiteNumber(input.requestedTop);
    if (!before || !afterWrite || !afterStable || requestedTop == null) return false;
    const targetTolerancePx = 3;
    return Boolean(
      requestedTop < before.scrollTop &&
      afterStable.scrollTop < before.scrollTop &&
      Math.abs(afterWrite.scrollTop - requestedTop) <= targetTolerancePx &&
      Math.abs(afterStable.scrollTop - requestedTop) <= targetTolerancePx &&
      before.scrollHeight === afterWrite.scrollHeight &&
      before.scrollHeight === afterStable.scrollHeight &&
      before.clientHeight === afterWrite.clientHeight &&
      before.clientHeight === afterStable.clientHeight
    );
  }

  return Object.freeze({ classifyCycleTrace, provesOlderCoordinateProgress });
});
