function isEditableTarget(target) {
  return target?.matches?.('input, textarea, select') ||
    Boolean(target?.closest?.('[contenteditable="true"], [contenteditable=""], .bug-rich-text-editor'));
}

function showShortcutHelp(doc) {
  const dialog = doc.createElement('dialog');
  dialog.className = 'mac-sheet-dialog mac-shortcuts-dialog';
  dialog.setAttribute('aria-label', '键盘快捷键');
  dialog.innerHTML = `
    <div class="mac-sheet-form">
      <header class="mac-sheet-header">
        <h2>键盘快捷键</h2>
        <button type="button" class="mac-sheet-close" aria-label="关闭">×</button>
      </header>
      <div class="mac-sheet-body mac-shortcuts-list">
        <div class="mac-shortcut-row"><span>快速新建当前模块任务 / 缺陷</span><kbd>C</kbd></div>
        <div class="mac-shortcut-row"><span>聚焦当前列表关键词搜索框</span><kbd>/</kbd></div>
        <div class="mac-shortcut-row"><span>查看键盘快捷键速查表</span><kbd>?</kbd></div>
        <div class="mac-shortcut-row"><span>关闭当前弹窗、抽屉或菜单</span><kbd>Esc</kbd></div>
      </div>
    </div>`;
  dialog.querySelector('.mac-sheet-close').onclick = () => dialog.close();
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  doc.body.append(dialog);
  dialog.showModal();
}

export function mountKeyboardShortcuts({isAuthenticated, onQuickCreate, doc = document}) {
  doc.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey ||
        !isAuthenticated() || isEditableTarget(event.target) || doc.querySelector('dialog[open]')) return;
    if (event.key === '?' || (event.shiftKey && event.key === '/')) {
      event.preventDefault();
      showShortcutHelp(doc);
    } else if (event.key === '/') {
      const search = doc.querySelector('.view.active [data-view-search-input]:not([hidden])');
      if (search) {
        event.preventDefault();
        search.focus();
        search.select();
      }
    } else if (event.key.toLowerCase() === 'c' && !event.shiftKey && onQuickCreate()) {
      event.preventDefault();
    }
  });
}
