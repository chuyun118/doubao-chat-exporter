const test = require('node:test');
const assert = require('node:assert/strict');

const Observer = require('../structured-observer-main.js');

const pageUrl = 'https://www.doubao.com/chat/123';

function validPayload() {
  return {
    data: {
      cursor: 'cursor-secret-but-required',
      has_more: true,
      token: 'must-not-leak',
      messages: [
        {
          message_id: 'm1',
          role: 'user',
          content: { text: 'hello', internal: 'drop-me' },
          create_time: 1,
          branch_id: 'b1',
          is_selected: true,
          auth_header: 'must-not-leak'
        },
        {
          message_id: 'm2',
          role: 'assistant',
          content: { text: 'world' },
          create_time: 2,
          branch_id: 'b1',
          is_selected: true
        }
      ]
    }
  };
}

test('observer projects only bounded same-origin message candidates', () => {
  const event = Observer.projectJsonResponse({
    pageUrl,
    requestUrl: '/api/chat/history?conversation_id=123',
    payload: validPayload()
  });

  assert.deepEqual(Object.keys(event), [
    'protocol', 'requestPath', 'conversationHint', 'candidateArrays'
  ]);
  assert.equal(event.protocol, 2);
  assert.equal(event.requestPath, '/api/chat/history');
  assert.equal(event.conversationHint, '123');
  assert.equal(event.candidateArrays.length, 1);
  assert.equal(event.candidateArrays[0].arrayPath, 'data.messages');
  assert.deepEqual(event.candidateArrays[0].items[0], {
    message_id: 'm1',
    role: 'user',
    content: { text: 'hello' },
    create_time: 1,
    branch_id: 'b1',
    is_selected: true
  });
  assert.deepEqual(event.candidateArrays[0].cursorCandidates, [
    { path: 'data.cursor', value: 'cursor-secret-but-required' }
  ]);
  assert.deepEqual(event.candidateArrays[0].hasMoreCandidates, [
    { path: 'data.has_more', value: true }
  ]);
  assert.doesNotMatch(JSON.stringify(event), /token|auth_header|internal|drop-me|must-not-leak/);
});

test('observer ignores cross-origin and non-message payloads', () => {
  assert.equal(Observer.projectJsonResponse({
    pageUrl,
    requestUrl: 'https://evil.example/history',
    payload: validPayload()
  }), null);
  assert.equal(Observer.projectJsonResponse({
    pageUrl,
    requestUrl: '/api/config',
    payload: { data: { items: [{ label: 'not a message' }] } }
  }), null);
});

test('observer rejects arrays beyond traversal limits instead of truncating silently', () => {
  const payload = validPayload();
  payload.data.messages = Array.from({ length: 5001 }, (_, index) => ({
    message_id: `m${index}`,
    role: 'user',
    content: { text: `q${index}` }
  }));
  assert.equal(Observer.projectJsonResponse({ pageUrl, requestUrl: '/history', payload }), null);
});

test('observer installation is idempotent and leaves the original fetch response usable', async () => {
  const emitted = [];
  const originalFetch = async () => new Response(JSON.stringify(validPayload()), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
  const windowApi = {
    location: new URL(pageUrl),
    fetch: originalFetch,
    XMLHttpRequest: null,
    postMessage(message) { emitted.push(message); }
  };

  assert.equal(Observer.install(windowApi), true);
  const wrappedFetch = windowApi.fetch;
  assert.equal(Observer.install(windowApi), false);
  assert.equal(windowApi.fetch, wrappedFetch);

  const response = await windowApi.fetch('/api/chat/history?conversation_id=123');
  assert.deepEqual(await response.json(), validPayload());
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].type, 'COLA_DOUBAO_STRUCTURED_V2');
});

test('observer reads completed same-origin JSON XHR without changing its response', async () => {
  const emitted = [];
  class FakeXHR {
    constructor() {
      this.listeners = new Map();
      this.status = 0;
      this.responseType = 'json';
      this.response = null;
      this.responseURL = '';
    }

    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(listener);
    }

    open(_method, url) {
      this.requestUrl = url;
    }

    send() {
      this.status = 200;
      this.responseURL = new URL(this.requestUrl, pageUrl).href;
      this.response = validPayload();
      for (const listener of this.listeners.get('load') || []) listener.call(this);
    }

    getResponseHeader(name) {
      return name.toLowerCase() === 'content-type' ? 'application/json' : null;
    }
  }
  const windowApi = {
    location: new URL(pageUrl),
    fetch: null,
    XMLHttpRequest: FakeXHR,
    postMessage(message) { emitted.push(message); }
  };
  Observer.install(windowApi);

  const xhr = new windowApi.XMLHttpRequest();
  xhr.open('GET', '/api/chat/history?conversation_id=123');
  xhr.send();

  assert.deepEqual(xhr.response, validPayload());
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].candidateArrays[0].items[1].content.text, 'world');
});
