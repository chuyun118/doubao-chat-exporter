(function attachExportV2JournalClient(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaExportV2JournalClient = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createExportV2JournalClient() {
  'use strict';

  async function call(chromeApi, action, payload = {}) {
    if (!chromeApi?.runtime?.sendMessage) throw new Error('chrome_runtime_unavailable');
    const response = await chromeApi.runtime.sendMessage({ action, payload });
    if (!response?.ok) throw new Error(response?.code || 'journal_rpc_failed');
    return response.result;
  }

  function create(chromeApi) {
    return Object.freeze({
      createTask: payload => call(chromeApi, 'journal:createTask', payload),
      createSession: payload => call(chromeApi, 'journal:create', payload),
      appendBatch: (sessionId, data) => call(chromeApi, 'journal:append', {
        sessionId,
        data
      }),
      freezeSession: (sessionId, data) => call(chromeApi, 'journal:freeze', {
        sessionId,
        data
      }),
      reopenSession: (sessionId, data) => call(chromeApi, 'journal:reopen', {
        sessionId,
        data
      }),
      markTopPending: (sessionId, data) => call(chromeApi, 'journal:topPending', {
        sessionId,
        data
      }),
      setCapturePhase: (sessionId, data) => call(chromeApi, 'journal:setCapturePhase', {
        sessionId,
        data
      }),
      loadEvidence: sessionId => call(chromeApi, 'journal:load', { sessionId }),
      recordRun: (sessionId, data) => call(chromeApi, 'journal:recordRun', {
        sessionId,
        data
      }),
      listSessions: () => call(chromeApi, 'journal:list'),
      deleteSession: sessionId => call(chromeApi, 'journal:delete', { sessionId }),
      loadTask: taskId => call(chromeApi, 'journal:loadTask', { taskId }),
      listTasks: () => call(chromeApi, 'journal:listTasks'),
      closeSegment: (sessionId, data) => call(chromeApi, 'journal:closeSegment', {
        sessionId,
        data
      }),
      replaceTaskSegment: (taskId, data) => call(
        chromeApi,
        'journal:replaceTaskSegment',
        { taskId, data }
      )
    });
  }

  return Object.freeze({ create });
});
