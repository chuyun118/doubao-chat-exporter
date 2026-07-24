(function attachDoubaoAdapter(root, factory) {
  const core = root.ColaChatExportCore || (
    typeof module !== 'undefined' && module.exports
      ? require('./chat-export-core.js')
      : null
  );
  const api = factory(core);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ColaDoubaoAdapter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createDoubaoAdapter(Core) {
  'use strict';

  const MESSAGE_WRAPPER_SELECTOR = [
    '[data-message-id]',
    '[data-testid="union_message"]'
  ].join(',');

  const STRONG_USER_MARKERS = [
    '[data-role="user"]',
    '[data-message-role="user"]',
    '[data-testid="send_message"]',
    '[data-testid="user_message"]',
    '[data-testid="user-message"]',
    '[class~="send-message"]',
    '[class~="send_message"]',
    '[class~="user-message"]',
    '[class~="user_message"]',
    '[class~="user-bubble"]'
  ].join(',');

  const WEAK_USER_MARKERS = [
    '[class*="send-message"]',
    '[class*="send_message"]',
    '[class*="send-msg"]',
    '[class*="user-message"]',
    '[class*="user_message"]',
    '[class*="user-bubble"]'
  ].join(',');

  const ASSISTANT_MARKERS = [
    '[data-role="assistant"]',
    '[data-message-role="assistant"]',
    '[data-testid="receive_message"]',
    '[data-testid="assistant_message"]',
    '[data-testid="assistant-message"]',
    '.flow-markdown-body',
    '[class*="assistant-message"]',
    '[class*="assistant_message"]',
    '[class~="assistant-message"]',
    '[class~="assistant_message"]'
  ].join(',');

  const ASSISTANT_BODY_SELECTORS = [
    '.flow-markdown-body',
    '[data-testid="message_text_content"]',
    '[data-testid="assistant_message_content"]',
    '[data-testid="receive_message"]'
  ].join(',');

  const USER_BODY_SELECTORS = [
    '[data-testid="message_text_content"]',
    '[data-testid="send_message_content"]',
    '[data-testid="send_message"]',
    '[class~="whitespace-pre-wrap"]',
    '[class*="send-message"]',
    '[class*="send_message"]',
    '[class*="send-msg"]',
    '[class*="user-bubble"]'
  ].join(',');

  const FALLBACK_BODY_SELECTORS = [
    '.flow-markdown-body',
    '[class~="markdown-body"]',
    '[class*="markdown-body"]',
    '[class~="whitespace-pre-wrap"]',
    '[data-testid="message_text_content"]',
    '[class~="message-content"]'
  ].join(',');

  const USER_UTILITY_ROOT_SELECTORS = [
    'button',
    '[role="button"]',
    '[aria-hidden="true"]',
    '[class*="feedback"]',
    '[class*="action-bar"]',
    '[class*="message-action"]',
    '[class*="toolbar"]',
    '[class*="operation"]',
    '[class*="copy-button"]',
    '[class*="copy-action"]'
  ].join(',');

  const ASSISTANT_EXCLUDED_ANCESTORS = [
    '[class*="think-block"]',
    '[class*="thinking"]',
    '[class*="citation"]',
    '[class*="reference"]',
    '[class*="source-list"]'
  ].join(',');

  const REMOVE_SELECTORS = [
    'script',
    'style',
    'button',
    'svg',
    'img',
    'video',
    'audio',
    '[class*="avatar"]',
    '[class*="time"]',
    '[class*="tool"]',
    '[class*="feedback"]',
    '[class*="toolbar"]',
    '[class*="operation"]',
    '[class*="copy-button"]',
    '[class*="copy-action"]',
    '[class*="action-bar"]',
    '[class*="message-action"]',
    '[class*="think-block"]',
    '[class*="thinking"]',
    '[class*="citation"]',
    '[class*="reference"]',
    '[class*="source-list"]',
    '[class*="image-box"]',
    '[class*="image-grid"]',
    '[class*="attachment"]',
    '[class*="file-card"]',
    '[data-plugin-identifier="10040"]',
    '[data-plugin-identifier="10052"]',
    '[aria-hidden="true"]'
  ];

  function normalizedExplicitRole(value) {
    const role = String(value || '').trim().toLowerCase();
    if (role === 'user' || role === 'human') return 'user';
    if (role === 'assistant' || role === 'bot' || role === 'ai') return 'assistant';
    return null;
  }

  function detectRoleFromSignals(signals = {}) {
    const explicitRole = normalizedExplicitRole(signals.explicitRole);
    if (explicitRole) return explicitRole;

    const hasStrongUserMarker = Boolean(
      signals.hasStrongUserMarker ?? signals.hasUserMarker
    );
    const hasAssistantMarker = Boolean(
      signals.hasAssistantMarker ?? signals.hasAssistantMarkdown
    );
    if (hasStrongUserMarker) return 'user';
    if (hasAssistantMarker) return 'assistant';

    if (signals.hasWeakUserMarker) return 'user';

    const containerWidth = Number(signals.containerWidth || 0);
    const leftGap = Number(signals.leftGap);
    const rightGap = Number(signals.rightGap);
    if (
      containerWidth > 0 &&
      Number.isFinite(leftGap) &&
      Number.isFinite(rightGap) &&
      rightGap <= 24 &&
      leftGap >= Math.max(96, containerWidth * 0.2)
    ) {
      return 'user';
    }

    return 'unknown';
  }

  function findScrollContainer() {
    const firstWrapper = document.querySelector(MESSAGE_WRAPPER_SELECTOR);
    let node = firstWrapper?.parentElement || null;
    while (node && node !== document.body) {
      if (node.clientHeight > 100 && node.scrollHeight > node.clientHeight + 20) {
        return node;
      }
      node = node.parentElement;
    }

    const selectors = [
      '[class*="v_list_scroller"]',
      '[data-testid="flow_chat_page"]',
      '[class*="message-list"]',
      '[class*="chat-container"]',
      'main'
    ];
    for (const selector of selectors) {
      const candidate = document.querySelector(selector);
      if (
        candidate &&
        candidate.clientHeight > 100 &&
        candidate.scrollHeight > candidate.clientHeight + 20 &&
        candidate.querySelector(MESSAGE_WRAPPER_SELECTOR)
      ) {
        return candidate;
      }
    }
    return null;
  }

  function canonicalWrappers() {
    return Array.from(document.querySelectorAll(MESSAGE_WRAPPER_SELECTOR)).filter(wrapper => {
      return !wrapper.querySelector(MESSAGE_WRAPPER_SELECTOR);
    });
  }

  function probeLeafRoots(wrapper, selector) {
    const candidates = [
      ...(wrapper.matches(selector) ? [wrapper] : []),
      ...Array.from(wrapper.querySelectorAll(selector))
    ];
    return candidates.filter(candidate => !candidates.some(other => (
      other !== candidate && candidate.contains(other)
    )));
  }

  function probeGeometry(nodes, containerRect) {
    const rects = Array.from(nodes || []).map(node => node.getBoundingClientRect());
    if (!rects.length) return null;
    const top = Math.min(...rects.map(rect => rect.top));
    const bottom = Math.max(...rects.map(rect => rect.bottom));
    return {
      top: Math.round(top - containerRect.top),
      bottom: Math.round(bottom - containerRect.top),
      height: Math.round(bottom - top)
    };
  }

  function probeTransformFingerprint(wrapper, scrollContainer) {
    const parts = [];
    let node = wrapper.parentElement;
    let level = 0;
    while (node && node !== scrollContainer && level < 20) {
      const style = wrapper.ownerDocument.defaultView.getComputedStyle(node);
      if (style.transform && style.transform !== 'none') {
        parts.push([level, style.transform, style.position, style.top].join(':'));
      }
      node = node.parentElement;
      level += 1;
    }
    return parts.length ? parts.join('|') : 'none';
  }

  function collectVirtualListProbeSnapshot() {
    const scrollContainer = findScrollContainer();
    if (!scrollContainer) throw new Error('scroll_container_missing');
    const containerRect = scrollContainer.getBoundingClientRect();
    const wrappers = canonicalWrappers();
    const items = wrappers.flatMap(wrapper => {
      const signals = signalsFor(wrapper, scrollContainer);
      const detectedRole = detectRoleFromSignals(signals);
      const sourceId = wrapper.getAttribute('data-message-id') || null;
      const wrapperGeometry = probeGeometry([wrapper], containerRect);
      const transformFingerprint = probeTransformFingerprint(wrapper, scrollContainer);
      const entries = [];
      const userRoots = detectedRole === 'user'
        ? probeLeafRoots(wrapper, USER_BODY_SELECTORS)
        : [];
      const assistantRoots = probeLeafRoots(wrapper, ASSISTANT_BODY_SELECTORS).filter(root => (
        !userRoots.some(userRoot => userRoot === root || userRoot.contains(root))
      ));
      if (userRoots.length) {
        entries.push({
          sourceId,
          sourceKey: sourceId ? `${sourceId}\u0000user` : null,
          role: 'user',
          wrapper: wrapperGeometry,
          content: probeGeometry(userRoots, containerRect),
          transformFingerprint
        });
      }
      if (assistantRoots.length) {
        entries.push({
          sourceId,
          sourceKey: sourceId ? `${sourceId}\u0000assistant` : null,
          role: 'assistant',
          wrapper: wrapperGeometry,
          content: probeGeometry(assistantRoots, containerRect),
          transformFingerprint
        });
      }
      if (!entries.length) {
        entries.push({
          sourceId,
          sourceKey: sourceId ? `${sourceId}\u0000unknown` : null,
          role: 'unknown',
          wrapper: wrapperGeometry,
          content: null,
          transformFingerprint
        });
      }
      return entries;
    });
    return {
      containerToken: scrollContainer,
      wrapperCount: wrappers.length,
      scroll: {
        scrollTop: Number(scrollContainer.scrollTop),
        scrollHeight: Number(scrollContainer.scrollHeight),
        clientHeight: Number(scrollContainer.clientHeight)
      },
      items
    };
  }

  function explicitRoleFor(wrapper) {
    return wrapper.getAttribute('data-message-role') ||
      wrapper.getAttribute('data-role') ||
      wrapper.getAttribute('role-type') ||
      null;
  }

  function signalsFor(wrapper, scrollContainer) {
    const wrapperRect = wrapper.getBoundingClientRect();
    const containerRect = scrollContainer?.getBoundingClientRect?.() || {
      left: 0,
      right: document.documentElement.clientWidth,
      width: document.documentElement.clientWidth
    };
    const explicitRole = explicitRoleFor(wrapper);
    const hasStrongUserMarker = Boolean(
      wrapper.matches(STRONG_USER_MARKERS) || wrapper.querySelector(STRONG_USER_MARKERS)
    );
    const hasWeakUserMarker = Boolean(
      wrapper.matches(WEAK_USER_MARKERS) || wrapper.querySelector(WEAK_USER_MARKERS)
    );
    const hasAssistantMarker = Boolean(
      wrapper.matches(ASSISTANT_MARKERS) || wrapper.querySelector(ASSISTANT_MARKERS)
    );
    const renderEngines = Array.from(wrapper.querySelectorAll('[data-render-engine]'))
      .concat(wrapper.matches('[data-render-engine]') ? [wrapper] : [])
      .map(node => node.getAttribute('data-render-engine'))
      .filter((value, index, values) => value && values.indexOf(value) === index);
    const pluginIdentifiers = Array.from(
      wrapper.querySelectorAll('[data-plugin-identifier]')
    )
      .concat(wrapper.matches('[data-plugin-identifier]') ? [wrapper] : [])
      .map(node => node.getAttribute('data-plugin-identifier'))
      .filter((value, index, values) => value && values.indexOf(value) === index);

    return {
      explicitRole,
      hasStrongUserMarker,
      hasWeakUserMarker,
      hasAssistantMarker,
      renderEngines,
      pluginIdentifiers,
      leftGap: Math.max(0, wrapperRect.left - containerRect.left),
      rightGap: Math.max(0, containerRect.right - wrapperRect.right),
      containerWidth: containerRect.width
    };
  }

  function uniqueCandidates(wrapper, selectors) {
    const candidates = [];
    if (wrapper.matches(selectors)) candidates.push(wrapper);
    candidates.push(...Array.from(wrapper.querySelectorAll(selectors)));
    return candidates.filter(candidate => {
      return !candidates.some(other => other !== candidate && candidate.contains(other));
    });
  }

  function candidateDisposition(role, hasContentRoot) {
    if (role === 'unknown') return hasContentRoot ? 'block' : 'ignore';
    return hasContentRoot ? 'parse' : 'block';
  }

  function candidateRootMode(role, candidateCount) {
    if (candidateCount === 0) return 'none';
    if (candidateCount === 1) return 'candidate';
    return role === 'user' ? 'ambiguous' : 'wrapper';
  }

  function textChildren(node) {
    return Array.from(node.childNodes || []).map(child => nodeToMarkdown(child)).join('');
  }

  function ensureBlock(value) {
    const content = String(value || '').trim();
    return content ? `${content}\n\n` : '';
  }

  function prefixLines(value, prefix) {
    return String(value || '').trim().split('\n').map(line => `${prefix}${line}`).join('\n');
  }

  function nodeToMarkdown(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.textContent || '';
    if (node.nodeType !== 1) return '';

    const tag = node.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    if (/^h[1-6]$/.test(tag)) {
      return ensureBlock(`${'#'.repeat(Number(tag[1]))} ${textChildren(node).trim()}`);
    }
    if (tag === 'pre') {
      const code = node.querySelector('code');
      const raw = (code || node).textContent || '';
      const languageClass = String(code?.className || '').match(/(?:language-|lang-)([\w+-]+)/);
      const language = languageClass ? languageClass[1] : '';
      return `\n\n\`\`\`${language}\n${raw.replace(/\n$/, '')}\n\`\`\`\n\n`;
    }
    if (tag === 'code') return `\`${textChildren(node)}\``;
    if (tag === 'a') {
      const label = textChildren(node).trim();
      return label;
    }
    if (tag === 'strong' || tag === 'b') return `**${textChildren(node)}**`;
    if (tag === 'em' || tag === 'i') return `*${textChildren(node)}*`;
    if (tag === 'blockquote') return ensureBlock(prefixLines(textChildren(node), '> '));
    if (tag === 'li') return `- ${textChildren(node).trim()}\n`;
    if (tag === 'ul' || tag === 'ol') return ensureBlock(textChildren(node));
    if (tag === 'tr') {
      const cells = Array.from(node.children).map(cell => textChildren(cell).trim());
      return cells.length ? `| ${cells.join(' | ')} |\n` : '';
    }
    if (tag === 'table') return ensureBlock(textChildren(node));
    if (['p', 'div', 'section', 'article'].includes(tag)) return ensureBlock(textChildren(node));
    return textChildren(node);
  }

  function contentToMarkdown(contentRoot) {
    const clone = contentRoot.cloneNode(true);
    for (const selector of REMOVE_SELECTORS) {
      clone.querySelectorAll(selector).forEach(element => element.remove());
    }
    return Core.normalizeMarkdown(nodeToMarkdown(clone));
  }

  function substantiveCandidateGroups(wrapper, selectors) {
    const groups = new Map();
    uniqueCandidates(wrapper, selectors).forEach(root => {
      if (root.matches(USER_UTILITY_ROOT_SELECTORS)) return;
      const contentMarkdown = contentToMarkdown(root);
      if (!contentMarkdown) return;
      const contentHash = Core.hashString(contentMarkdown);
      if (!groups.has(contentHash)) {
        groups.set(contentHash, { root, contentMarkdown, contentHash });
      }
    });
    return Array.from(groups.values());
  }

  function resolveUserContent(wrapper) {
    const preferredGroups = substantiveCandidateGroups(wrapper, USER_BODY_SELECTORS);
    if (preferredGroups.length === 1) {
      return { status: 'accepted', ...preferredGroups[0] };
    }
    if (preferredGroups.length > 1) {
      return { status: 'ambiguous', distinctCount: preferredGroups.length };
    }

    const fallbackGroups = substantiveCandidateGroups(wrapper, FALLBACK_BODY_SELECTORS);
    if (fallbackGroups.length === 1) {
      return { status: 'accepted', ...fallbackGroups[0] };
    }
    if (fallbackGroups.length > 1) {
      return { status: 'ambiguous', distinctCount: fallbackGroups.length };
    }
    return { status: 'empty', distinctCount: 0 };
  }

  function structuralSignature(signals) {
    return [
      signals.explicitRole || '',
      signals.hasStrongUserMarker ? 'strong-user-marker' : '',
      signals.hasAssistantMarker ? 'assistant-marker' : '',
      signals.hasWeakUserMarker ? 'weak-user-marker' : ''
    ].filter(Boolean).join('|');
  }

  function roleEvidence(signals, channel) {
    return {
      channel,
      explicitRole: normalizedExplicitRole(signals.explicitRole),
      hasStrongUserMarker: Boolean(signals.hasStrongUserMarker),
      hasWeakUserMarker: Boolean(signals.hasWeakUserMarker),
      hasAssistantMarker: Boolean(signals.hasAssistantMarker),
      leftGap: Number(signals.leftGap || 0),
      rightGap: Number(signals.rightGap || 0),
      containerWidth: Number(signals.containerWidth || 0),
      renderEngines: Object.freeze(Array.from(signals.renderEngines || [])),
      pluginIdentifiers: Object.freeze(Array.from(signals.pluginIdentifiers || []))
    };
  }

  function visibilityEvidence(
    wrapper,
    contentRoots,
    scrollContainer,
    wrapperIndex,
    geometryKind
  ) {
    const wrapperRect = wrapper.getBoundingClientRect();
    const containerRect = scrollContainer?.getBoundingClientRect?.() || { top: 0 };
    const roots = Array.from(contentRoots || []);
    const rootRects = roots.map(root => root.getBoundingClientRect());
    const containerTop = Number(containerRect.top || 0);
    const wrapperTop = Number(wrapperRect.top || 0);
    const wrapperBottom = Number(wrapperRect.bottom || 0);
    const contentTop = Math.min(...rootRects.map(rect => Number(rect.top || 0)));
    const contentBottom = Math.max(...rootRects.map(rect => Number(rect.bottom || 0)));
    return {
      insideSelectedScrollContainer: isInsideSelectedScrollContainer(
        wrapper,
        scrollContainer
      ),
      wrapperIndex,
      top: wrapperTop,
      bottom: wrapperBottom,
      geometryProtocol: 2,
      geometryKind,
      wrapperTopInContainer: wrapperTop - containerTop,
      wrapperBottomInContainer: wrapperBottom - containerTop,
      contentTopInContainer: contentTop - containerTop,
      contentBottomInContainer: contentBottom - containerTop,
      contentRootCount: roots.length
    };
  }

  function isExcludedAssistantBody(body, wrapper) {
    const excludedAncestor = body.closest(ASSISTANT_EXCLUDED_ANCESTORS);
    return Boolean(excludedAncestor && wrapper.contains(excludedAncestor));
  }

  function isInsideAcceptedUserRoot(body, acceptedRoot) {
    return Boolean(acceptedRoot && (body === acceptedRoot || acceptedRoot.contains(body)));
  }

  function hasDefinitiveUserEvidence(signals) {
    const explicitRole = normalizedExplicitRole(signals.explicitRole);
    return explicitRole === 'user' || (!explicitRole && signals.hasStrongUserMarker);
  }

  function compareDocumentOrder(left, right) {
    if (left.orderNode === right.orderNode) return 0;
    const position = left.orderNode.compareDocumentPosition(right.orderNode);
    if (position & 4) return -1;
    if (position & 2) return 1;
    return 0;
  }

  function formattingEvidence(root) {
    return {
      blockCount: root.querySelectorAll('p, div, section, article, blockquote, pre, li').length,
      boldCount: root.querySelectorAll('strong, b').length,
      headingCount: root.querySelectorAll('h1, h2, h3, h4, h5, h6').length,
      listCount: root.querySelectorAll('ul, ol').length,
      codeCount: root.querySelectorAll('pre, code').length
    };
  }

  function assistantSignature(mode, evidence) {
    return [
      `assistant-${mode}`,
      `blocks=${evidence.blockCount}`,
      `bold=${evidence.boldCount}`,
      `headings=${evidence.headingCount}`,
      `lists=${evidence.listCount}`,
      `code=${evidence.codeCount}`
    ].join('|');
  }

  function isInsideSelectedScrollContainer(wrapper, scrollContainer) {
    return Boolean(scrollContainer && scrollContainer.contains(wrapper));
  }

  function isUtilityWrapper(wrapper) {
    return Boolean(
      wrapper.matches(ASSISTANT_EXCLUDED_ANCESTORS) ||
      wrapper.closest(ASSISTANT_EXCLUDED_ANCESTORS)
    );
  }

  function collectStructureHints(wrappers) {
    const testIds = new Set();
    const classTokens = new Set();
    wrappers.slice(0, 4).forEach(wrapper => {
      const queue = [wrapper];
      let visited = 0;
      while (queue.length > 0 && visited < 40) {
        const node = queue.shift();
        visited += 1;
        const testId = node.getAttribute?.('data-testid');
        if (testId && testIds.size < 8) testIds.add(testId);
        Array.from(node.classList || []).forEach(token => {
          if (
            classTokens.size < 12 &&
            /(answer|assistant|chat|content|flow|markdown|message|receive|reply)/i.test(token)
          ) {
            classTokens.add(token);
          }
        });
        queue.push(...Array.from(node.children || []));
      }
    });
    return {
      testIds: Array.from(testIds),
      classTokens: Array.from(classTokens)
    };
  }

  function formatAssistantProbe(probe = {}) {
    const selectorCounts = probe.selectorCounts || {};
    const structureHints = probe.structureHints || {};
    const hints = [
      structureHints.testIds?.length
        ? `testid=${structureHints.testIds.join('/')}`
        : '',
      structureHints.classTokens?.length
        ? `class=${structureHints.classTokens.join('/')}`
        : ''
    ].filter(Boolean).join('；') || '无';
    return [
      `AI候选 ${Number(probe.candidateBodyCount || 0)}`,
      `接收 ${Number(probe.acceptedBodyCount || 0)}`,
      `用户排除 ${Number(probe.userExcludedCount || 0)}`,
      `工具区排除 ${Number(probe.utilityExcludedCount || 0)}`,
      `边界回退 ${Number(probe.fallbackWrapperCount || 0)}`,
      `空回退 ${Number(probe.emptyFallbackCount || 0)}`,
      `工具包装 ${Number(probe.utilityWrapperCount || 0)}`,
      `未识别包装 ${Number(probe.unknownWrapperCount || 0)}`,
      `类型 flow=${Number(selectorCounts.flowMarkdown || 0)}` +
        `/text=${Number(selectorCounts.messageText || 0)}` +
        `/assistant=${Number(selectorCounts.assistantContent || 0)}` +
        `/receive=${Number(selectorCounts.receiveMessage || 0)}`,
      `结构 ${hints}`
    ].join(' · ');
  }

  function collectOrderedEntries(batchIndex = 0) {
    if (!Core) throw new Error('ColaChatExportCore is not loaded');
    const scrollContainer = findScrollContainer();
    const wrapperRecords = canonicalWrappers().map((wrapper, wrapperIndex) => ({
      wrapper,
      wrapperIndex,
      signals: signalsFor(wrapper, scrollContainer)
    }));
    const wrapperRecordByNode = new Map(
      wrapperRecords.map(record => [record.wrapper, record])
    );
    const entries = [];
    const diagnostics = [];
    const nonUserWrappers = [];
    const acceptedUserRoots = new Map();
    const blockedUserWrappers = new Set();

    // 角色证据只决定是否尝试用户通道；正文根节点在清理、去空、去重后单独裁决。
    wrapperRecords.forEach(({ wrapper, wrapperIndex, signals }) => {
      const role = detectRoleFromSignals(signals);
      const explicitRole = normalizedExplicitRole(signals.explicitRole);
      const shouldTryUserChannel = role === 'user' || (
        !explicitRole && signals.hasWeakUserMarker
      );
      if (!shouldTryUserChannel) {
        nonUserWrappers.push(wrapper);
        return;
      }

      const resolution = resolveUserContent(wrapper);
      if (resolution.status === 'ambiguous') {
        blockedUserWrappers.add(wrapper);
        diagnostics.push({
          code: 'ambiguous_content_root',
          sourceId: wrapper.getAttribute('data-message-id') || null,
          wrapperIndex,
          evidence: structuralSignature(signals)
        });
        return;
      }

      if (resolution.status === 'empty') {
        if (!hasDefinitiveUserEvidence(signals)) {
          nonUserWrappers.push(wrapper);
          return;
        }
        blockedUserWrappers.add(wrapper);
        diagnostics.push({
          code: 'empty_content',
          sourceId: wrapper.getAttribute('data-message-id') || null,
          wrapperIndex
        });
        return;
      }

      const { root: contentRoot, contentMarkdown } = resolution;
      acceptedUserRoots.set(wrapper, contentRoot);

      entries.push({
        orderNode: contentRoot,
        roleEvidence: roleEvidence(signals, 'user_wrapper'),
        visibilityEvidence: visibilityEvidence(
          wrapper,
          [contentRoot],
          scrollContainer,
          wrapperIndex,
          'content_roots'
        ),
        message: Core.createMessage({
          role: 'user',
          sourceId: wrapper.getAttribute('data-message-id') || null,
          contentMarkdown,
          structuralSignature: structuralSignature(signals),
          batchIndex,
          positionInBatch: wrapperIndex
        })
      });
    });

    // 豆包通道直接锚定最终 Markdown 正文，不复用用户包装层规则。
    const assistantGroups = new Map();
    const assistantProbe = {
      candidateBodyCount: 0,
      userExcludedCount: 0,
      utilityExcludedCount: 0,
      acceptedBodyCount: 0,
      acceptedGroupCount: 0,
      emptyGroupCount: 0,
      fallbackWrapperCount: 0,
      emptyFallbackCount: 0,
      utilityWrapperCount: 0,
      unknownWrapperCount: nonUserWrappers.length,
      structureHints: collectStructureHints(nonUserWrappers),
      selectorCounts: {
        flowMarkdown: 0,
        messageText: 0,
        assistantContent: 0,
        receiveMessage: 0
      }
    };
    Array.from(document.querySelectorAll(ASSISTANT_BODY_SELECTORS)).forEach(body => {
      assistantProbe.candidateBodyCount += 1;
      if (body.matches('.flow-markdown-body')) assistantProbe.selectorCounts.flowMarkdown += 1;
      if (body.matches('[data-testid="message_text_content"]')) {
        assistantProbe.selectorCounts.messageText += 1;
      }
      if (body.matches('[data-testid="assistant_message_content"]')) {
        assistantProbe.selectorCounts.assistantContent += 1;
      }
      if (body.matches('[data-testid="receive_message"]')) {
        assistantProbe.selectorCounts.receiveMessage += 1;
      }

      const wrapper = body.closest('[data-message-id]');
      if (!wrapper || !wrapperRecordByNode.has(wrapper)) return;
      if (isInsideAcceptedUserRoot(body, acceptedUserRoots.get(wrapper))) {
        assistantProbe.userExcludedCount += 1;
        return;
      }
      if (isExcludedAssistantBody(body, wrapper)) {
        assistantProbe.utilityExcludedCount += 1;
        return;
      }
      assistantProbe.acceptedBodyCount += 1;
      if (!assistantGroups.has(wrapper)) assistantGroups.set(wrapper, []);
      assistantGroups.get(wrapper).push(body);
    });
    assistantProbe.acceptedGroupCount = assistantGroups.size;

    wrapperRecords.forEach(({ wrapper, wrapperIndex, signals }) => {
      const knownBodies = assistantGroups.get(wrapper) || [];
      const leafBodies = knownBodies.filter(body => {
        return !knownBodies.some(other => other !== body && body.contains(other));
      });
      if (leafBodies.length === 0) {
        if (acceptedUserRoots.has(wrapper) || blockedUserWrappers.has(wrapper)) return;
        if (!isInsideSelectedScrollContainer(wrapper, scrollContainer)) return;
        if (isUtilityWrapper(wrapper)) {
          assistantProbe.utilityWrapperCount += 1;
          return;
        }
        assistantProbe.fallbackWrapperCount += 1;
      }

      const roots = leafBodies.length > 0 ? leafBodies : [wrapper];
      const contentMarkdown = Core.normalizeMarkdown(
        roots.map(root => contentToMarkdown(root)).filter(Boolean).join('\n\n')
      );
      if (!contentMarkdown) {
        assistantProbe.emptyGroupCount += 1;
        if (leafBodies.length === 0) assistantProbe.emptyFallbackCount += 1;
        diagnostics.push({
          code: 'empty_assistant_content',
          sourceId: wrapper.getAttribute('data-message-id') || null
        });
        return;
      }

      const evidence = formattingEvidence(roots[0]);
      entries.push({
        orderNode: roots[0],
        roleEvidence: roleEvidence(signals, 'assistant_body'),
        visibilityEvidence: visibilityEvidence(
          wrapper,
          roots,
          scrollContainer,
          wrapperIndex,
          leafBodies.length > 0 ? 'content_roots' : 'wrapper_fallback'
        ),
        message: Core.createMessage({
          role: 'assistant',
          sourceId: wrapper.getAttribute('data-message-id') || null,
          contentMarkdown,
          contentUnits: Core.createContentUnits(contentMarkdown),
          fragmentProtocol: 1,
          structuralSignature: assistantSignature(
            leafBodies.length > 0 ? 'known-body' : 'wrapper-fallback',
            evidence
          ),
          batchIndex,
          positionInBatch: wrapperIndex
        })
      });
    });

    entries.sort(compareDocumentOrder);
    const orderedEntries = entries.map((entry, index) => ({
      ...entry,
      message: {
        ...entry.message,
        positionInBatch: index
      }
    }));

    return {
      entries: orderedEntries,
      diagnostics,
      wrapperCount: wrapperRecords.length,
      assistantProbe,
      scrollContainer
    };
  }

  function collectVisibleOccurrences(batchIndex = 0) {
    const result = collectOrderedEntries(batchIndex);
    return {
      occurrences: result.entries.map(entry => ({
        ...entry.message,
        roleEvidence: entry.roleEvidence,
        visibilityEvidence: entry.visibilityEvidence
      })),
      diagnostics: result.diagnostics,
      wrapperCount: result.wrapperCount,
      assistantProbe: result.assistantProbe,
      scrollContainer: result.scrollContainer
    };
  }

  function collectVisibleBatch(batchIndex = 0) {
    const result = collectOrderedEntries(batchIndex);
    return {
      messages: Core.collapseAssistantRuns(result.entries.map(entry => entry.message)),
      diagnostics: result.diagnostics,
      wrapperCount: result.wrapperCount,
      assistantProbe: result.assistantProbe,
      scrollContainer: result.scrollContainer
    };
  }

  function oldestFingerprint(batch) {
    const first = batch?.messages?.[0];
    return first ? Core.logicalMessageToken(first) : '';
  }

  function diagnoseStructure() {
    const scrollContainer = findScrollContainer();
    const batch = collectVisibleBatch(-1);
    return {
      wrapperCount: batch.wrapperCount,
      parsedCount: batch.messages.length,
      roleCounts: batch.messages.reduce((counts, message) => {
        counts[message.role] = (counts[message.role] || 0) + 1;
        return counts;
      }, {}),
      messageIdKinds: Array.from(new Set(batch.messages.map(message => {
        if (!message.sourceId) return 'missing';
        return /^\d+$/.test(message.sourceId) ? 'numeric' : 'nonnumeric';
      }))),
      scroll: scrollContainer ? {
        scrollTop: Math.round(scrollContainer.scrollTop),
        scrollHeight: scrollContainer.scrollHeight,
        clientHeight: scrollContainer.clientHeight
      } : null,
      diagnosticCodes: batch.diagnostics.map(item => item.code)
    };
  }

  return {
    detectRoleFromSignals,
    candidateDisposition,
    candidateRootMode,
    findScrollContainer,
    collectVirtualListProbeSnapshot,
    collectVisibleBatch,
    collectVisibleOccurrences,
    oldestFingerprint,
    diagnoseStructure,
    formatAssistantProbe
  };
});
