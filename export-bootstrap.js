(function attachExportBootstrap(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaExportBootstrap = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createExportBootstrap() {
  'use strict';

  const CONTENT_FILES = ['chat-export-core.js', 'doubao-adapter.js', 'content.js'];
  const CONTENT_FILES_V2 = [
    'export-v2-model.js',
    'export-v2-journal-client.js',
    'readable-journal-core.js',
    'segment-turn-core.js',
    'segment-boundary-core.js',
    'segment-capture-policy.js',
    'structured-calibrator.js',
    'reconciliation-core-v2.js',
    'export-v2-validator.js',
    'capture-state-machine.js',
    'chat-export-core.js',
    'virtual-list-probe.js',
    'coordinate-rebase-recovery-model.js',
    'coordinate-rebase-recovery-probe.js',
    'doubao-adapter.js',
    'capture-trace-core.js',
    'checkpoint-seek-model.js',
    'content-v2.js'
  ];
  const PROBE_TIMEOUT_MS = 1200;

  async function probeContentScript(chromeApi, tabId) {
    return new Promise(resolve => {
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), PROBE_TIMEOUT_MS);
      Promise.resolve()
        .then(() => chromeApi.tabs.sendMessage(tabId, { action: 'colaExportPing' }))
        .then(finish, () => finish(null));
    });
  }

  function isExpectedReceiver(response, expectedVersion) {
    return Boolean(
      response?.ok &&
      response?.protocol === 2 &&
      response?.version === expectedVersion
    );
  }

  async function ensureContentScript(chromeApi, tabId) {
    const expectedVersion = chromeApi.runtime.getManifest().version;
    const current = await probeContentScript(chromeApi, tabId);
    if (isExpectedReceiver(current, expectedVersion)) {
      return { injected: false, version: expectedVersion };
    }

    await chromeApi.scripting.executeScript({
      target: { tabId },
      files: CONTENT_FILES
    });

    const injected = await probeContentScript(chromeApi, tabId);
    if (!isExpectedReceiver(injected, expectedVersion)) {
      throw new Error('内容脚本未能启动，请刷新当前页面后重试');
    }

    return { injected: true, version: expectedVersion };
  }

  async function injectV2Support(chromeApi, tabId) {
    await chromeApi.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      files: ['structured-observer-main.js']
    });
    await chromeApi.scripting.executeScript({
      target: { tabId },
      files: CONTENT_FILES_V2
    });
  }

  return {
    CONTENT_FILES,
    CONTENT_FILES_V2,
    injectV2Support,
    ensureContentScript
  };
});
