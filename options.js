// === 灵感记录器 - 设置页逻辑 ===

document.addEventListener('DOMContentLoaded', async () => {
  // 加载当前设置
  const { savePath } = await chrome.storage.local.get('savePath');
  document.getElementById('savePath').value = savePath || 'Cola-Inspirations';
  
  // 统计
  const { history = [] } = await chrome.storage.local.get('history');
  document.getElementById('count').textContent = history.length;
  
  // 保存
  document.getElementById('saveBtn').addEventListener('click', async () => {
    const path = document.getElementById('savePath').value.trim() || 'Cola-Inspirations';
    await chrome.storage.local.set({ savePath: path });
    
    const btn = document.getElementById('saveBtn');
    btn.textContent = '✓ 已保存';
    btn.style.background = '#50fa7b';
    setTimeout(() => {
      btn.textContent = '保存设置';
      btn.style.background = '';
    }, 1500);
  });
});
