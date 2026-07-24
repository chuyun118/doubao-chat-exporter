(function attachCheckpointSeekModel(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColaCheckpointSeekModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createCheckpointSeekModel() {
  'use strict';

  function provesDirectionalProgress(previous = {}, current = {}, direction) {
    const sameSpace = Number(previous.scrollHeight) === Number(current.scrollHeight) &&
      Number(previous.clientHeight) === Number(current.clientHeight);
    const delta = Number(current.scrollTop) - Number(previous.scrollTop);
    if (!sameSpace || !Number.isFinite(delta)) return false;
    if (direction === 'older') return delta < 0;
    if (direction === 'newer') return delta > 0;
    return false;
  }

  function isAtBottom(scroll = {}) {
    const remaining = Number(scroll.scrollHeight) - Number(scroll.clientHeight) -
      Number(scroll.scrollTop);
    return Number.isFinite(remaining) && remaining <= 3;
  }

  return Object.freeze({ provesDirectionalProgress, isAtBottom });
});
