// === 灵感记录器 - Content Script ===
// 豆包长对话使用单向分批采集；任何角色不明或批次缺口都会阻止正式导出。

(function initializeChatExporter() {
'use strict';

const ChatCore = globalThis.ColaChatExportCore;
const DoubaoAdapter = globalThis.ColaDoubaoAdapter;
const CHECKPOINT_PREFIX = 'doubaoExportCheckpoint:';
const MAX_BATCHES = 3000;
const POLL_INTERVAL_MS = 150;
const BATCH_TIMEOUT_MS = 8000;

let activeExportTask = null;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'colaExportPing') {
    sendResponse({
      ok: Boolean(ChatCore && DoubaoAdapter),
      protocol: 2,
      version: chrome.runtime.getManifest().version
    });
    return false;
  }

  if (request.action !== 'exportChat') return false;

  if (activeExportTask) {
    sendResponse({ text: '__ALREADY_RUNNING__' });
    return false;
  }

  sendResponse({ text: '__STARTED__' });
  activeExportTask = exportChatAsync(
    request.savePath || 'Cola-Inspirations',
    request.title || 'AI对话记录'
  ).finally(() => {
    activeExportTask = null;
  });
  return true;
});

async function exportChatAsync(savePath, title) {
  const progress = showProgress('准备导出对话...');

  try {
    const isDoubaoChat = Boolean(document.querySelector('[data-message-id]'));
    if (isDoubaoChat) {
      if (!ChatCore || !DoubaoAdapter) {
        throw new Error('导出组件未正确加载，请重新加载扩展后重试');
      }

      const result = await collectDoubaoConversation(progress);
      const markdown = ChatCore.serializeMarkdown(result.messages, {
        title,
        sourceUrl: window.location.href,
        sourceTitle: document.title,
        validation: result.validation,
        pixelBoundaryCertificates: result.diagnostics.pixelBoundaryCertificates
      });
      await downloadMarkdownDocument(markdown, title, savePath);
      progress.setSuccess(
        `✓ 导出完成：${result.validation.counts.total} 条，` +
        `${result.validation.counts.characters} 字符`
      );
    } else {
      const genericContent = extractGenericChat();
      if (!genericContent || genericContent.length < 10) {
        throw new Error('没有抓到可导出的对话内容');
      }
      const markdown = buildGenericMarkdown(genericContent, title);
      await downloadMarkdownDocument(markdown, title, savePath);
      progress.setSuccess('✓ 导出完成');
    }

    setTimeout(() => progress.remove(), 5000);
  } catch (error) {
    console.warn('[灵感记录器] 对话导出未完成', error);
    progress.setError(`导出未完成：${friendlyError(error)}`);
    setTimeout(() => progress.remove(), 12000);
  }
}

async function collectDoubaoConversation(progress) {
  const scrollContainer = DoubaoAdapter.findScrollContainer();
  if (!scrollContainer) throw exportError('scroll_container_missing');

  const startUrl = window.location.href;
  const exporterVersion = chrome.runtime.getManifest().version;
  const originalScrollTop = scrollContainer.scrollTop;
  const checkpointKey = checkpointKeyFor(startUrl);
  const checkpoint = await loadCheckpoint(checkpointKey);
  let messages = [];
  let batchCount = 0;
  let retries = 0;
  let gaps = [];
  let confirmedBottom = false;
  let confirmedTop = false;
  let lastBatch = null;
  let roleDiscovery = { progressingUserOnlyBatches: 0, shouldStop: false };
  let pixelBoundaryCertificates = 0;

  try {
    if (
      checkpoint?.status === 'in_progress' &&
      checkpoint.url === startUrl &&
      checkpoint.exporterVersion === exporterVersion
    ) {
      const restoredMessages = checkpoint.messages.map(message => ChatCore.createMessage(message));
      scrollContainer.scrollTop = clampScrollTop(scrollContainer, checkpoint.scrollTop);
      lastBatch = await waitForStableBatch(scrollContainer, '', checkpoint.batchCount || 0, false);
      assertBatchSafe(lastBatch);

      if (ChatCore.canResumeFromCheckpoint(restoredMessages, lastBatch.messages, {
        requireAssistantFragmentProtocol: true
      })) {
        messages = restoredMessages;
        batchCount = checkpoint.batchCount || 0;
        confirmedBottom = Boolean(checkpoint.confirmedBottom);
        pixelBoundaryCertificates = Number(checkpoint.pixelBoundaryCertificates || 0);
        progress.setText(`继续上次任务：已恢复 ${messages.length} 条消息`);
      } else {
        await clearCheckpoint(checkpointKey);
        lastBatch = null;
      }
    }

    if (messages.length === 0) {
      progress.setText('正在定位最后一条消息...');
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
      lastBatch = await waitForStableBatch(scrollContainer, '', 0, false);
      assertBatchSafe(lastBatch);
      if (lastBatch.messages.length === 0) throw exportError('empty_batch');

      messages = lastBatch.messages;
      batchCount = 1;
      confirmedBottom = isAtBottom(scrollContainer);
      if (!confirmedBottom) throw exportError('bottom_unconfirmed');
      await saveCheckpoint(checkpointKey, {
        url: startUrl,
        messages,
        batchCount,
        scrollTop: scrollContainer.scrollTop,
        confirmedBottom,
        originalScrollTop,
        status: 'in_progress',
        startedAt: new Date().toISOString(),
        pixelBoundaryCertificates,
        exporterVersion
      });
    }

    let previousOldest = DoubaoAdapter.oldestFingerprint(lastBatch);
    const preferredScrollStep = Math.max(120, Math.floor(scrollContainer.clientHeight * 0.55));
    let scrollStep = preferredScrollStep;

    while (batchCount < MAX_BATCHES) {
      if (window.location.href !== startUrl) throw exportError('page_changed');

      if (scrollContainer.scrollTop <= 1) {
        const newerBatch = lastBatch;
        const newerSnapshot = pixelBoundarySnapshot(newerBatch, scrollContainer, startUrl);
        const topResult = await confirmTopBoundary(scrollContainer, previousOldest, batchCount);
        lastBatch = topResult.batch;
        assertBatchSafe(lastBatch);

        let topMerge = ChatCore.mergeOlderBatch(messages, lastBatch.messages);
        let pixelCertificateReason = 'not_attempted';
        let pixelCertificateClassification = null;
        const olderSnapshot = pixelBoundarySnapshot(lastBatch, scrollContainer, startUrl);
        if (topMerge.gap && newerSnapshot.scrollTop - olderSnapshot.scrollTop <= 1.01) {
          const certification = ChatCore.certifyOneWayPixelBoundary({
            existingMessages: messages,
            olderSnapshot,
            newerSnapshot
          });
          pixelCertificateReason = certification.reason;
          pixelCertificateClassification = certification.classification || null;
          if (certification.certified) {
            topMerge = {
              messages: certification.messages,
              overlap: 0,
              gap: false,
              pixelAdjacency: true
            };
            pixelBoundaryCertificates += 1;
          }
        }
        if (topMerge.gap) {
          gaps.push(`top:${batchCount}`);
          throw exportError('batch_gap', {
            batchIndex: batchCount,
            failedScrollStep: Math.max(
              0,
              Math.round(newerSnapshot.scrollTop - olderSnapshot.scrollTop)
            ),
            bridgeAttemptCount: 0,
            smallestBridgeStep: 0,
            anchorTop: Math.round(newerSnapshot.scrollTop),
            finalTop: Math.round(olderSnapshot.scrollTop),
            pixelCertificateReason,
            ...(pixelCertificateClassification || {}),
            ...ChatCore.assistantBoundaryDiagnostics(lastBatch.messages, messages)
          });
        }
        messages = topMerge.messages;
        confirmedTop = topResult.confirmed;
        break;
      }

      const beforeTop = scrollContainer.scrollTop;
      const beforeState = {
        scrollTop: beforeTop,
        scrollHeight: scrollContainer.scrollHeight,
        oldest: previousOldest
      };
      const newerSnapshot = pixelBoundarySnapshot(lastBatch, scrollContainer, startUrl);
      scrollContainer.scrollTop = Math.max(0, beforeTop - scrollStep);
      let nextBatch = await waitForStableBatch(
        scrollContainer,
        previousOldest,
        batchCount,
        false
      );
      assertBatchSafe(nextBatch);
      let merge = ChatCore.mergeOlderBatch(messages, nextBatch.messages);
      let acceptedStep = scrollStep;
      let bridgeAttempts = [];
      let pixelCertificateReason = 'not_attempted';
      let pixelCertificateClassification = null;

      if (merge.gap) {
        const bridge = await ChatCore.resolveBatchGap({
          anchorTop: beforeTop,
          failedStep: scrollStep,
          initialBatch: nextBatch,
          initialMerge: merge,
          sampleAt: async attempt => {
            retries += 1;
            scrollContainer.scrollTop = clampScrollTop(scrollContainer, attempt.targetTop);
            const sampledBatch = await waitForStableBatch(
              scrollContainer,
              previousOldest,
              batchCount,
              false
            );
            assertBatchSafe(sampledBatch);
            return sampledBatch;
          },
          mergeBatch: sampledBatch => (
            ChatCore.mergeOlderBatch(messages, sampledBatch.messages)
          )
        });
        nextBatch = bridge.batch;
        merge = bridge.merge;
        bridgeAttempts = bridge.attempts;
        if (bridge.resolved) acceptedStep = bridge.acceptedStep;
      }

      const attemptedOnePixel = scrollStep <= 1 || bridgeAttempts.some(attempt => (
        attempt.scrollStep === 1
      ));
      if (merge.gap && attemptedOnePixel) {
        const olderSnapshot = pixelBoundarySnapshot(nextBatch, scrollContainer, startUrl);
        const certification = ChatCore.certifyOneWayPixelBoundary({
          existingMessages: messages,
          olderSnapshot,
          newerSnapshot
        });
        pixelCertificateReason = certification.reason;
        pixelCertificateClassification = certification.classification || null;
        if (certification.certified) {
          merge = {
            messages: certification.messages,
            overlap: 0,
            gap: false,
            pixelAdjacency: true
          };
          acceptedStep = 1;
          pixelBoundaryCertificates += 1;
        }
      }

      if (merge.gap) {
        gaps.push(`batch:${batchCount + 1}`);
        throw exportError('batch_gap', {
          batchIndex: batchCount,
          failedScrollStep: scrollStep,
          bridgeAttemptCount: bridgeAttempts.length,
          smallestBridgeStep: bridgeAttempts.at(-1)?.scrollStep || 0,
          anchorTop: Math.round(beforeTop),
          finalTop: Math.round(scrollContainer.scrollTop),
          pixelCertificateReason,
          ...(pixelCertificateClassification || {}),
          ...ChatCore.assistantBoundaryDiagnostics(nextBatch.messages, messages)
        });
      }

      const madeProgress = ChatCore.hasCollectionProgress(beforeState, {
        scrollTop: scrollContainer.scrollTop,
        scrollHeight: scrollContainer.scrollHeight,
        oldest: DoubaoAdapter.oldestFingerprint(nextBatch)
      });
      if (!madeProgress) throw exportError('scroll_stalled');

      messages = merge.messages;
      lastBatch = nextBatch;
      previousOldest = DoubaoAdapter.oldestFingerprint(nextBatch);
      scrollStep = ChatCore.nextAdaptiveScrollStep(acceptedStep, preferredScrollStep);
      batchCount += 1;

      roleDiscovery = ChatCore.nextRoleDiscoveryState(
        roleDiscovery,
        nextBatch.messages,
        madeProgress
      );
      if (roleDiscovery.shouldStop && ChatCore.countRoles(messages).assistant === 0) {
        throw exportError('assistant_discovery_failed', {
          batchIndex: batchCount - 1,
          assistantProbe: nextBatch.assistantProbe
        });
      }

      const roleCounts = ChatCore.countRoles(messages);
      progress.setText(
        `向上收集中：我的消息 ${roleCounts.user} 条 · ` +
        `豆包回复 ${roleCounts.assistant} 条 · ${batchCount} 批` +
        (retries ? ` · 重试 ${retries}` : '') +
        (pixelBoundaryCertificates ? ` · 边界证明 ${pixelBoundaryCertificates}` : '')
      );

      await saveCheckpoint(checkpointKey, {
        url: startUrl,
        messages,
        batchCount,
        scrollTop: scrollContainer.scrollTop,
        confirmedBottom,
        originalScrollTop,
        status: 'in_progress',
        pixelBoundaryCertificates,
        exporterVersion
      });
    }

    if (batchCount >= MAX_BATCHES && !confirmedTop) {
      throw exportError('safety_limit');
    }

    const validation = ChatCore.validateSequence(messages, {
      confirmedTop,
      confirmedBottom,
      gaps,
      requireBothRoles: true
    });
    if (!validation.ok) {
      const blockingCode = validation.blockingErrors[0] || 'validation_failed';
      const details = blockingCode === 'missing_assistant_messages'
        ? {
          userCount: validation.counts.user,
          batchCount,
          assistantProbe: lastBatch?.assistantProbe || null
        }
        : null;
      throw exportError(blockingCode, details);
    }

    await saveCheckpoint(checkpointKey, {
      url: startUrl,
      status: 'complete',
      completedAt: new Date().toISOString(),
      sequenceHash: validation.sequenceHash,
      counts: validation.counts,
      batchCount,
      confirmedTop,
      confirmedBottom,
      pixelBoundaryCertificates,
      exporterVersion
    });

    progress.setText(
      `校验通过：${validation.counts.user} 条我的消息，` +
      `${validation.counts.assistant} 条豆包消息`
    );

    return {
      messages,
      validation,
      diagnostics: { batchCount, retries, gaps, pixelBoundaryCertificates }
    };
  } finally {
    scrollContainer.scrollTop = clampScrollTop(scrollContainer, originalScrollTop);
  }
}

async function waitForStableBatch(
  scrollContainer,
  previousOldest,
  batchIndex,
  requireOldestChange
) {
  const deadline = Date.now() + BATCH_TIMEOUT_MS;
  let stableCount = 0;
  let lastSignature = '';
  let latestBatch = null;
  let sampleCount = 0;
  let lastMessageCount = 0;
  let lastWrapperCount = 0;
  let lastDiagnosticCodes = [];

  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    latestBatch = DoubaoAdapter.collectVisibleBatch(batchIndex);
    sampleCount += 1;
    lastMessageCount = latestBatch.messages.length;
    lastWrapperCount = latestBatch.wrapperCount;
    lastDiagnosticCodes = Array.from(new Set(
      latestBatch.diagnostics.map(item => item.code)
    )).slice(0, 4);
    const oldest = DoubaoAdapter.oldestFingerprint(latestBatch);
    const logicalSequenceHash = ChatCore.sequenceHash(latestBatch.messages);
    const signature = latestBatch.messages.length
      ? ChatCore.batchStabilitySignature({
        oldest,
        messages: latestBatch.messages,
        scrollTop: scrollContainer.scrollTop,
        scrollHeight: scrollContainer.scrollHeight,
        clientHeight: scrollContainer.clientHeight
      })
      : '';

    if (signature && signature === lastSignature) {
      stableCount += 1;
    } else {
      stableCount = 0;
      lastSignature = signature;
    }

    const oldestChanged = !previousOldest || oldest !== previousOldest;
    if (stableCount >= 2 && (!requireOldestChange || oldestChanged)) {
      return {
        ...latestBatch,
        stability: {
          stableSamples: stableCount + 1,
          logicalSequenceHash,
          scrollTop: Number(scrollContainer.scrollTop),
          scrollHeight: Number(scrollContainer.scrollHeight),
          clientHeight: Number(scrollContainer.clientHeight)
        }
      };
    }
  }

  throw exportError('batch_timeout', {
    batchIndex,
    timeoutMs: BATCH_TIMEOUT_MS,
    hadPreviousBatch: Boolean(previousOldest),
    sampleCount,
    lastMessageCount,
    lastWrapperCount,
    lastDiagnosticCodes
  });
}

async function confirmTopBoundary(scrollContainer, previousOldest, batchIndex) {
  const deadline = Date.now() + BATCH_TIMEOUT_MS * 2;
  let stableCycles = 0;
  let lastOldest = previousOldest;
  let latestBatch = null;

  while (Date.now() < deadline) {
    scrollContainer.scrollTop = 0;
    latestBatch = await waitForStableBatch(scrollContainer, '', batchIndex, false);
    const oldest = DoubaoAdapter.oldestFingerprint(latestBatch);
    if (oldest && oldest === lastOldest && scrollContainer.scrollTop <= 1) {
      stableCycles += 1;
    } else {
      stableCycles = 0;
      lastOldest = oldest;
    }
    if (stableCycles >= 3) return { confirmed: true, batch: latestBatch };
  }

  return { confirmed: false, batch: latestBatch };
}

function assertBatchSafe(batch) {
  const blocking = new Set(['unknown_role', 'ambiguous_content_root']);
  const issue = batch.diagnostics.find(item => blocking.has(item.code));
  if (issue) throw exportError(issue.code, issue);
}

function isAtBottom(scrollContainer) {
  return scrollContainer.scrollHeight - scrollContainer.clientHeight - scrollContainer.scrollTop <= 3;
}

function clampScrollTop(scrollContainer, value) {
  const maximum = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
  return Math.min(maximum, Math.max(0, Number(value || 0)));
}

function pixelBoundarySnapshot(batch, scrollContainer, url) {
  return {
    scrollTop: Number(scrollContainer.scrollTop),
    scrollHeight: Number(scrollContainer.scrollHeight),
    clientHeight: Number(scrollContainer.clientHeight),
    url: String(url || ''),
    messages: Array.isArray(batch?.messages) ? batch.messages : [],
    stability: batch?.stability || null,
    diagnostics: Array.isArray(batch?.diagnostics)
      ? batch.diagnostics.map(item => ({ code: String(item.code || '') }))
      : []
  };
}

function checkpointKeyFor(url) {
  return `${CHECKPOINT_PREFIX}${ChatCore.hashString(url)}`;
}

async function loadCheckpoint(key) {
  const stored = await chrome.storage.local.get(key);
  return stored[key] || null;
}

async function saveCheckpoint(key, value) {
  await chrome.storage.local.set({
    [key]: {
      ...value,
      updatedAt: new Date().toISOString()
    }
  });
}

async function clearCheckpoint(key) {
  await chrome.storage.local.remove(key);
}

function exportError(code, details = null) {
  const error = new Error(code);
  error.code = code;
  error.details = details;
  return error;
}

function friendlyError(error) {
  const messages = {
    scroll_container_missing: '找不到豆包消息滚动区域，页面结构可能已更新',
    empty_batch: '当前区域没有可识别的文字消息',
    bottom_unconfirmed: '无法确认已经到达最后一条消息',
    top_unconfirmed: '无法确认已经到达第一条消息',
    batch_gap: '相邻批次没有可靠重叠，已停止以避免漏采',
    batch_timeout: '等待历史消息加载超时',
    scroll_stalled: '消息列表没有继续向前移动，进度已保存',
    assistant_discovery_failed: '连续三个有效批次仍未识别到豆包回复，已提前停止',
    unknown_role: '发现无法确定属于哪一方的消息，已停止以避免混淆',
    ambiguous_content_root: '发现结构不明确的消息正文，已停止以避免重复',
    page_changed: '导出期间页面切换到了其他对话',
    safety_limit: '达到安全批次上限，未生成不完整文件',
    empty_sequence: '没有收集到消息',
    missing_user_messages: '校验发现没有识别到你的消息，已阻止生成单边文件',
    missing_assistant_messages: '校验发现没有识别到豆包回复，已阻止生成单边文件',
    role_count_imbalance: '双方消息数量严重失衡，角色识别可能有误，已阻止生成文件',
    validation_failed: '完整性校验未通过'
  };
  const base = messages[error?.code] || error?.message || '未知错误';
  if (!error?.details) return base;
  if (error.code === 'batch_timeout') {
    const seconds = Math.round(Number(error.details.timeoutMs || 0) / 1000);
    const progressNote = error.details.batchIndex > 0
      ? '前序批次进度已保存'
      : '尚未形成可恢复批次';
    return `${base}（第 ${Number(error.details.batchIndex || 0) + 1} 批 · ${seconds} 秒 · ` +
      `采样 ${Number(error.details.sampleCount || 0)} 次 · 最近 ${Number(error.details.lastMessageCount || 0)} 条 · ` +
      `正文容器 ${Number(error.details.lastWrapperCount || 0)} 个 · ` +
      `诊断 ${error.details.lastDiagnosticCodes?.join('/') || '无'} · ${progressNote}）`;
  }
  if (error.code === 'batch_gap') {
    const hasSourceClassification = Number.isFinite(
      Number(error.details.verifiedAnchorCount)
    ) && Number.isFinite(Number(error.details.reusedSourceIdCount));
    const sourceClassification = hasSourceClassification
      ? ` · 真实锚点 ${Number(error.details.verifiedAnchorCount)} · ` +
        `复用ID ${Number(error.details.reusedSourceIdCount)}`
      : '';
    return `${base}（第 ${Number(error.details.batchIndex || 0) + 1} 批 · ` +
      `边界 ${error.details.olderBoundaryRole}/${error.details.existingBoundaryRole} · ` +
      `内容单元 ${Number(error.details.olderUnitCount || 0)}/` +
      `${Number(error.details.existingUnitCount || 0)} · ` +
      `单元重叠 ${Number(error.details.unitOverlap || 0)} · ` +
      `文字重叠 ${Number(error.details.textOverlap || 0)} · ` +
      `步长 ${Number(error.details.failedScrollStep || 0)}px · ` +
      `桥接 ${Number(error.details.bridgeAttemptCount || 0)} 次 · ` +
      `最小 ${Number(error.details.smallestBridgeStep || 0)}px · ` +
      `位置 ${Number(error.details.anchorTop || 0)}→${Number(error.details.finalTop || 0)} · ` +
      `边界证明 ${String(error.details.pixelCertificateReason || '未触发')}` +
      `${sourceClassification}）`;
  }
  if (error.code === 'missing_assistant_messages') {
    const probe = error.details.assistantProbe
      ? DoubaoAdapter.formatAssistantProbe(error.details.assistantProbe)
      : '无 AI 通道诊断';
    return `${base}（已收集用户 ${Number(error.details.userCount || 0)} 条 · ` +
      `${Number(error.details.batchCount || 0)} 批 · ${probe}）`;
  }
  if (error.code === 'assistant_discovery_failed') {
    const probe = error.details.assistantProbe
      ? DoubaoAdapter.formatAssistantProbe(error.details.assistantProbe)
      : '无 AI 通道诊断';
    return `${base}（第 ${Number(error.details.batchIndex || 0) + 1} 批 · ${probe}）`;
  }
  if (!['unknown_role', 'ambiguous_content_root'].includes(error.code)) return base;
  const location = [
    error.details.sourceId ? `消息 ${error.details.sourceId}` : '',
    Number.isInteger(error.details.wrapperIndex) ? `可见位置 ${error.details.wrapperIndex + 1}` : '',
    error.details.evidence ? `证据 ${error.details.evidence}` : '无角色标记'
  ].filter(Boolean).join(' · ');
  return location ? `${base}（${location}）` : base;
}

function showProgress(text) {
  document.getElementById('cola-export-progress')?.remove();
  const div = document.createElement('div');
  div.id = 'cola-export-progress';
  div.style.cssText = `
    position: fixed; top: 20px; right: 20px; z-index: 999999;
    background: #1a1a2e; color: #8be9fd; padding: 14px 20px;
    border-radius: 10px; font-size: 14px; line-height: 1.5;
    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
    box-shadow: 0 4px 20px rgba(0,0,0,0.3); max-width: 420px;
    border: 1px solid #2a2a4e;
  `;
  div.textContent = text;
  document.body.appendChild(div);

  return {
    setText(value) {
      div.textContent = value;
      div.style.color = '#8be9fd';
    },
    setSuccess(value) {
      div.textContent = value;
      div.style.color = '#50fa7b';
    },
    setError(value) {
      div.textContent = value;
      div.style.color = '#ff6b6b';
      div.style.borderColor = '#ff6b6b';
    },
    remove() {
      div.remove();
    }
  };
}

async function downloadMarkdownDocument(markdown, title) {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const h = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const safeTitle = String(title || 'AI对话记录')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .slice(0, 40) || 'AI对话记录';
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${y}-${m}-${d}-${h}${min}-${safeTitle}.md`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function buildGenericMarkdown(content, title) {
  const createdAt = new Date().toISOString();
  return [
    '---',
    `created: ${JSON.stringify(createdAt)}`,
    'type: ai-chat-export',
    `source_url: ${JSON.stringify(window.location.href)}`,
    `source_title: ${JSON.stringify(document.title)}`,
    'validation_status: generic',
    '---',
    '',
    `# ${title}`,
    '',
    content,
    ''
  ].join('\n');
}

function extractGenericChat() {
  const selectors = [
    '[data-message-author-role]',
    '[data-role="user"]',
    '[data-role="assistant"]',
    '[class*="HumanMessage"]',
    '[class*="AssistantMessage"]',
    '[class*="conversation-turn"]',
    '[class*="chat-message"]'
  ];

  for (const selector of selectors) {
    const elements = document.querySelectorAll(selector);
    if (elements.length < 2) continue;

    const messages = [];
    elements.forEach(element => {
      const text = element.innerText?.trim();
      if (!text || text.length < 2) return;
      const className = String(element.className || '');
      const roleValue = element.getAttribute('data-message-author-role') ||
        element.getAttribute('data-role') || '';
      const isUser = roleValue === 'user' || /Human|user/.test(className);
      messages.push(`### ${isUser ? '👤 **我**' : '🤖 **AI**'}\n\n${text}`);
    });
    if (messages.length >= 2) return messages.join('\n\n---\n\n');
  }

  return '';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

})();
