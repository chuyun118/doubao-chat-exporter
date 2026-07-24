// === 灵感记录器 - Background Service Worker ===

importScripts('export-v2-model.js', 'export-v2-journal.js');

const v2Journal = globalThis.ColaExportV2Journal.createJournal({
  indexedDB: globalThis.indexedDB,
  IDBKeyRange: globalThis.IDBKeyRange,
  cryptoApi: globalThis.crypto
});

const CONTENT_JOURNAL_ACTIONS = new Set([
  'journal:createTask',
  'journal:create',
  'journal:append',
  'journal:freeze',
  'journal:reopen',
  'journal:topPending',
  'journal:setCapturePhase',
  'journal:load',
  'journal:recordRun',
  'journal:loadTask',
  'journal:closeSegment',
  'journal:replaceTaskSegment'
]);
const POPUP_JOURNAL_ACTIONS = new Set([
  'journal:list', 'journal:delete', 'journal:listTasks'
]);

function isDoubaoTabSender(sender) {
  try {
    const url = new URL(String(sender?.tab?.url || ''));
    return url.protocol === 'https:' && url.hostname === 'www.doubao.com';
  } catch (_error) {
    return false;
  }
}

function isExtensionPageSender(sender) {
  const extensionId = String(chrome.runtime.id || '');
  return Boolean(
    extensionId &&
    !sender?.tab &&
    sender?.id === extensionId &&
    String(sender?.url || '').startsWith(`chrome-extension://${extensionId}/`)
  );
}

function assertJournalSender(action, sender) {
  if (CONTENT_JOURNAL_ACTIONS.has(action) && isDoubaoTabSender(sender)) return;
  if (POPUP_JOURNAL_ACTIONS.has(action) && isExtensionPageSender(sender)) return;
  throw new Error('sender_not_allowed');
}

async function handleJournalRequest(request, sender) {
  const action = String(request?.action || '');
  const payload = request?.payload || {};
  assertJournalSender(action, sender);
  switch (action) {
    case 'journal:createTask':
      return v2Journal.createTask(payload);
    case 'journal:create':
      return v2Journal.createSession(payload);
    case 'journal:append':
      return v2Journal.appendBatch(payload.sessionId, payload.data);
    case 'journal:freeze':
      return v2Journal.freezeSession(payload.sessionId, payload.data);
    case 'journal:reopen':
      return v2Journal.reopenSession(payload.sessionId, payload.data);
    case 'journal:topPending':
      return v2Journal.markTopPending(payload.sessionId, payload.data);
    case 'journal:setCapturePhase':
      return v2Journal.setCapturePhase(payload.sessionId, payload.data);
    case 'journal:load':
      return v2Journal.loadEvidence(payload.sessionId);
    case 'journal:recordRun':
      return v2Journal.recordRun(payload.sessionId, payload.data);
    case 'journal:list':
      return v2Journal.listSessions();
    case 'journal:delete':
      return v2Journal.deleteSession(payload.sessionId);
    case 'journal:loadTask':
      return v2Journal.loadTask(payload.taskId);
    case 'journal:listTasks':
      return v2Journal.listTasks();
    case 'journal:closeSegment':
      return v2Journal.closeSegment(payload.sessionId, payload.data);
    case 'journal:replaceTaskSegment':
      return v2Journal.replaceTaskSegment(payload.taskId, payload.data);
    default:
      throw new Error('journal_action_unknown');
  }
}

function safeJournalErrorCode(error) {
  const code = String(error?.message || '');
  return /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : 'journal_error';
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!String(request?.action || '').startsWith('journal:')) return false;
  handleJournalRequest(request, sender)
    .then(result => sendResponse({ ok: true, result }))
    .catch(error => sendResponse({ ok: false, code: safeJournalErrorCode(error) }));
  return true;
});

const CONTEXT_MENU_ITEMS = [
  {
    id: 'save-selection-as-inspiration',
    title: '✨ 记录选中文字为灵感',
    contexts: ['selection']
  },
  {
    id: 'save-page-as-inspiration',
    title: '✨ 记录此页面为灵感',
    contexts: ['page']
  },
  {
    id: 'export-chat-as-inspiration',
    title: '✨ 导出此页面对话到灵感库',
    contexts: ['page']
  }
];

// 安装或升级时执行幂等初始化，避免重复菜单 ID 变成扩展错误。
chrome.runtime.onInstalled.addListener(() => {
  initializeExtension().catch(error => {
    console.error('[灵感记录器] 初始化失败', error);
  });
});

async function initializeExtension() {
  const { savePath } = await chrome.storage.local.get('savePath');
  if (!savePath) {
    await chrome.storage.local.set({ savePath: 'Cola-Inspirations' });
  }

  await chrome.contextMenus.removeAll();
  await Promise.all(CONTEXT_MENU_ITEMS.map(createContextMenu));
  console.log('灵感记录器已安装');
}

function createContextMenu(item) {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.create(item, () => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
      } else {
        resolve();
      }
    });
  });
}

// 右键菜单处理
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'save-selection-as-inspiration') {
    const selection = info.selectionText || '';
    const md = buildMarkdownContent({
      content: selection,
      tags: ['剪藏'],
      pageUrl: info.pageUrl || tab?.url || '',
      pageTitle: tab?.title || '',
      selection: ''
    });
    await downloadMarkdown(md, selection);
  } else if (info.menuItemId === 'save-page-as-inspiration') {
    const md = buildMarkdownContent({
      content: `[${tab?.title || '页面'}](${tab?.url})`,
      tags: ['网页剪藏'],
      pageUrl: tab?.url || '',
      pageTitle: tab?.title || '',
      selection: ''
    });
    await downloadMarkdown(md, tab?.title || '页面');
  } else if (info.menuItemId === 'export-chat-as-inspiration') {
    // 触发导出：打开 popup
    chrome.action.openPopup?.();
  }
});

// 快捷键命令
chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'save-quick-note') {
    // 快速保存：直接弹出一个通知，让用户在 popup 中输入
    chrome.action.openPopup?.();
  }
});

// === 工具函数 ===

function buildMarkdownContent(data) {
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

async function downloadMarkdown(md, titleText) {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const h = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  
  const title = (titleText || '灵感').split('\n')[0].slice(0, 30).trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '') || '灵感';
  
  const { savePath } = await chrome.storage.local.get('savePath');
  const fullPath = savePath
    ? `${savePath}/${y}-${m}/${y}-${m}-${d}-${h}${min}-${title}.md`.replace(/\/+/g, '/')
    : `Cola-Inspirations/${y}-${m}/${y}-${m}-${d}-${h}${min}-${title}.md`;
  
  const blob = new Blob([md], { type: 'text/markdown' });
  const reader = new FileReader();
  
  return new Promise((resolve) => {
    reader.onload = async function() {
      await chrome.downloads.download({
        url: reader.result,
        filename: fullPath,
        saveAs: false,
        conflictAction: 'uniquify'
      });
      
      // 保存到本地记录
      const { history = [] } = await chrome.storage.local.get('history');
      history.unshift({
        content: titleText.slice(0, 100),
        tags: ['右键剪藏'],
        url: '',
        time: now.toISOString(),
        filename: fullPath
      });
      if (history.length > 200) history.length = 200;
      await chrome.storage.local.set({ history });
      
      resolve();
    };
    reader.readAsDataURL(blob);
  });
}
