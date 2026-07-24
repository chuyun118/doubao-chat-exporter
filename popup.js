// === 灵感记录器 - Popup 逻辑 ===

const STATUS = {
  show(msg, type = 'success') {
    const el = document.getElementById('statusMsg');
    el.textContent = msg;
    el.className = 'status-msg ' + type;
    setTimeout(() => { el.textContent = ''; el.className = 'status-msg'; }, 2500);
  }
};

function formatBytes(value) {
  const bytes = Math.max(0, Number(value || 0));
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

function journalStatusLabel(session) {
  if (session.status === 'capturing') {
    const phases = {
      locating_checkpoint: '定位检查点',
      capturing_gap: '补采缺口',
      awaiting_top_confirmation: '等待确认第一条'
    };
    return phases[session.capturePhase] || '采集中';
  }
  if (session.latestRunStatus === 'verified') return '已验证';
  if (session.latestRunStatus === 'failed') return '校验失败';
  if (session.status === 'frozen') return '已冻结';
  if (session.status === 'failed') return '采集失败';
  return String(session.status || '未知状态');
}

function bindDoubleConfirmation(button, callback, labels = {}) {
  const idleLabel = labels.idleLabel || button.textContent || '删除';
  const confirmLabel = labels.confirmLabel || '确认删除';
  let armed = false;
  button.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      button.textContent = confirmLabel;
      button.classList.add('confirming');
      return;
    }
    button.disabled = true;
    try {
      await callback();
    } finally {
      armed = false;
      button.disabled = false;
      button.textContent = idleLabel;
      button.classList.remove('confirming');
    }
  });
}

function actionButton(documentApi, label, action, sessionId, callback, onError) {
  const button = documentApi.createElement('button');
  button.type = 'button';
  button.className = 'journal-action';
  button.textContent = label;
  button.dataset.action = action;
  button.dataset.sessionId = sessionId;
  if (callback) button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = '处理中…';
    try {
      await callback(sessionId);
    } catch (error) {
      onError?.(error, action);
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });
  return button;
}

function renderJournalList(container, sessions, handlers = {}) {
  const documentApi = container.ownerDocument;
  container.replaceChildren();
  if (!sessions.length) {
    const empty = documentApi.createElement('div');
    empty.className = 'journal-empty';
    empty.textContent = '还没有 2.0 导出日志';
    container.appendChild(empty);
    return;
  }
  sessions.forEach(session => {
    const row = documentApi.createElement('section');
    row.className = 'journal-row';
    row.dataset.sessionRow = session.sessionId;

    const title = documentApi.createElement('div');
    title.className = 'journal-title';
    title.textContent = session.sourceTitle || '未命名豆包对话';
    const status = documentApi.createElement('span');
    status.className = `journal-status ${session.latestRunStatus || session.status || ''}`;
    status.textContent = journalStatusLabel(session);
    title.appendChild(status);

    const meta = documentApi.createElement('div');
    meta.className = 'journal-meta';
    const date = new Date(Number(session.updatedAt || 0));
    meta.textContent = [
      Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN'),
      `${Number(session.batchCount || 0)} 批`,
      `${Number(session.occurrenceCount || 0)} 条证据`,
      formatBytes(session.byteEstimate)
    ].join(' · ');

    const diagnostic = documentApi.createElement('div');
    diagnostic.className = 'journal-diagnostic';
    const coverage = session.latestAudit?.coverage;
    const coverageFailures = [];
    if (coverage) {
      if (!coverage.everyOccurrenceDisposed) {
        coverageFailures.push(`未处置证据 ${Number(coverage.undisposedOccurrenceCount || 0)} 条`);
      }
      if (!coverage.uniquePath) coverageFailures.push('唯一路径未证明');
      if (!coverage.witnessesVerified) coverageFailures.push('批次见证未证明');
      if (!coverage.baselineMet) {
        coverageFailures.push(
          `用户数 ${Number(coverage.observedUserCount || 0)}/${Number(coverage.baselineUserCount || 0)}`
        );
      }
    }
    const pathDiagnostics = session.latestAudit?.pathDiagnostics;
    const viewport = pathDiagnostics?.viewportAlignment;
    const topology = pathDiagnostics?.topology;
    if (coverage?.uniquePath === false && viewport) {
      coverageFailures.push([
        `批次链 ${Number(viewport.uniqueSequencePairCount || 0)}/${Number(viewport.adjacentPairCount || 0)}`,
        `稳定 ${Number(viewport.stablePairCount || 0)}`,
        `几何 ${Number(viewport.sameGeometryPairCount || 0)}`,
        `像素 ${Number(viewport.pixelOverlapPairCount || 0)}`,
        `无歧义 ${Number(viewport.unambiguousPairCount || 0)}`,
        `双消息 ${Number(viewport.twoMessagePairCount || 0)}`,
        `序列 ${Number(viewport.boundarySequencePairCount || 0)}`,
        `唯一 ${Number(viewport.uniqueSequencePairCount || 0)}`,
        `来源锚点证明 ${Number(viewport.orderedSourceAnchorPairCount || 0)}`,
        `并行分叉 ${Number(topology?.ambiguousChoiceCount || 0)}`
      ].join(' · '));
    }
    const nonPixel = viewport?.nonPixelOverlapDiagnostics;
    if (coverage?.uniquePath === false && Number(nonPixel?.analyzedPairCount) > 0) {
      const identity = nonPixel.identityDiagnostics;
      coverageFailures.push([
        `非像素边界 ${Number(nonPixel.analyzedPairCount || 0)}`,
        `非向旧历史 ${Number(nonPixel.nonOlderMovementPairCount || 0)}`,
        `跨视口 ${Number(nonPixel.viewportOrLargerMovementPairCount || 0)}`,
        `稳定锚点候选 ${Number(nonPixel.stableOrderedAnchorCandidatePairCount || 0)}`,
        `非像素可靠锚点 ${Number(identity?.reliableSharedAnchorCount || 0)}`,
        `非像素正文稳定 ${Number(identity?.stableContentSharedAnchorCount || 0)}`,
        `非像素正文变化 ${Number(identity?.changedContentSharedAnchorCount || 0)}`,
        `非像素顺序反转 ${Number(identity?.reversedSharedAnchorPairCount || 0)}`
      ].join(' · '));
    }
    const changedContent = viewport?.changedSourceContentDiagnostics;
    if (
      coverage?.uniquePath === false &&
      Number(changedContent?.changedSourceAnchorCount) > 0
    ) {
      coverageFailures.push([
        `变化正文 ${Number(changedContent.changedSourceAnchorCount || 0)}`,
        `变化边界 ${Number(changedContent.changedSourceAnchorPairCount || 0)}`,
        `上下文证明 ${Number(changedContent.stableContextProvenCount || 0)}`,
        `用户变化 ${Number(changedContent.userChangedSourceAnchorCount || 0)}`,
        `AI变化 ${Number(changedContent.assistantChangedSourceAnchorCount || 0)}`,
        `归一相同 ${Number(changedContent.normalizedEqualCount || 0)}`,
        `包含 ${Number(changedContent.containmentCount || 0)}`,
        `段落可接 ${Number(changedContent.markdownUnitOverlapCount || 0)}`,
        `不兼容 ${Number(changedContent.incompatibleCount || 0)}`
      ].join(' · '));
    }
    const failedSequence = viewport?.failedSequenceDiagnostics;
    if (coverage?.uniquePath === false && Number(failedSequence?.failedSequencePairCount) > 0) {
      const roleDetails = [
        ['AI/AI', failedSequence.assistantAssistantBoundaryPairCount],
        ['用户/用户', failedSequence.userUserBoundaryPairCount],
        ['用户/AI', failedSequence.userAssistantBoundaryPairCount],
        ['AI/用户', failedSequence.assistantUserBoundaryPairCount],
        ['未知角色', failedSequence.unknownBoundaryPairCount]
      ].filter(([, value]) => Number(value || 0) > 0)
        .map(([label, value]) => `${label} ${Number(value)}`);
      coverageFailures.push([
        `序列失败 ${Number(failedSequence.failedSequencePairCount || 0)}`,
        ...roleDetails,
        `单条相同 ${Number(failedSequence.oneMessageExactPairCount || 0)}`,
        `段落重叠 ${Number(failedSequence.assistantUnitOverlapPairCount || 0)}`,
        `包含 ${Number(failedSequence.assistantContainmentPairCount || 0)}`,
        `同锚点 ${Number(failedSequence.samePreviousAnchorPairCount || 0)}`,
        `重叠且同锚点 ${Number(failedSequence.assistantOverlapSameAnchorPairCount || 0)}`
      ].join(' · '));
    }
    const gap = failedSequence?.boundaryGapDiagnostics;
    const geometryTotal = Number(gap?.geometryAvailablePairCount || 0) +
      Number(gap?.invalidGeometryPairCount || 0);
    if (coverage?.uniquePath === false && geometryTotal > 0) {
      const range = Number(gap.nonnegativeGapPairCount || 0) > 0
        ? `${Number(gap.minNonnegativeGapPx || 0)}–${Number(gap.maxNonnegativeGapPx || 0)}px`
        : '无';
      const roleMaximums = [];
      if (Number(gap.assistantAssistantGeometryPairCount || 0) > 0) {
        roleMaximums.push(
          `AI/AI最大 ${Number(gap.assistantAssistantMaxNonnegativeGapPx || 0)}px`
        );
      }
      if (Number(gap.assistantUserGeometryPairCount || 0) > 0) {
        roleMaximums.push(
          `AI/用户最大 ${Number(gap.assistantUserMaxNonnegativeGapPx || 0)}px`
        );
      }
      coverageFailures.push([
        `边界几何 ${Number(gap.geometryAvailablePairCount || 0)}/${geometryTotal}`,
        `非负间距 ${Number(gap.nonnegativeGapPairCount || 0)}`,
        `负间距 ${Number(gap.negativeGapPairCount || 0)}`,
        `≤16px ${Number(gap.gapAtMost16PairCount || 0)}`,
        `≤64px ${Number(gap.gapAtMost64PairCount || 0)}`,
        `≤128px ${Number(gap.gapAtMost128PairCount || 0)}`,
        `≤256px ${Number(gap.gapAtMost256PairCount || 0)}`,
        `范围 ${range}`,
        ...roleMaximums
      ].join(' · '));
    }
    const contentGap = failedSequence?.contentRootGapDiagnostics;
    const contentProtocolTotal = Number(contentGap?.protocol2PairCount || 0) +
      Number(contentGap?.missingProtocolPairCount || 0);
    if (coverage?.uniquePath === false && contentProtocolTotal > 0) {
      const contentRange = Number(contentGap.nonnegativeGapPairCount || 0) > 0
        ? `${Number(contentGap.minNonnegativeGapPx || 0)}–` +
          `${Number(contentGap.maxNonnegativeGapPx || 0)}px`
        : '无';
      const contentRoleMaximums = [];
      if (Number(contentGap.assistantAssistantGeometryPairCount || 0) > 0) {
        contentRoleMaximums.push(
          `正文AI/AI最大 ${Number(
            contentGap.assistantAssistantMaxNonnegativeGapPx || 0
          )}px`
        );
      }
      if (Number(contentGap.assistantUserGeometryPairCount || 0) > 0) {
        contentRoleMaximums.push(
          `正文AI/用户最大 ${Number(
            contentGap.assistantUserMaxNonnegativeGapPx || 0
          )}px`
        );
      }
      coverageFailures.push([
        `正文协议 ${Number(contentGap.protocol2PairCount || 0)}/${contentProtocolTotal}`,
        `强正文 ${Number(contentGap.contentRootGeometryPairCount || 0)}`,
        `包装回退 ${Number(contentGap.wrapperFallbackPairCount || 0)}`,
        `正文无效 ${Number(contentGap.invalidGeometryPairCount || 0)}`,
        `正文非负 ${Number(contentGap.nonnegativeGapPairCount || 0)}`,
        `正文负间距 ${Number(contentGap.negativeGapPairCount || 0)}`,
        `正文≤16px ${Number(contentGap.gapAtMost16PairCount || 0)}`,
        `正文≤64px ${Number(contentGap.gapAtMost64PairCount || 0)}`,
        `正文≤128px ${Number(contentGap.gapAtMost128PairCount || 0)}`,
        `正文≤256px ${Number(contentGap.gapAtMost256PairCount || 0)}`,
        `正文范围 ${contentRange}`,
        ...contentRoleMaximums
      ].join(' · '));
    }
    const identity = failedSequence?.identityDiagnostics;
    if (coverage?.uniquePath === false && Number(identity?.analyzedPairCount || 0) > 0) {
      coverageFailures.push([
        `身份诊断 ${Number(identity.analyzedPairCount || 0)}`,
        `缺失来源 ${Number(identity.pairWithMissingSourceCount || 0)}`,
        `来源复用 ${Number(identity.pairWithSourceReuseCount || 0)}`,
        `角色冲突 ${Number(identity.pairWithRoleConflictCount || 0)}`,
        `无可靠锚点 ${Number(identity.zeroReliableSharedAnchorPairCount || 0)}`,
        `单可靠锚点 ${Number(identity.oneReliableSharedAnchorPairCount || 0)}`,
        `多可靠锚点 ${Number(identity.multipleReliableSharedAnchorPairCount || 0)}`,
        `可靠锚点总数 ${Number(identity.reliableSharedAnchorCount || 0)}`,
        `正文稳定 ${Number(identity.stableContentSharedAnchorCount || 0)}`,
        `正文变化 ${Number(identity.changedContentSharedAnchorCount || 0)}`,
        `顺序反转 ${Number(identity.reversedSharedAnchorPairCount || 0)}`,
        `边界跨锚点 ${Number(identity.boundarySpansSharedAnchorPairCount || 0)}`
      ].join(' · '));
    }
    diagnostic.textContent = [
      ...Array.from(session.blockingReasonCodes || []),
      ...coverageFailures
    ].join(' · ');

    const actions = documentApi.createElement('div');
    actions.className = 'journal-actions';
    if (
      session.status === 'capturing' &&
      session.capturePhase === 'awaiting_top_confirmation' &&
      session.topConfirmationPending?.kind
    ) {
      const confirmTop = actionButton(
        documentApi, '确认已显示第一条', 'confirm-top', session.sessionId, null
      );
      bindDoubleConfirmation(confirmTop, async () => {
        await handlers.onConfirmTop?.(session.sessionId);
      }, { idleLabel: '确认已显示第一条', confirmLabel: '确定这是第一条？' });
      actions.appendChild(confirmTop);
    } else if (session.status === 'capturing') {
      actions.appendChild(actionButton(
        documentApi, '继续采集', 'resume', session.sessionId, handlers.onResume,
        handlers.onActionError
      ));
    } else {
      actions.appendChild(actionButton(
        documentApi, '重新整理', 'reprocess', session.sessionId, handlers.onReprocess,
        handlers.onActionError
      ));
    }
    if (session.status === 'frozen' && session.latestRunStatus === 'verified') {
      actions.appendChild(actionButton(
        documentApi, '导出文件', 'export', session.sessionId, handlers.onExport,
        handlers.onActionError
      ));
      actions.appendChild(actionButton(
        documentApi, '撤销错误顶部', 'reopen', session.sessionId, handlers.onReopen,
        handlers.onActionError
      ));
    }
    actions.appendChild(actionButton(
      documentApi, '导出当前日志', 'download-current', session.sessionId,
      handlers.onDownloadCurrent, handlers.onActionError
    ));
    const deleteButton = actionButton(
      documentApi, '删除日志', 'delete', session.sessionId, null
    );
    bindDoubleConfirmation(deleteButton, async () => {
      await handlers.onDelete?.(session.sessionId);
    }, { idleLabel: '删除日志', confirmLabel: '确认删除' });
    actions.appendChild(deleteButton);

    row.append(title, meta);
    if (diagnostic.textContent) row.appendChild(diagnostic);
    row.appendChild(actions);
    container.appendChild(row);
  });
}

function renderTaskList(container, tasks, handlers = {}) {
  const documentApi = container.ownerDocument;
  container.replaceChildren();
  if (!tasks.length) {
    const empty = documentApi.createElement('div');
    empty.className = 'journal-empty';
    empty.textContent = '还没有分段导出任务';
    container.appendChild(empty);
    return;
  }
  tasks.forEach(task => {
    const row = documentApi.createElement('section');
    row.className = 'task-row';
    row.dataset.taskRow = task.taskId;

    const title = documentApi.createElement('div');
    title.className = 'journal-title';
    title.textContent = task.sourceTitle || '未命名豆包对话';
    const status = documentApi.createElement('span');
    status.className = `journal-status ${task.status || ''}`;
    status.textContent = task.status === 'complete'
      ? '全量已验证'
      : task.status === 'capturing' ? '采集中' : '等待交接';
    title.appendChild(status);
    row.appendChild(title);

    const meta = documentApi.createElement('div');
    meta.className = 'journal-meta';
    meta.textContent = `${Number(task.segmentCount || task.segments?.length || 0)} 个分段`;
    row.appendChild(meta);

    const segmentList = documentApi.createElement('div');
    segmentList.className = 'segment-list';
    Array.from(task.segments || []).forEach(segment => {
      const segmentRow = documentApi.createElement('div');
      segmentRow.className = 'segment-row';
      const label = documentApi.createElement('span');
      label.textContent = [
        `分段 ${Number(segment.segmentIndex || 0) + 1}`,
        `${Number(segment.completeTurnCount || 0)} 轮`,
        String(segment.segmentStopReason || '采集中')
      ].join(' · ');
      const download = actionButton(
        documentApi,
        '下载分段',
        'download-segment',
        segment.sessionId,
        handlers.onDownloadSegment,
        handlers.onActionError
      );
      download.disabled = segment.segmentStatus !== 'complete';
      segmentRow.append(label, download);
      segmentList.appendChild(segmentRow);
    });
    row.appendChild(segmentList);

    const actions = documentApi.createElement('div');
    actions.className = 'journal-actions';
    const activeSegment = Array.from(task.segments || []).find(segment => (
      segment.sessionId === task.activeSegmentId
    ));
    if (activeSegment?.capturePhase === 'awaiting_top_confirmation') {
      const confirm = actionButton(
        documentApi, '确认这是第一条', 'confirm-segment-top',
        activeSegment.sessionId, null
      );
      bindDoubleConfirmation(confirm, async () => {
        await handlers.onConfirmSegmentTop?.(task.taskId, activeSegment.sessionId);
      }, { idleLabel: '确认这是第一条', confirmLabel: '再次确认第一条' });
      actions.appendChild(confirm);
    } else if (task.status === 'waiting_manual_handoff') {
      const matched = Math.max(0, Number(task.handoffMatchedTurnCount || 0));
      const handoff = documentApi.createElement('div');
      handoff.className = 'handoff-status';
      handoff.textContent = `已找到 ${matched}/5 轮`;
      row.appendChild(handoff);
      const probe = actionButton(
        documentApi, '检查当前交接位置', 'probe-handoff', task.taskId,
        handlers.onProbeHandoff, handlers.onActionError
      );
      probe.dataset.taskId = task.taskId;
      actions.appendChild(probe);
      const continuation = actionButton(
        documentApi, '继续下一段', 'continue-segment', task.taskId,
        handlers.onContinueSegment, handlers.onActionError
      );
      continuation.dataset.taskId = task.taskId;
      continuation.disabled = task.handoffStatus !== 'ready';
      actions.appendChild(continuation);
    }
    if (task.status === 'complete') {
      const downloadTask = actionButton(
        documentApi, '生成全量 Markdown', 'download-task', task.taskId,
        handlers.onDownloadTask, handlers.onActionError
      );
      downloadTask.dataset.taskId = task.taskId;
      actions.appendChild(downloadTask);
    }
    row.appendChild(actions);
    container.appendChild(row);
  });
}

// 获取当前标签页信息
async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// 获取页面上选中的文本
async function getSelection() {
  const attachSel = document.getElementById('attachSelection').checked;
  if (!attachSel) return '';

  const tab = await getCurrentTab();
  if (!tab) return '';

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.getSelection().toString()
    });
    return result || '';
  } catch (e) {
    return '';
  }
}

// 生成 Markdown 文件内容
function buildMarkdown(data) {
  const { content, tags, pageUrl, pageTitle, selection } = data;
  const now = new Date();
  const dateStr = now.toISOString();

  let md = `---\n`;
  md += `created: ${dateStr}\n`;
  md += `type: inspiration\n`;
  if (tags && tags.length > 0) {
    md += `tags: [${tags.join(', ')}]\n`;
  }
  if (pageUrl) {
    md += `source_url: "${pageUrl}"\n`;
    md += `source_title: "${pageTitle || ''}"\n`;
  }
  md += `---\n\n`;
  md += `# ${content.split('\n')[0].slice(0, 40) || '无标题灵感'}\n\n`;
  md += `${content}\n\n`;

  if (selection) {
    md += `## 页面选中文本\n\n> ${selection}\n\n`;
  }
  if (pageUrl) {
    md += `## 来源\n\n[${pageTitle || pageUrl}](${pageUrl})\n`;
  }

  return md;
}

// 生成文件名
function buildFilename(content) {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const h = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');

  const title = content.split('\n')[0].slice(0, 30).trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '') || '灵感';

  return `${y}-${m}/${d}/${y}-${m}-${d}-${h}${min}-${title}.md`;
}

// 保存灵感
async function saveInspiration() {
  const text = document.getElementById('inspirationText').value.trim();
  if (!text) {
    STATUS.show('写点什么再保存吧', 'error');
    return;
  }

  const tagsRaw = document.getElementById('tagsInput').value.trim();
  const tags = tagsRaw ? tagsRaw.split(/[,，]/).map(t => t.trim()).filter(Boolean) : [];
  const attachPage = document.getElementById('attachPage').checked;

  let pageUrl = '', pageTitle = '';
  if (attachPage) {
    const tab = await getCurrentTab();
    if (tab) {
      pageUrl = tab.url || '';
      pageTitle = tab.title || '';
    }
  }

  const selection = await getSelection();

  const md = buildMarkdown({ content: text, tags, pageUrl, pageTitle, selection });
  const filename = buildFilename(text);

  // 通过 downloads API 保存
  const blob = new Blob([md], { type: 'text/markdown' });
  const reader = new FileReader();
  reader.onload = async function() {
    const dataUrl = reader.result;
    try {
      // 读取配置的保存路径
      const { savePath } = await chrome.storage.local.get('savePath');
      const fullPath = savePath
        ? `${savePath}/${filename}`.replace(/\/+/g, '/')
        : `Cola-Inspirations/${filename}`;

      await chrome.downloads.download({
        url: dataUrl,
        filename: fullPath,
        saveAs: false,
        conflictAction: 'uniquify'
      });

      // 保存到本地记录
      const { history = [] } = await chrome.storage.local.get('history');
      history.unshift({
        content: text.slice(0, 100),
        tags,
        url: pageUrl,
        time: new Date().toISOString(),
        filename
      });
      // 最多保留 200 条记录
      if (history.length > 200) history.length = 200;
      await chrome.storage.local.set({ history });

      STATUS.show('✓ 灵感已保存', 'success');
      document.getElementById('inspirationText').value = '';
      document.getElementById('tagsInput').value = '';
    } catch (e) {
      STATUS.show('保存失败: ' + e.message, 'error');
    }
  };
  reader.readAsDataURL(blob);
}

// 导出 AI 对话
async function exportChat() {
  const title = document.getElementById('chatTitle').value.trim() || 'AI对话记录';
  const baselineUserCount = Math.max(
    0, Number(document.getElementById('baselineUserCount')?.value || 0)
  );
  const tab = await getCurrentTab();
  if (!tab) {
    STATUS.show('无法获取当前页面', 'error');
    return;
  }

  // 发消息给 content script，由它全权负责滚动+收集+下载
  // content script 会在页面上显示进度浮窗，popup 关了也不影响
  try {
    if (!/^https?:/i.test(tab.url || '')) {
      throw new Error('当前页面不允许运行扩展，请打开豆包对话页面');
    }
    STATUS.show('正在启动 2.0 证据采集...', 'success');
    await globalThis.ColaExportBootstrap.injectV2Support(chrome, tab.id);
    const response = await chrome.tabs.sendMessage(tab.id, {
      action: 'exportChatV2',
      payload: { title, baselineUserCount }
    });
    if (response?.result?.alreadyRunning) {
      STATUS.show('当前页面已有导出任务在运行', 'error');
      return;
    }
    if (!response?.ok || !response?.result?.started) {
      throw new Error(response?.code || '页面没有确认 2.0 任务已启动');
    }

    STATUS.show('已开始采集；原始日志会永久保留', 'success');
    // 关闭 popup，让用户看到页面上的进度
    setTimeout(() => window.close(), 1000);
  } catch (e) {
    STATUS.show('导出失败: ' + (e?.message || '未知错误'), 'error');
  }
}

async function sendDoubaoPageAction(action, payload = {}) {
  const tab = await getCurrentTab();
  if (!tab || !/^https:\/\/www\.doubao\.com\//i.test(tab.url || '')) {
    throw new Error('请先打开豆包对话页面');
  }
  await globalThis.ColaExportBootstrap.injectV2Support(chrome, tab.id);
  const response = await chrome.tabs.sendMessage(tab.id, { action, payload });
  if (!response?.ok) throw new Error(response?.code || 'v2_action_failed');
  return response.result;
}

async function startSegmentedExport() {
  const title = document.getElementById('chatTitle').value.trim() || '豆包超长对话';
  try {
    STATUS.show('正在启动分段采集…', 'success');
    const result = await sendDoubaoPageAction('startSegmentedExportV2', { title });
    if (result?.alreadyRunning) throw new Error('当前页面已有导出任务在运行');
    if (!result?.started) throw new Error('页面未确认分段任务启动');
    STATUS.show('分段采集已开始，请保持当前豆包页面打开', 'success');
    setTimeout(() => window.close(), 900);
    return result;
  } catch (error) {
    STATUS.show(`启动失败: ${error?.message || '未知错误'}`, 'error');
    throw error;
  }
}

function formatVirtualListProbe(result = {}) {
  const allowedClassifications = new Set([
    'normal_translation',
    'virtual_replacement',
    'coordinate_rebase',
    'unstable',
    'insufficient_evidence',
    'restore_failed'
  ]);
  const classification = allowedClassifications.has(result.classification)
    ? result.classification
    : 'insufficient_evidence';
  const reasonCode = /^[a-z][a-z0-9_]{0,63}$/.test(String(result.reasonCode || ''))
    ? String(result.reasonCode)
    : '';
  const parts = [
    classification,
    `滚动 ${Number(result.scrollDeltaPx || 0)}px`,
    `包装 ${Number(result.beforeWrapperCount || 0)}→${Number(result.afterWrapperCount || 0)}`,
    `共享 ${Number(result.sharedSourceCount || 0)}`,
    `替换 ${Number(result.beforeOnlySourceCount || 0)}/${Number(result.afterOnlySourceCount || 0)}`,
    `正文残差最大 ${Number(result.contentResidualMaxPx || 0)}px`,
    `变换层变化 ${result.transformChanged ? '是' : '否'}`,
    result.restored ? '已恢复' : `恢复失败 ${Number(result.restoreErrorPx || 0)}px`
  ];
  if (reasonCode) parts.splice(1, 0, reasonCode);
  return parts.join(' · ');
}

async function diagnoseVirtualList(options = {}) {
  const documentApi = options.documentApi || document;
  const chromeApi = options.chromeApi || chrome;
  const bootstrap = options.bootstrap || globalThis.ColaExportBootstrap;
  const status = options.status || STATUS;
  const tab = await (options.getCurrentTab || getCurrentTab)();
  if (!tab || !/^https:\/\/www\.doubao\.com\//i.test(tab.url || '')) {
    throw new Error('请先打开豆包对话页面');
  }
  const button = documentApi.getElementById('diagnoseVirtualListBtn');
  const output = documentApi.getElementById('virtualListProbeResult');
  button.disabled = true;
  output.hidden = true;
  status.show('正在诊断；页面会移动 120px 后自动恢复', 'success');
  try {
    await bootstrap.injectV2Support(chromeApi, tab.id);
    const response = await chromeApi.tabs.sendMessage(tab.id, {
      action: 'diagnoseVirtualList',
      payload: {}
    });
    if (!response?.ok) throw new Error(response?.code || 'probe_failed');
    output.textContent = formatVirtualListProbe(response.result);
    output.hidden = false;
    status.show(
      response.result?.restored
        ? '诊断完成，滚动位置已恢复'
        : '诊断完成但恢复失败',
      response.result?.restored ? 'success' : 'error'
    );
    return response.result;
  } finally {
    button.disabled = false;
  }
}

function formatCoordinateRecoveryProbe(result = {}) {
  const classification = result.classification === 'recovery_verified'
    ? 'recovery_verified'
    : 'recovery_rejected';
  const reasonCode = /^[a-z][a-z0-9_]{0,63}$/.test(String(result.reasonCode || ''))
    ? String(result.reasonCode)
    : '';
  return [
    classification,
    reasonCode,
    `新增高度 ${Math.round(Number(result.addedHeight || 0))}px`,
    `候选 ${Math.round(Number(result.candidateTop || 0))}px`,
    `实际 ${Math.round(Number(result.observedTop || 0))}px`,
    `误差 ${Math.round(Number(result.positionErrorPx || 0))}px`,
    `观察 ${Math.max(0, Math.round(Number(result.observationElapsedMs || 0)))}ms`,
    `匿名锚点 ${Math.max(0, Math.round(Number(result.sharedAnchorCount || 0)))}`,
    result.restored ? '原逻辑窗口已恢复' : '未认证恢复'
  ].filter(Boolean).join(' · ');
}

async function diagnoseCoordinateRecovery(options = {}) {
  const documentApi = options.documentApi || document;
  const chromeApi = options.chromeApi || chrome;
  const bootstrap = options.bootstrap || globalThis.ColaExportBootstrap;
  const status = options.status || STATUS;
  const tab = await (options.getCurrentTab || getCurrentTab)();
  if (!tab || !/^https:\/\/www\.doubao\.com\//i.test(tab.url || '')) {
    throw new Error('请先打开豆包对话页面');
  }
  const button = documentApi.getElementById('diagnoseCoordinateRecoveryBtn');
  const output = documentApi.getElementById('coordinateRecoveryProbeResult');
  button.disabled = true;
  output.hidden = true;
  status.show('正在验证唯一恢复点；请先把对话滚到距顶部 512px 内', 'success');
  try {
    await bootstrap.injectV2Support(chromeApi, tab.id);
    const response = await chromeApi.tabs.sendMessage(tab.id, {
      action: 'diagnoseCoordinateRecovery',
      payload: {}
    });
    if (!response?.ok) throw new Error(response?.code || 'recovery_probe_failed');
    output.textContent = formatCoordinateRecoveryProbe(response.result);
    output.hidden = false;
    status.show(
      response.result?.classification === 'recovery_verified'
        ? '坐标恢复候选已通过真实页面匿名锚点验证'
        : '坐标恢复候选未通过，未尝试其他位置',
      response.result?.classification === 'recovery_verified' ? 'success' : 'error'
    );
    return response.result;
  } finally {
    button.disabled = false;
  }
}

async function sendJournalPageAction(action, sessionId) {
  return sendDoubaoPageAction(action, { sessionId });
}

let journalClient = null;
let visibleJournals = [];
let visibleTasks = [];
const handoffResults = new Map();

async function loadTasks() {
  if (!journalClient) journalClient = globalThis.ColaExportV2JournalClient.create(chrome);
  const persisted = await journalClient.listTasks();
  visibleTasks = persisted.map(task => {
    const handoff = handoffResults.get(task.taskId);
    return handoff ? {
      ...task,
      handoffStatus: handoff.status === 'verified' ? 'ready' : 'waiting',
      handoffMatchedTurnCount: Number(handoff.matchedTurnCount || 0)
    } : task;
  });
  renderTaskList(document.getElementById('taskList'), visibleTasks, {
    onDownloadSegment: async sessionId => {
      await sendDoubaoPageAction('downloadSegmentV2', { sessionId });
      STATUS.show('已下载分段检查稿（非全量）', 'success');
    },
    onProbeHandoff: async taskId => {
      const result = await sendDoubaoPageAction('probeSegmentHandoffV2', { taskId });
      handoffResults.set(taskId, result);
      STATUS.show(
        result.status === 'verified'
          ? `交接已验证：${Number(result.matchedTurnCount || 0)} 轮`
          : `交接未通过：仅 ${Number(result.matchedTurnCount || 0)} 轮`,
        result.status === 'verified' ? 'success' : 'error'
      );
      await loadTasks();
    },
    onContinueSegment: async taskId => {
      const result = await sendDoubaoPageAction('continueSegmentedExportV2', { taskId });
      if (!result?.started) throw new Error(result?.code || '未能继续下一段');
      handoffResults.delete(taskId);
      STATUS.show('下一段已开始采集', 'success');
      setTimeout(() => window.close(), 700);
    },
    onConfirmSegmentTop: async (taskId, sessionId) => {
      await sendDoubaoPageAction('confirmSegmentedTopV2', { taskId, sessionId });
      STATUS.show('已确认真正顶部，任务采集完成', 'success');
      await loadTasks();
    },
    onDownloadTask: async taskId => {
      await sendDoubaoPageAction('downloadSegmentedTaskV2', { taskId });
      STATUS.show('已生成全量已验证 Markdown', 'success');
    },
    onActionError: error => STATUS.show(
      `操作失败: ${error?.message || '未知错误'}`, 'error'
    )
  });
  return visibleTasks;
}

async function loadJournals() {
  if (!journalClient) journalClient = globalThis.ColaExportV2JournalClient.create(chrome);
  visibleJournals = await journalClient.listSessions();
  renderJournalList(document.getElementById('journalList'), visibleJournals, {
    onResume: async sessionId => {
      await sendJournalPageAction('resumeExportV2', sessionId);
      STATUS.show('已从最后提交批次继续', 'success');
      setTimeout(() => window.close(), 700);
    },
    onReprocess: async sessionId => {
      const result = await sendJournalPageAction('reconcileJournalV2', sessionId);
      STATUS.show(result.validation?.ok ? '重新整理通过' : '重新整理仍未通过',
        result.validation?.ok ? 'success' : 'error');
      await loadJournals();
    },
    onExport: async sessionId => {
      await sendJournalPageAction('downloadJournalV2', sessionId);
      STATUS.show('已导出；原始日志仍保留', 'success');
      await loadJournals();
    },
    onDownloadCurrent: async sessionId => {
      await sendJournalPageAction('downloadCurrentJournalV2', sessionId);
      STATUS.show('已导出当前日志检查稿；原日志未修改', 'success');
    },
    onReopen: async sessionId => {
      await sendJournalPageAction('reopenFalseTopV2', sessionId);
      STATUS.show('已撤销顶部认证；原始批次全部保留', 'success');
      await loadJournals();
    },
    onConfirmTop: async sessionId => {
      const result = await sendJournalPageAction('confirmVisibleFirstMessageV2', sessionId);
      STATUS.show(result.validation?.ok ? '顶部已确认，整理通过' : '顶部已确认，整理未通过',
        result.validation?.ok ? 'success' : 'error');
      await loadJournals();
    },
    onDelete: async sessionId => {
      await journalClient.deleteSession(sessionId);
      STATUS.show('日志已删除', 'success');
      await loadJournals();
    },
    onActionError: error => {
      STATUS.show(`操作失败: ${error?.message || '未知错误'}`, 'error');
    }
  });
}

// 显示历史记录
async function showHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  const list = document.getElementById('historyList');

  if (history.length === 0) {
    list.innerHTML = '<div style="text-align:center;color:#4a4a6a;padding:20px;font-size:13px;">还没有记录过灵感</div>';
    return;
  }

  list.innerHTML = history.map(item => {
    const date = new Date(item.time);
    const dateStr = `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    const tagsHtml = item.tags && item.tags.length > 0
      ? `<span class="history-item-tags">#${item.tags.join(' #')}</span>`
      : '';
    const sourceHtml = item.url
      ? `<span>📎</span>`
      : '';
    return `
      <div class="history-item">
        <div class="history-item-title">${escapeHtml(item.content)}</div>
        <div class="history-item-meta">
          <span>${dateStr}</span>
          ${tagsHtml}
          ${sourceHtml}
        </div>
      </div>
    `;
  }).join('');
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// 视图切换
function showView(viewName) {
  document.getElementById('mainView').style.display = viewName === 'main' ? '' : 'none';
  document.getElementById('historyView').style.display = viewName === 'history' ? '' : 'none';
  document.getElementById('exportView').style.display = viewName === 'export' ? '' : 'none';
  if (document.getElementById('journalView')) {
    document.getElementById('journalView').style.display = viewName === 'journal' ? '' : 'none';
  }
}

// 事件绑定
if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('versionLabel').textContent = `v${chrome.runtime.getManifest().version}`;
  document.getElementById('saveBtn').addEventListener('click', saveInspiration);

  document.getElementById('historyBtn').addEventListener('click', () => {
    showView('history');
    showHistory();
  });

  document.getElementById('backBtn').addEventListener('click', () => showView('main'));

  document.getElementById('exportChatBtn').addEventListener('click', () => {
    showView('export');
  });
  document.getElementById('exportBackBtn').addEventListener('click', () => showView('main'));
  document.getElementById('doExportBtn').addEventListener('click', exportChat);
  document.getElementById('journalBtn').addEventListener('click', async () => {
    showView('journal');
    try {
      await loadJournals();
    } catch (error) {
      STATUS.show(`读取日志失败: ${error.message}`, 'error');
    }
  });
  document.getElementById('journalBackBtn').addEventListener('click', () => showView('export'));
  bindDoubleConfirmation(document.getElementById('deleteAllJournalsBtn'), async () => {
    if (!journalClient) journalClient = globalThis.ColaExportV2JournalClient.create(chrome);
    for (const session of visibleJournals) {
      await journalClient.deleteSession(session.sessionId);
    }
    await loadJournals();
    STATUS.show('全部导出日志已删除', 'success');
  }, { idleLabel: '删除全部日志', confirmLabel: '确认删除全部' });

  // Ctrl+Enter 保存
  document.getElementById('inspirationText').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      saveInspiration();
    }
  });
});

const PopupV2Api = Object.freeze({
  formatBytes,
  journalStatusLabel,
  bindDoubleConfirmation,
  renderJournalList,
  renderTaskList,
  formatVirtualListProbe,
  diagnoseVirtualList,
  formatCoordinateRecoveryProbe,
  diagnoseCoordinateRecovery,
  loadTasks,
  startSegmentedExport
});
if (typeof globalThis !== 'undefined') globalThis.ColaPopupV2 = PopupV2Api;
if (typeof module !== 'undefined' && module.exports) module.exports = PopupV2Api;
