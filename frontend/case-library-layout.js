export const caseLibraryColumns = [
  ['id', '序号'], ['module', '模块'], ['title', '测试点'], ['priority', '等级'],
  ['precondition', '前置条件'], ['action', '操作步骤'], ['expected', '预期结果'], ['type', '备注'],
  ['execution-status', '状态'],
  ['execution-result', '执行结果'], ['actual-result', '实际结果'], ['completed-at', '完成时间'],
];

export function caseLibraryOrder(userID, save) {
  const keys = caseLibraryColumns.map(([key]) => key);
  const storageKey = `case-library-column-order:${Number(userID)}`;
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch { /* Invalid or unavailable storage falls back to the default layout. */ }
  const storedOrder = Array.isArray(saved) ? saved : saved?.order;
  if (!Array.isArray(storedOrder)) return keys;
  const order = [...new Set([...storedOrder.filter(key => keys.includes(key)), ...keys])];
  if (!storedOrder.includes('execution-status')) {
    order.splice(order.indexOf('execution-status'), 1);
    order.splice(order.indexOf('type') + 1, 0, 'execution-status');
  }
  // Upgrade legacy layouts once; later manual drag choices remain account-owned.
  if (Array.isArray(saved)) {
    if (order.indexOf('precondition') > order.indexOf('action')) {
      order.splice(order.indexOf('precondition'), 1);
      order.splice(order.indexOf('action'), 0, 'precondition');
    }
    if (Number.isSafeInteger(Number(userID)) && Number(userID) > 0) {
      try {
        const value = JSON.stringify({ version: 2, order });
        if (save) save(storageKey, value);
        else localStorage.setItem(storageKey, value);
      } catch { /* Keep the corrected display even if storage is unavailable. */ }
    }
  }
  return order;
}

// Keep the selection column fixed and move both header and body cells by identity.
export function bindCaseLibraryLayout(table, userID, { save, onChange } = {}) {
  let order = caseLibraryOrder(userID, save);
  let dragged = '';
  const headers = () => [...table.querySelectorAll('th[data-case-column]')];
  const apply = () => {
    for (const row of table.rows) {
      const cells = new Map([...row.cells].map(cell => [cell.dataset.caseColumn, cell]));
      for (const key of order) if (cells.has(key)) row.append(cells.get(key));
    }
  };
  const clear = () => {
    dragged = '';
    headers().forEach(header => header.classList.remove('is-column-dragging', 'is-column-drop-target'));
  };
  const move = (from, to) => {
    if (from === to || !order.includes(from) || !order.includes(to)) return;
    const destination = order.indexOf(to);
    order.splice(order.indexOf(from), 1);
    order.splice(destination, 0, from);
    apply();
    if (Number.isSafeInteger(Number(userID)) && Number(userID) > 0) {
      const key = `case-library-column-order:${Number(userID)}`;
      try {
        const value = JSON.stringify({ version: 2, order });
        if (save) save(key, value);
        else localStorage.setItem(key, value);
      } catch { /* Layout remains usable when storage is unavailable. */ }
    }
    onChange?.();
  };
  apply();
  for (const header of headers()) {
    const key = header.dataset.caseColumn;
    header.draggable = true;
    header.tabIndex = 0;
    header.title = '拖动调整列顺序；Alt + 左右方向键移动；拖动边界调整列宽';
    header.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight');
    header.ondragstart = event => {
      if (event.target.closest('button, input')) { event.preventDefault(); return; }
      dragged = key;
      header.classList.add('is-column-dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', key);
    };
    header.ondragover = event => {
      if (!dragged || dragged === key) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      headers().forEach(item => item.classList.toggle('is-column-drop-target', item === header));
    };
    header.ondrop = event => {
      if (!dragged) return;
      event.preventDefault();
      move(dragged, key);
      clear();
    };
    header.ondragend = clear;
    header.onkeydown = event => {
      if (event.target !== header || !event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const visible = headers();
      const target = visible[visible.indexOf(header) + (event.key === 'ArrowLeft' ? -1 : 1)];
      if (target) move(key, target.dataset.caseColumn);
      header.focus();
    };
  }
}
