(function attachVirtualListProbe(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaVirtualListProbe = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createProbeModule() {
  'use strict';

  function absoluteInteger(value) {
    return Math.round(Math.abs(Number(value || 0)));
  }

  function indexItems(items) {
    const counts = new Map();
    const rolesBySourceId = new Map();
    const list = Array.from(items || []);
    list.forEach(item => {
      if (item.sourceKey) {
        counts.set(item.sourceKey, (counts.get(item.sourceKey) || 0) + 1);
      }
      if (item.sourceId) {
        if (!rolesBySourceId.has(item.sourceId)) {
          rolesBySourceId.set(item.sourceId, new Set());
        }
        rolesBySourceId.get(item.sourceId).add(item.role || 'unknown');
      }
    });
    return {
      counts,
      rolesBySourceId,
      valid: new Map(list
        .filter(item => (
          item.sourceId && item.sourceKey && counts.get(item.sourceKey) === 1
        ))
        .map(item => [item.sourceKey, item])),
      missingCount: list.filter(item => !item.sourceId || !item.sourceKey).length,
      collisionCount: Array.from(counts.values()).filter(count => count > 1).length
    };
  }

  function geometryResidual(beforeItem, afterItem, scrollDelta, key) {
    const beforeTop = Number(beforeItem?.[key]?.top);
    const afterTop = Number(afterItem?.[key]?.top);
    if (!Number.isFinite(beforeTop) || !Number.isFinite(afterTop)) return null;
    return absoluteInteger(afterTop - beforeTop + scrollDelta);
  }

  function countRoles(items) {
    return Array.from(items || []).reduce((counts, item) => {
      const role = item.role === 'user' || item.role === 'assistant'
        ? item.role
        : 'unknown';
      counts[role] += 1;
      return counts;
    }, { user: 0, assistant: 0, unknown: 0 });
  }

  function compareSnapshots(before, after) {
    const left = indexItems(before?.items);
    const right = indexItems(after?.items);
    const sharedKeys = Array.from(left.valid.keys()).filter(key => right.valid.has(key));
    const scrollDeltaPx = Math.round(
      Number(after?.scroll?.scrollTop || 0) - Number(before?.scroll?.scrollTop || 0)
    );
    const contentResiduals = sharedKeys.map(key => geometryResidual(
      left.valid.get(key), right.valid.get(key), scrollDeltaPx, 'content'
    )).filter(Number.isFinite);
    const wrapperResiduals = sharedKeys.map(key => geometryResidual(
      left.valid.get(key), right.valid.get(key), scrollDeltaPx, 'wrapper'
    )).filter(Number.isFinite);
    const roleChangeCount = Array.from(left.rolesBySourceId.keys()).filter(sourceId => {
      if (!right.rolesBySourceId.has(sourceId)) return false;
      const leftRoles = Array.from(left.rolesBySourceId.get(sourceId)).sort().join(',');
      const rightRoles = Array.from(right.rolesBySourceId.get(sourceId)).sort().join(',');
      return leftRoles !== rightRoles;
    }).length;
    const transformChanged = sharedKeys.some(key => (
      left.valid.get(key).transformFingerprint !== right.valid.get(key).transformFingerprint
    ));
    const beforeValidSourceCount = left.valid.size;
    const afterValidSourceCount = right.valid.size;
    const sharedRatio = sharedKeys.length /
      Math.max(1, Math.min(beforeValidSourceCount, afterValidSourceCount));
    const containerChanged = before?.containerToken !== after?.containerToken;
    const conflict = left.missingCount + right.missingCount +
      left.collisionCount + right.collisionCount + roleChangeCount > 0 ||
      containerChanged;
    const contentResidualMaxPx = contentResiduals.length
      ? Math.max(...contentResiduals)
      : 0;
    let classification = 'insufficient_evidence';
    if (
      !conflict &&
      sharedKeys.length === 0 &&
      beforeValidSourceCount >= 2 &&
      afterValidSourceCount >= 2 &&
      Math.abs(scrollDeltaPx) >= 100
    ) {
      classification = 'virtual_replacement';
    } else if (
      !conflict &&
      sharedKeys.length > 0 &&
      (contentResidualMaxPx > 8 || transformChanged)
    ) {
      classification = 'coordinate_rebase';
    } else if (
      !conflict &&
      sharedKeys.length >= 2 &&
      sharedRatio >= 0.5 &&
      contentResiduals.length >= 2 &&
      contentResidualMaxPx <= 2 &&
      !transformChanged
    ) {
      classification = 'normal_translation';
    }

    return Object.freeze({
      classification,
      scrollDirection: scrollDeltaPx < 0
        ? 'older'
        : scrollDeltaPx > 0 ? 'newer' : 'none',
      scrollDeltaPx,
      beforeWrapperCount: Number(
        before?.wrapperCount ?? Array.from(before?.items || []).length
      ),
      afterWrapperCount: Number(
        after?.wrapperCount ?? Array.from(after?.items || []).length
      ),
      beforeRoleCounts: countRoles(before?.items),
      afterRoleCounts: countRoles(after?.items),
      beforeValidSourceCount,
      afterValidSourceCount,
      missingSourceCount: left.missingCount + right.missingCount,
      sourceKeyCollisionCount: left.collisionCount + right.collisionCount,
      sharedSourceCount: sharedKeys.length,
      beforeOnlySourceCount: beforeValidSourceCount - sharedKeys.length,
      afterOnlySourceCount: afterValidSourceCount - sharedKeys.length,
      roleChangeCount,
      wrapperResidualMaxPx: wrapperResiduals.length ? Math.max(...wrapperResiduals) : 0,
      contentResidualPairCount: contentResiduals.length,
      contentResidualMaxPx,
      transformChanged,
      scrollHeightChanged: Number(before?.scroll?.scrollHeight) !==
        Number(after?.scroll?.scrollHeight),
      clientHeightChanged: Number(before?.scroll?.clientHeight) !==
        Number(after?.scroll?.clientHeight),
      containerChanged
    });
  }

  function stableSignature(snapshot) {
    return JSON.stringify({
      scroll: snapshot?.scroll,
      wrapperCount: Number(snapshot?.wrapperCount ?? 0),
      items: Array.from(snapshot?.items || []).map(item => [
        item.sourceKey || '',
        item.role,
        Math.round(item.wrapper?.top || 0),
        Math.round(item.content?.top || 0),
        item.transformFingerprint || 'none'
      ])
    });
  }

  function createRunner(options = {}) {
    const adapter = options.adapter;
    const wait = options.wait || (milliseconds => new Promise(
      resolve => setTimeout(resolve, milliseconds)
    ));
    const clock = options.clock || (() => Date.now());
    const requiredSamples = Number(options.stableSampleCount || 3);
    const intervalMs = Number(options.stableIntervalMs || 250);
    const timeoutMs = Number(options.stableTimeoutMs || 5000);
    const targetDeltaPx = Number(options.targetDeltaPx || 120);

    async function captureStable() {
      const deadline = clock() + timeoutMs;
      let previousSignature = '';
      let stableCount = 0;
      while (clock() <= deadline) {
        const current = adapter.collectVirtualListProbeSnapshot();
        const signature = stableSignature(current);
        stableCount = signature === previousSignature ? stableCount + 1 : 1;
        previousSignature = signature;
        if (stableCount >= requiredSamples) return current;
        await wait(intervalMs);
      }
      throw new Error('probe_unstable');
    }

    function safeReasonCode(error) {
      const code = String(error?.message || error || 'probe_unstable');
      return /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : 'probe_unstable';
    }

    async function run() {
      const originalContainer = adapter.findScrollContainer();
      if (!originalContainer) throw new Error('scroll_container_missing');
      const originalTop = Number(originalContainer.scrollTop);
      let result = null;
      let restoreErrorPx = 0;
      let restoreStable = false;
      try {
        const before = await captureStable();
        const maximumScrollTop = Math.max(
          0,
          Number(originalContainer.scrollHeight) - Number(originalContainer.clientHeight)
        );
        const targetTop = originalTop >= targetDeltaPx
          ? originalTop - targetDeltaPx
          : maximumScrollTop - originalTop >= targetDeltaPx
            ? originalTop + targetDeltaPx
            : originalTop;
        if (targetTop === originalTop) {
          result = {
            ...compareSnapshots(before, before),
            classification: 'insufficient_evidence',
            reasonCode: 'insufficient_scroll_range',
            scrollDirection: 'none',
            scrollDeltaPx: 0
          };
        } else {
          originalContainer.scrollTop = targetTop;
          const after = await captureStable();
          result = compareSnapshots(before, after);
        }
      } catch (error) {
        result = {
          classification: 'unstable',
          reasonCode: safeReasonCode(error),
          scrollDirection: 'none',
          scrollDeltaPx: 0
        };
      } finally {
        const restoreContainer = adapter.findScrollContainer() || originalContainer;
        restoreContainer.scrollTop = originalTop;
        try {
          await captureStable();
          restoreStable = true;
        } catch (_error) {
          restoreStable = false;
        }
        restoreErrorPx = Math.round(
          Math.abs(Number(restoreContainer.scrollTop) - originalTop)
        );
      }
      if (!restoreStable || restoreErrorPx > 1) {
        return Object.freeze({
          ...result,
          classification: 'restore_failed',
          reasonCode: 'restore_failed',
          restored: false,
          restoreErrorPx
        });
      }
      return Object.freeze({ ...result, restored: true, restoreErrorPx });
    }

    return Object.freeze({ run });
  }

  return Object.freeze({ compareSnapshots, stableSignature, createRunner });
});
