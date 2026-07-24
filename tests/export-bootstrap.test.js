const test = require('node:test');
const assert = require('node:assert/strict');

const ExportBootstrap = require('../export-bootstrap.js');

test('reuses a matching content script without injecting duplicates', async () => {
  const calls = [];
  const chromeApi = {
    runtime: {
      getManifest: () => ({ version: '1.4.0' })
    },
    tabs: {
      sendMessage: async (tabId, message) => {
        calls.push(['message', tabId, message]);
        return { ok: true, protocol: 2, version: '1.4.0' };
      }
    },
    scripting: {
      executeScript: async details => calls.push(['inject', details])
    }
  };

  const result = await ExportBootstrap.ensureContentScript(chromeApi, 42);

  assert.deepEqual(result, { injected: false, version: '1.4.0' });
  assert.equal(calls.some(call => call[0] === 'inject'), false);
});

test('injects all export scripts when an already-open tab has no receiver', async () => {
  const calls = [];
  let ready = false;
  const chromeApi = {
    runtime: {
      getManifest: () => ({ version: '1.4.0' })
    },
    tabs: {
      sendMessage: async (tabId, message) => {
        calls.push(['message', tabId, message]);
        if (!ready) throw new Error('Could not establish connection. Receiving end does not exist.');
        return { ok: true, protocol: 2, version: '1.4.0' };
      }
    },
    scripting: {
      executeScript: async details => {
        calls.push(['inject', details]);
        ready = true;
      }
    }
  };

  const result = await ExportBootstrap.ensureContentScript(chromeApi, 73);

  assert.deepEqual(result, { injected: true, version: '1.4.0' });
  assert.deepEqual(calls.find(call => call[0] === 'inject')[1], {
    target: { tabId: 73 },
    files: ['chat-export-core.js', 'doubao-adapter.js', 'content.js']
  });
});

test('rejects when injection finishes but the expected content script is not ready', async () => {
  const chromeApi = {
    runtime: {
      getManifest: () => ({ version: '1.4.0' })
    },
    tabs: {
      sendMessage: async () => ({ ok: false, version: '1.0.0' })
    },
    scripting: {
      executeScript: async () => {}
    }
  };

  await assert.rejects(
    ExportBootstrap.ensureContentScript(chromeApi, 99),
    /内容脚本未能启动/
  );
});

test('v2 support injects the MAIN-world observer before isolated modules', async () => {
  const calls = [];
  const chromeApi = {
    scripting: { executeScript: async details => calls.push(details) }
  };

  await ExportBootstrap.injectV2Support(chromeApi, 88);

  assert.deepEqual(calls[0], {
    target: { tabId: 88 },
    world: 'MAIN',
    files: ['structured-observer-main.js']
  });
  assert.deepEqual(calls[1], {
    target: { tabId: 88 },
    files: ExportBootstrap.CONTENT_FILES_V2
  });
  assert.deepEqual(calls[1].files, [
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
  ]);
});
