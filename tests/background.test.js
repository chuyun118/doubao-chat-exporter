const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const backgroundSource = fs.readFileSync(
  path.resolve(__dirname, '..', 'background.js'),
  'utf8'
);

test('extension update clears stale context menus before recreating them', () => {
  const removeIndex = backgroundSource.indexOf('chrome.contextMenus.removeAll');
  const createIndex = backgroundSource.indexOf('chrome.contextMenus.create');

  assert.notEqual(removeIndex, -1, 'missing context menu cleanup');
  assert.notEqual(createIndex, -1, 'missing context menu creation');
  assert.equal(removeIndex < createIndex, true, 'cleanup must happen before creation');
});

test('background initialization catches asynchronous setup failures', () => {
  assert.match(backgroundSource, /initializeExtension\(\)\.catch\(/);
});

function loadJournalListener(journalOverrides = {}) {
  const messageListeners = [];
  const journal = {
    createTask: async payload => ({ action: 'createTask', payload }),
    createSession: async payload => ({ action: 'create', payload }),
    appendBatch: async (sessionId, data) => ({ action: 'append', sessionId, data }),
    freezeSession: async (sessionId, data) => ({ action: 'freeze', sessionId, data }),
    reopenSession: async (sessionId, data) => ({ action: 'reopen', sessionId, data }),
    markTopPending: async (sessionId, data) => ({ action: 'topPending', sessionId, data }),
    setCapturePhase: async (sessionId, data) => ({ action: 'phase', sessionId, data }),
    loadEvidence: async sessionId => ({ action: 'load', sessionId }),
    recordRun: async (sessionId, data) => ({ action: 'run', sessionId, data }),
    listSessions: async () => [{ sessionId: 's1' }],
    deleteSession: async sessionId => ({ action: 'delete', sessionId }),
    loadTask: async taskId => ({ action: 'loadTask', taskId }),
    listTasks: async () => [{ taskId: 'task-1' }],
    closeSegment: async (sessionId, data) => ({ action: 'closeSegment', sessionId, data }),
    replaceTaskSegment: async (taskId, data) => ({ action: 'replaceTaskSegment', taskId, data }),
    ...journalOverrides
  };
  const noOpEvent = { addListener() {} };
  const chrome = {
    runtime: {
      id: 'extension-id',
      onInstalled: noOpEvent,
      onMessage: { addListener(listener) { messageListeners.push(listener); } }
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    contextMenus: {
      onClicked: noOpEvent,
      removeAll: async () => {},
      create(_item, callback) { callback?.(); }
    },
    commands: { onCommand: noOpEvent },
    action: {},
    downloads: {}
  };
  const context = {
    chrome,
    console: { log() {}, error() {} },
    importScripts() {
      context.ColaExportV2Journal = { createJournal: () => journal };
      context.ColaExportV2Model = {};
    },
    URL,
    indexedDB: {},
    IDBKeyRange: {},
    crypto: {}
  };
  vm.runInNewContext(backgroundSource, context, { filename: 'background.js' });
  assert.equal(messageListeners.length, 1, 'missing journal RPC listener');
  return messageListeners[0];
}

function dispatch(listener, request, sender) {
  return new Promise((resolve, reject) => {
    const keepAlive = listener(request, sender, value => {
      resolve(JSON.parse(JSON.stringify(value)));
    });
    if (keepAlive !== true) reject(new Error('message_channel_not_kept_alive'));
  });
}

test('journal writes require an exact Doubao HTTPS tab sender', async () => {
  const listener = loadJournalListener();
  const request = { action: 'journal:create', payload: { sessionId: 's1' } };

  assert.deepEqual(
    await dispatch(listener, request, { tab: { url: 'https://evil.example/' } }),
    { ok: false, code: 'sender_not_allowed' }
  );
  assert.deepEqual(
    await dispatch(listener, request, { tab: { url: 'https://www.doubao.com/chat/1' } }),
    { ok: true, result: { action: 'create', payload: { sessionId: 's1' } } }
  );
});

test('journal reopen is restricted to an exact Doubao HTTPS tab sender', async () => {
  const listener = loadJournalListener();
  const request = {
    action: 'journal:reopen',
    payload: {
      sessionId: 's1', data: { reasonCode: 'false_dom_top_after_page_freeze' }
    }
  };

  assert.deepEqual(
    await dispatch(listener, request, { tab: { url: 'https://www.doubao.com/chat/1' } }),
    { ok: true, result: {
      action: 'reopen', sessionId: 's1',
      data: { reasonCode: 'false_dom_top_after_page_freeze' }
    } }
  );
  assert.deepEqual(
    await dispatch(listener, request, { id: 'extension-id', url: 'chrome-extension://extension-id/popup.html' }),
    { ok: false, code: 'sender_not_allowed' }
  );
});

test('popup-origin list and delete are allowed but popup writes are rejected', async () => {
  const listener = loadJournalListener();
  const popupSender = { id: 'extension-id', url: 'chrome-extension://extension-id/popup.html' };

  assert.deepEqual(await dispatch(listener, { action: 'journal:list', payload: {} }, popupSender), {
    ok: true,
    result: [{ sessionId: 's1' }]
  });
  assert.deepEqual(await dispatch(listener, {
    action: 'journal:delete', payload: { sessionId: 's1' }
  }, popupSender), {
    ok: true,
    result: { action: 'delete', sessionId: 's1' }
  });
  assert.deepEqual(await dispatch(listener, {
    action: 'journal:create', payload: { sessionId: 's1' }
  }, popupSender), { ok: false, code: 'sender_not_allowed' });
});

test('segmented task RPCs separate Doubao mutations from popup task listing', async () => {
  const listener = loadJournalListener();
  const doubao = { tab: { url: 'https://www.doubao.com/chat/1' } };
  const popup = { id: 'extension-id', url: 'chrome-extension://extension-id/popup.html' };

  assert.deepEqual(await dispatch(listener, {
    action: 'journal:createTask', payload: { taskId: 'task-1' }
  }, doubao), {
    ok: true, result: { action: 'createTask', payload: { taskId: 'task-1' } }
  });
  assert.deepEqual(await dispatch(listener, {
    action: 'journal:listTasks', payload: {}
  }, popup), { ok: true, result: [{ taskId: 'task-1' }] });
  assert.deepEqual(await dispatch(listener, {
    action: 'journal:replaceTaskSegment', payload: {
      taskId: 'task-1', data: { segmentIndex: 0, replacementSessionId: 's2' }
    }
  }, popup), { ok: false, code: 'sender_not_allowed' });
});

test('unexpected journal errors never expose internal text', async () => {
  const listener = loadJournalListener({
    loadEvidence: async () => { throw new Error('private message text leaked'); }
  });
  const response = await dispatch(listener, {
    action: 'journal:load', payload: { sessionId: 's1' }
  }, { tab: { url: 'https://www.doubao.com/chat/1' } });

  assert.deepEqual(response, { ok: false, code: 'journal_error' });
  assert.doesNotMatch(JSON.stringify(response), /private|message|leaked/);
});
