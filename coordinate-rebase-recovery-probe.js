(function attachCoordinateRebaseRecoveryProbe(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaCoordinateRebaseRecoveryProbe = api;
})(typeof globalThis !== 'undefined' ? globalThis : this,
  function createCoordinateRebaseRecoveryProbeModule() {
    'use strict';

    const DEFAULT_START_MAX_TOP_PX = 512;

    function safeReasonCode(value, fallback = 'probe_failed') {
      const code = String(value || fallback);
      return /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : fallback;
    }

    function publicResult(values = {}) {
      return Object.freeze({
        classification: values.classification === 'recovery_verified'
          ? 'recovery_verified'
          : 'recovery_rejected',
        reasonCode: values.reasonCode == null
          ? null
          : safeReasonCode(values.reasonCode),
        addedHeight: Math.round(Number(values.addedHeight || 0)),
        candidateTop: Math.round(Number(values.candidateTop || 0)),
        observedTop: Math.round(Number(values.observedTop || 0)),
        positionErrorPx: Math.round(Number(values.positionErrorPx || 0)),
        observationElapsedMs: Math.max(
          0,
          Math.round(Number(values.observationElapsedMs || 0))
        ),
        sharedAnchorCount: Math.max(0, Math.round(Number(values.sharedAnchorCount || 0))),
        restored: Boolean(values.restored)
      });
    }

    function reliableAnchorOverlap(comparison = {}) {
      return Boolean(
        Number(comparison.sharedSourceCount || 0) > 0 &&
        Number(comparison.missingSourceCount || 0) === 0 &&
        Number(comparison.sourceKeyCollisionCount || 0) === 0 &&
        Number(comparison.roleChangeCount || 0) === 0 &&
        !comparison.containerChanged
      );
    }

    function createRunner(options = {}) {
      const adapter = options.adapter;
      const recoveryModel = options.recoveryModel;
      const virtualProbe = options.virtualProbe;
      const wait = options.wait || (milliseconds => new Promise(
        resolve => setTimeout(resolve, milliseconds)
      ));
      const clock = options.clock || (() => Date.now());
      const requiredSamples = Number(options.stableSampleCount || 3);
      const intervalMs = Number(options.stableIntervalMs || 250);
      const timeoutMs = Number(options.stableTimeoutMs || 8000);
      const historyObservationMs = Number(options.historyObservationMs || 8000);
      const startMaxTopPx = Number(
        options.startMaxTopPx ?? DEFAULT_START_MAX_TOP_PX
      );

      async function captureStable() {
        const deadline = clock() + timeoutMs;
        let previousSignature = '';
        let stableCount = 0;
        while (clock() <= deadline) {
          const current = adapter.collectVirtualListProbeSnapshot();
          const signature = virtualProbe.stableSignature(current);
          stableCount = signature === previousSignature ? stableCount + 1 : 1;
          previousSignature = signature;
          if (stableCount >= requiredSamples) return current;
          await wait(intervalMs);
        }
        throw new Error('probe_unstable');
      }

      async function waitForHistoryOutcome(afterWrite) {
        const startedAt = clock();
        const deadline = clock() + historyObservationMs;
        const initialTop = Number(afterWrite?.scroll?.scrollTop || 0);
        const initialHeight = Number(afterWrite?.scroll?.scrollHeight || 0);
        while (clock() < deadline) {
          await wait(intervalMs);
          const current = adapter.collectVirtualListProbeSnapshot();
          if (
            current.containerToken !== afterWrite.containerToken ||
            Math.abs(Number(current.scroll?.scrollTop || 0) - initialTop) > 3 ||
            Number(current.scroll?.scrollHeight || 0) !== initialHeight
          ) {
            return {
              snapshot: await captureStable(),
              elapsedMs: Math.max(0, clock() - startedAt)
            };
          }
        }
        return {
          snapshot: await captureStable(),
          elapsedMs: Math.max(0, clock() - startedAt)
        };
      }

      async function run() {
        if (!adapter?.findScrollContainer || !adapter?.collectVirtualListProbeSnapshot) {
          return publicResult({ reasonCode: 'probe_unavailable' });
        }
        if (!recoveryModel?.planRecovery || !recoveryModel?.certifyRecovery) {
          return publicResult({ reasonCode: 'model_unavailable' });
        }
        if (!virtualProbe?.stableSignature || !virtualProbe?.compareSnapshots) {
          return publicResult({ reasonCode: 'anchor_probe_unavailable' });
        }

        const originalContainer = adapter.findScrollContainer();
        if (!originalContainer) return publicResult({ reasonCode: 'scroll_container_missing' });
        const originalTop = Number(originalContainer.scrollTop);
        if (!Number.isFinite(originalTop) || originalTop > startMaxTopPx) {
          return publicResult({ reasonCode: 'start_too_far_from_top' });
        }

        let beforeHeight = Number(originalContainer.scrollHeight);
        let beforeContainerToken = originalContainer;
        let moved = false;
        try {
          const before = await captureStable();
          const beforeMove = { ...before.scroll };
          beforeHeight = Number(beforeMove.scrollHeight);
          beforeContainerToken = before.containerToken;
          originalContainer.scrollTop = 0;
          moved = true;
          const afterWrite = adapter.collectVirtualListProbeSnapshot();
          const historyOutcome = await waitForHistoryOutcome(afterWrite);
          const afterStable = historyOutcome.snapshot;
          const observationElapsedMs = historyOutcome.elapsedMs;
          const containerStable = Boolean(
            before.containerToken === afterWrite.containerToken &&
            before.containerToken === afterStable.containerToken &&
            adapter.findScrollContainer() === originalContainer
          );
          const plan = recoveryModel.planRecovery({
            containerStable,
            beforeMove,
            requestedTop: 0,
            afterWrite: afterWrite.scroll,
            afterStable: afterStable.scroll
          });
          if (plan.status !== 'planned') {
            const restoreTarget = plan.addedHeight > 0
              ? Number(plan.candidateTop)
              : originalTop;
            let restored = false;
            let observedTop = Number(afterStable.scroll?.scrollTop || 0);
            if (
              adapter.findScrollContainer() === originalContainer &&
              Number.isFinite(restoreTarget) &&
              restoreTarget >= 0 &&
              restoreTarget <= Number(plan.maxTop || (
                Number(originalContainer.scrollHeight) - Number(originalContainer.clientHeight)
              ))
            ) {
              originalContainer.scrollTop = restoreTarget;
              const restoredSnapshot = await captureStable();
              observedTop = Number(restoredSnapshot.scroll?.scrollTop || 0);
              restored = Boolean(
                restoredSnapshot.containerToken === before.containerToken &&
                Math.abs(observedTop - restoreTarget) <= 3
              );
            }
            return publicResult({
              reasonCode: plan.reasonCode,
              addedHeight: plan.addedHeight,
              candidateTop: plan.candidateTop,
              observedTop,
              positionErrorPx: Math.abs(observedTop - restoreTarget),
              observationElapsedMs,
              restored
            });
          }

          originalContainer.scrollTop = plan.candidateTop;
          const candidateAfterWrite = adapter.collectVirtualListProbeSnapshot();
          const candidate = await captureStable();
          const comparison = virtualProbe.compareSnapshots(before, candidate);
          const certificate = recoveryModel.certifyRecovery(plan, {
            observedTop: candidate.scroll?.scrollTop,
            containerStable: Boolean(
              candidate.containerToken === before.containerToken &&
              adapter.findScrollContainer() === originalContainer
            ),
            writeReachedCandidate: Math.abs(
              Number(candidateAfterWrite.scroll?.scrollTop) - plan.candidateTop
            ) <= 3,
            anchorMatches: reliableAnchorOverlap(comparison)
          });
          const accepted = certificate.status === 'verified' ||
            certificate.status === 'verified_rebased';
          return publicResult({
            classification: accepted
              ? 'recovery_verified'
              : 'recovery_rejected',
            reasonCode: certificate.reasonCode,
            addedHeight: plan.addedHeight,
            candidateTop: certificate.candidateTop,
            observedTop: certificate.observedTop,
            positionErrorPx: certificate.positionErrorPx,
            observationElapsedMs,
            sharedAnchorCount: comparison.sharedSourceCount,
            restored: accepted
          });
        } catch (error) {
          let restored = !moved;
          let observedTop = Number(originalContainer.scrollTop || 0);
          let addedHeight = 0;
          let restoreTarget = originalTop;
          if (moved && adapter.findScrollContainer() === originalContainer) {
            try {
              await wait(intervalMs);
              addedHeight = Math.max(
                0,
                Number(originalContainer.scrollHeight) - beforeHeight
              );
              const maximumTop = Math.max(
                0,
                Number(originalContainer.scrollHeight) - Number(originalContainer.clientHeight)
              );
              restoreTarget = Math.min(maximumTop, originalTop + addedHeight);
              originalContainer.scrollTop = restoreTarget;
              const restoredSnapshot = await captureStable();
              observedTop = Number(restoredSnapshot.scroll?.scrollTop || 0);
              restored = Boolean(
                restoredSnapshot.containerToken === beforeContainerToken &&
                Math.abs(observedTop - restoreTarget) <= 3
              );
            } catch (_restoreError) {
              restored = false;
              observedTop = Number(originalContainer.scrollTop || 0);
            }
          }
          return publicResult({
            reasonCode: safeReasonCode(error?.message),
            addedHeight,
            candidateTop: restoreTarget,
            observedTop,
            positionErrorPx: Math.abs(observedTop - restoreTarget),
            restored
          });
        }
      }

      return Object.freeze({ run });
    }

    return Object.freeze({ reliableAnchorOverlap, createRunner });
  });
