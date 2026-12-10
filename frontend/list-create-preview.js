export function pendingListRow(item, depth, escapeHTML) {
  return `<div class="task-list-item ${depth ? 'task-list-child' : 'task-list-parent'}" style="--task-list-indent:${depth * 16}px" data-pending-list role="status">
    <span class="menu-item task-tree-item"><span class="task-list-label">${escapeHTML(item.name)}</span><small>保存中…</small></span>
  </div>`;
}
