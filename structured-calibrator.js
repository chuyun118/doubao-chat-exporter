(function attachStructuredCalibrator(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaStructuredCalibrator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createStructuredCalibrator() {
  'use strict';

  function normalizeRole(value) {
    const role = String(value || '').toLowerCase();
    if (['user', 'human'].includes(role)) return 'user';
    if (['assistant', 'ai', 'bot'].includes(role)) return 'assistant';
    return 'unknown';
  }

  function normalizeText(value) {
    return String(value || '').replace(/\r\n?/g, '\n').trim();
  }

  function scalarAt(value, path) {
    return String(path || '').split('.').reduce((current, key) => current?.[key], value);
  }

  function scalarPaths(value, prefix = '', depth = 0) {
    if (!value || typeof value !== 'object' || depth > 4) return [];
    const result = [];
    Object.entries(value).forEach(([key, child]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      if (child == null || ['string', 'number', 'boolean'].includes(typeof child)) {
        result.push(path);
      } else if (!Array.isArray(child)) {
        result.push(...scalarPaths(child, path, depth + 1));
      }
    });
    return result;
  }

  function preferredPath(paths, pattern) {
    return paths.filter(path => pattern.test(path)).sort((left, right) => (
      left.split('.').length - right.split('.').length || left.localeCompare(right)
    ))[0] || null;
  }

  function fingerprint(mapping) {
    const source = JSON.stringify(mapping);
    let hash = 0xcbf29ce484222325n;
    for (const character of source) {
      hash ^= BigInt(character.codePointAt(0));
      hash = BigInt.asUintN(64, hash * 0x100000001b3n);
    }
    return hash.toString(16).padStart(16, '0');
  }

  function evaluateCandidate(domSamples, candidate) {
    const items = Array.from(candidate.items || []);
    if (items.length === 0) return null;
    const paths = Array.from(new Set(items.flatMap(scalarPaths)));
    const rolePaths = paths.filter(path => /(^|\.)(role|author|sender)$/.test(path));
    const textPaths = paths.filter(path => /(^|\.)(text|markdown)$/.test(path));
    const selectedPath = preferredPath(paths, /(^|\.)(is_selected|selected|active)$/);
    const activeItems = selectedPath
      ? items.filter(item => scalarAt(item, selectedPath) !== false)
      : items;
    let best = null;
    rolePaths.forEach(rolePath => {
      textPaths.forEach(textPath => {
        const matchedSampleCount = domSamples.filter(sample => activeItems.some(item => (
          normalizeRole(scalarAt(item, rolePath)) === normalizeRole(sample.role) &&
          normalizeText(scalarAt(item, textPath)) === normalizeText(sample.contentMarkdown)
        ))).length;
        if (!best || matchedSampleCount > best.matchedSampleCount) {
          best = { rolePath, textPath, matchedSampleCount };
        }
      });
    });
    if (!best) return null;
    const mapping = {
      arrayPath: candidate.arrayPath,
      idPath: preferredPath(paths, /(^|\.)(message_id|conversation_message_id|id)$/),
      rolePath: best.rolePath,
      textPath: best.textPath,
      orderPath: preferredPath(paths, /(^|\.)(create_time|sequence|order|timestamp)$/),
      branchPath: preferredPath(paths, /(^|\.)(branch_id|branch)$/),
      selectedPath,
      cursorPath: candidate.cursorCandidates?.[0]?.path || null,
      hasMorePath: candidate.hasMoreCandidates?.[0]?.path || null
    };
    return { mapping, activeItems, matchedSampleCount: best.matchedSampleCount };
  }

  function calibrate(input = {}) {
    const domSamples = Array.from(input.domSamples || []);
    const candidates = Array.from(input.structuredCandidates || []);
    const evaluated = candidates.map(candidate => evaluateCandidate(domSamples, candidate))
      .filter(Boolean)
      .sort((left, right) => right.matchedSampleCount - left.matchedSampleCount);
    const best = evaluated[0];
    if (!best || best.matchedSampleCount < 3) {
      return Object.freeze({
        status: 'uncalibrated',
        fingerprint: null,
        mapping: null,
        matchedSampleCount: best?.matchedSampleCount || 0,
        activeItems: Object.freeze([])
      });
    }
    return Object.freeze({
      status: 'calibrated',
      fingerprint: fingerprint(best.mapping),
      mapping: Object.freeze(best.mapping),
      matchedSampleCount: best.matchedSampleCount,
      activeItems: Object.freeze(best.activeItems.slice())
    });
  }

  return Object.freeze({ calibrate });
});
