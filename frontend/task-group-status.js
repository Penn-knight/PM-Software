const meanings = {
  '待开始':'new', '未开始':'new', '新建':'new', '进行中':'in_progress', '处理中':'in_progress',
  '已解决':'fixed', '已验收':'verified', '已完成':'done', '已关闭':'closed', '延期中':'deferred',
  '延期':'deferred', '重新激活':'reopened', '已驳回':'rejected',
};
export function groupStatusMeaning(name, fallback = 'in_progress') {
  const key = String(name || '').replace(/[^\p{L}\p{N}]/gu,'');
  return Object.hasOwn(meanings, key) ? meanings[key] : fallback;
}
export function groupStatusLabel(name) {
  return String(name || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
}
// Keep existing and newly created list headings consistent with plain status labels.
export function groupHeadingLabel(name) {
  return groupStatusLabel(name);
}
export function taskGroupStatusOptions(task, groups) {
  if (!Number(task?.task_list_id)) return [];
  return groups.filter(group => Number(group.project_id) === Number(task.project_id)
    && Number(group.task_list_id) === Number(task.task_list_id)).map(group => {
    const semantic = groupStatusMeaning(group.name);
    const color = ({new:'var(--ui-priority-lowest)', fixed:'#239b72',
      done:'#239b72', closed:'#8793a5', deferred:'#b29a35'})[semantic] || '#5083d5';
    return {value:`group:${group.id}`, label:groupStatusLabel(group.name), tone:semantic.replaceAll('_','-'), color, semantic};
  });
}
