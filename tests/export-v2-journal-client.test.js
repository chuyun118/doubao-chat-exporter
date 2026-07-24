const test = require('node:test');
const assert = require('node:assert/strict');

const Client = require('../export-v2-journal-client.js');

test('journal client sends versioned actions and payloads', async () => {
  const calls = [];
  const chromeApi = {
    runtime: {
      sendMessage: async request => {
        calls.push(request);
        return { ok: true, result: { accepted: request.action } };
      }
    }
  };
  const client = Client.create(chromeApi);

  await client.createTask({ taskId: 'task-1' });
  assert.deepEqual(await client.createSession({ sessionId: 's1' }), {
    accepted: 'journal:create'
  });
  await client.appendBatch('s1', { batch: { batchId: 'b1' } });
  await client.freezeSession('s1', { topEvidence: { kind: 'top' } });
  await client.reopenSession('s1', { reasonCode: 'false_dom_top_after_page_freeze' });
  await client.markTopPending('s1', {
    kind: 'dom_top_requires_confirmation', batchIndex: 8
  });
  await client.setCapturePhase('s1', { capturePhase: 'capturing_gap' });
  await client.loadEvidence('s1');
  await client.recordRun('s1', { runId: 'r1' });
  await client.listSessions();
  await client.deleteSession('s1');
  await client.loadTask('task-1');
  await client.listTasks();
  await client.closeSegment('s1', { completeTurnCount: 600 });
  await client.replaceTaskSegment('task-1', {
    segmentIndex: 0, replacementSessionId: 's2'
  });

  assert.deepEqual(calls, [
    { action: 'journal:createTask', payload: { taskId: 'task-1' } },
    { action: 'journal:create', payload: { sessionId: 's1' } },
    { action: 'journal:append', payload: { sessionId: 's1', data: { batch: { batchId: 'b1' } } } },
    { action: 'journal:freeze', payload: { sessionId: 's1', data: { topEvidence: { kind: 'top' } } } },
    { action: 'journal:reopen', payload: {
      sessionId: 's1', data: { reasonCode: 'false_dom_top_after_page_freeze' }
    } },
    { action: 'journal:topPending', payload: {
      sessionId: 's1',
      data: { kind: 'dom_top_requires_confirmation', batchIndex: 8 }
    } },
    { action: 'journal:setCapturePhase', payload: {
      sessionId: 's1', data: { capturePhase: 'capturing_gap' }
    } },
    { action: 'journal:load', payload: { sessionId: 's1' } },
    { action: 'journal:recordRun', payload: { sessionId: 's1', data: { runId: 'r1' } } },
    { action: 'journal:list', payload: {} },
    { action: 'journal:delete', payload: { sessionId: 's1' } },
    { action: 'journal:loadTask', payload: { taskId: 'task-1' } },
    { action: 'journal:listTasks', payload: {} },
    { action: 'journal:closeSegment', payload: {
      sessionId: 's1', data: { completeTurnCount: 600 }
    } },
    { action: 'journal:replaceTaskSegment', payload: {
      taskId: 'task-1', data: { segmentIndex: 0, replacementSessionId: 's2' }
    } }
  ]);
});

test('journal client rejects sanitized RPC failures', async () => {
  const client = Client.create({
    runtime: { sendMessage: async () => ({ ok: false, code: 'sender_not_allowed' }) }
  });
  await assert.rejects(client.listSessions(), { message: 'sender_not_allowed' });
});
