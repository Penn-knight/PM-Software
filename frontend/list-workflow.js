import { groupStatusLabel } from './task-group-status.js?v=5';

// Group transitions are scoped to a list. Never merge equal labels across lists
// or substitute the retired project status definitions when a list is empty.
export function listWorkflows(projectID, target, lists, groups) {
  const listKey = target === 'bug' ? 'bug_list_id' : 'task_list_id';
  const project = Number(projectID);
  const byList = new Map();
  for (const group of groups) {
    if (Number(group.project_id) !== project) continue;
    const listID = Number(group[listKey]);
    if (!byList.has(listID)) byList.set(listID, []);
    byList.get(listID).push({ id: group.id, label: groupStatusLabel(group.name) });
  }
  const workflows = [];
  for (const list of lists) {
    const options = byList.get(Number(list.id));
    if (Number(list.project_id) === project && options) workflows.push({ id: list.id, name: list.name, options });
  }
  return workflows;
}

export function renderWorkflowPreview(workflows, escapeHTML) {
  const placeholder = '<span class="workflow-placeholder" aria-hidden="true"></span>';
  // Show known labels immediately. Rule values and controls belong to the server response.
  const lists = workflows.length ? workflows : [{name: '', options: Array(3).fill({label: ''})}];
  return lists.map(list => {
    const label = option => escapeHTML(option.label) || placeholder;
    const columns = list.options.map(option => '<th scope="col">' + label(option) + '</th>').join('');
    const rows = list.options.map(option => '<tr><th scope="row">' + (option.label ? '从【' + label(option) + '】可流转到' : placeholder)
      + '</th><td colspan="' + list.options.length + '">' + placeholder + '</td></tr>').join('');
    return '<section><table class="workflow-matrix" aria-busy="true" aria-label="' + escapeHTML(list.name) + '流转矩阵"><thead><tr><th>当前状态 / 目标状态</th>'
      + columns + '</tr></thead><tbody>' + rows + '</tbody></table></section>';
  }).join('');
}

export function renderListWorkflows(workflows, escapeHTML, { blocked = [], canManage = false } = {}) {
  const denied = new Set(blocked.map(edge => `${edge.from}:${edge.to}`));
  return workflows.map(list => `<section><table class="workflow-matrix" aria-label="${escapeHTML(list.name)}流转矩阵"><thead><tr><th>当前状态 / 目标状态</th>${list.options.map(option => `<th scope="col">${escapeHTML(option.label)}</th>`).join('')}</tr></thead><tbody>${list.options.map(from => `<tr><th scope="row">从【${escapeHTML(from.label)}】可流转到</th>${list.options.map(to => `<td><input type="checkbox" data-workflow-from="${Number(from.id)}" data-workflow-to="${Number(to.id)}" ${from.id === to.id || !denied.has(`${from.id}:${to.id}`) ? 'checked' : ''} ${!canManage || from.id === to.id ? 'disabled' : ''} aria-label="从${escapeHTML(from.label)}流转到${escapeHTML(to.label)}"></td>`).join('')}</tr>`).join('')}</tbody></table></section>`).join('');
}

export function workflowBlockedEdges(inputs) {
  return [...inputs].filter(input => !input.checked && input.dataset.workflowFrom !== input.dataset.workflowTo)
    .map(input => ({ from: Number(input.dataset.workflowFrom), to: Number(input.dataset.workflowTo) }));
}
