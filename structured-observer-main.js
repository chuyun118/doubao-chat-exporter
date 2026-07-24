(function attachStructuredObserver(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaDoubaoStructuredObserver = api;
  if (root.window === root && root.location?.origin === 'https://www.doubao.com') {
    api.install(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createStructuredObserver() {
  'use strict';

  const PROTOCOL = 2;
  const EVENT_TYPE = 'COLA_DOUBAO_STRUCTURED_V2';
  const INSTALL_MARK = Symbol.for('cola.doubao.structured.v2');
  const XHR_OBSERVED_MARK = Symbol.for('cola.doubao.structured.v2.xhr');
  const MAX_DEPTH = 6;
  const MAX_ARRAY_ITEMS = 5000;
  const ALLOWED_KEYS = new Set([
    'message_id', 'id', 'conversation_message_id',
    'role', 'author', 'sender',
    'content', 'text', 'body', 'markdown',
    'create_time', 'sequence', 'order', 'timestamp',
    'branch_id', 'branch',
    'is_selected', 'selected', 'active'
  ]);

  function scalarAt(value, path) {
    return path.split('.').reduce((current, key) => current?.[key], value);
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

  function isMessageArray(items) {
    const sample = items.filter(item => item && typeof item === 'object').slice(0, 20);
    if (sample.length === 0) return false;
    return sample.some(item => {
      const paths = scalarPaths(item);
      const hasRole = paths.some(path => /(^|\.)(role|author|sender)$/.test(path));
      const hasText = paths.some(path => /(^|\.)(text|markdown)$/.test(path));
      return hasRole && hasText;
    });
  }

  function sanitizeItem(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 4) return null;
    const result = {};
    Object.entries(value).forEach(([key, child]) => {
      if (!ALLOWED_KEYS.has(key)) return;
      if (child == null || ['string', 'number', 'boolean'].includes(typeof child)) {
        result[key] = child;
      } else if (!Array.isArray(child)) {
        const nested = sanitizeItem(child, depth + 1);
        if (nested && Object.keys(nested).length > 0) result[key] = nested;
      }
    });
    return result;
  }

  function traverse(value, visitor, path = '', depth = 0, state = { oversized: false }) {
    if (!value || typeof value !== 'object' || depth > MAX_DEPTH || state.oversized) return;
    if (Array.isArray(value)) {
      if (value.length > MAX_ARRAY_ITEMS) {
        state.oversized = true;
        return;
      }
      visitor(value, path);
      value.forEach((child, index) => traverse(
        child,
        visitor,
        `${path}[${index}]`,
        depth + 1,
        state
      ));
      return;
    }
    Object.entries(value).forEach(([key, child]) => traverse(
      child,
      visitor,
      path ? `${path}.${key}` : key,
      depth + 1,
      state
    ));
  }

  function findNamedScalars(payload, names) {
    const found = [];
    function visit(value, path = '', depth = 0) {
      if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return;
      Object.entries(value).forEach(([key, child]) => {
        const childPath = path ? `${path}.${key}` : key;
        if (names.has(key) && ['string', 'number', 'boolean'].includes(typeof child)) {
          found.push({ path: childPath, value: child });
        } else if (!Array.isArray(child)) {
          visit(child, childPath, depth + 1);
        }
      });
    }
    visit(payload);
    return found;
  }

  function projectJsonResponse({ pageUrl, requestUrl, payload }) {
    let page;
    let request;
    try {
      page = new URL(String(pageUrl || ''));
      request = new URL(String(requestUrl || ''), page);
    } catch (_error) {
      return null;
    }
    if (request.origin !== page.origin || page.origin !== 'https://www.doubao.com') return null;
    if (!payload || typeof payload !== 'object') return null;

    const arrays = [];
    const state = { oversized: false };
    traverse(payload, (items, arrayPath) => {
      if (!isMessageArray(items)) return;
      arrays.push({
        arrayPath,
        items: items.map(item => sanitizeItem(item)).filter(Boolean)
      });
    }, '', 0, state);
    if (state.oversized || arrays.length === 0) return null;

    const cursorCandidates = findNamedScalars(payload, new Set(['cursor']));
    const hasMoreCandidates = findNamedScalars(
      payload,
      new Set(['has_more', 'hasMore'])
    );
    arrays.forEach(array => {
      array.cursorCandidates = cursorCandidates;
      array.hasMoreCandidates = hasMoreCandidates;
    });
    const conversationHint = request.searchParams.get('conversation_id') ||
      request.searchParams.get('conversationId') ||
      page.pathname.split('/').filter(Boolean).pop() || '';
    return {
      protocol: PROTOCOL,
      requestPath: request.pathname,
      conversationHint,
      candidateArrays: arrays
    };
  }

  function emit(windowApi, event) {
    if (!event) return;
    windowApi.postMessage({ type: EVENT_TYPE, ...event }, windowApi.location.origin);
  }

  function install(windowApi) {
    if (!windowApi || windowApi[INSTALL_MARK]) return false;
    Object.defineProperty(windowApi, INSTALL_MARK, { value: true });
    if (typeof windowApi.fetch === 'function') {
      const originalFetch = windowApi.fetch;
      windowApi.fetch = async function observedFetch(input, init) {
        const response = await originalFetch.call(this, input, init);
        try {
          const contentType = response.headers?.get?.('content-type') || '';
          if (response.ok && /json/i.test(contentType)) {
            response.clone().json().then(payload => emit(windowApi, projectJsonResponse({
              pageUrl: windowApi.location.href,
              requestUrl: typeof input === 'string' || input instanceof URL
                ? String(input)
                : input?.url,
              payload
            })), () => {});
          }
        } catch (_error) {
          // Observation must never change the page's fetch result.
        }
        return response;
      };
    }
    const xhrPrototype = windowApi.XMLHttpRequest?.prototype;
    if (xhrPrototype?.open) {
      const originalOpen = xhrPrototype.open;
      xhrPrototype.open = function observedOpen(method, url, ...rest) {
        if (!this[XHR_OBSERVED_MARK]) {
          Object.defineProperty(this, XHR_OBSERVED_MARK, { value: true });
          this.addEventListener('load', function observeCompletedXhr() {
            try {
              const contentType = this.getResponseHeader?.('content-type') || '';
              if (this.status < 200 || this.status >= 300 || !/json/i.test(contentType)) return;
              const payload = this.responseType === 'json'
                ? this.response
                : JSON.parse(this.responseText);
              emit(windowApi, projectJsonResponse({
                pageUrl: windowApi.location.href,
                requestUrl: this.responseURL || url,
                payload
              }));
            } catch (_error) {
              // Observation must never change XHR completion behavior.
            }
          });
        }
        return originalOpen.call(this, method, url, ...rest);
      };
    }
    return true;
  }

  return Object.freeze({ PROTOCOL, EVENT_TYPE, projectJsonResponse, install, scalarAt });
});
