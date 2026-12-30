import { groupStatusLabel, groupStatusMeaning } from './task-group-status.js?v=6';
import { indexWorkItemGroups } from './work-item-navigation-counts.js?v=4';

// The first name is the current default. Only replace old defaults for the same code.
const statusNames = new Map([
  ['new', ['待开始', '新建', '未开始']],
  ['todo', ['待开始', '新建', '待处理']],
  ['in_progress', ['进行中', '处理中']],
  ['fixed', ['已解决', '已修复']],
  ['resolved', ['已解决']],
  ['deferred', ['延期中', '延期', '已延期']],
  ['verified', ['已验收', '已验证']], ['closed', ['已关闭']], ['done', ['已完成']],
  ['assigned', ['已指派']], ['reopened', ['重新激活']], ['rejected', ['已驳回']],
  ['cancelled', ['已取消']], ['ready_for_test', ['待验证']], ['review', ['待验收']],
  ['blocked', ['阻塞']],
]);

export function workbenchStatusLabel(value, configuredLabel) {
  const names = statusNames.get(value);
  if (configuredLabel && configuredLabel !== value && !names?.includes(configuredLabel)) return configuredLabel;
  if (String(value).startsWith('group:')) return '未分组';
  return names?.[0] || value;
}

export function completedStatus(kind, status) {
  return status === 'done' || status === 'closed' ||
    (kind === 'task' && status === 'cancelled') || (kind === 'bug' && status === 'verified');
}

// Resolve a display copy only. The original status is still needed for editing and history.
export function workItemsWithStatus(rows, groups, kind, configuredLabel) {
  const findGroup = indexWorkItemGroups(groups || [], kind, group => ({
    label: groupStatusLabel(group.name) || '未分组',
    // A custom stage is open, but must not inflate the “进行中” filter.
    status: groupStatusMeaning(group.name, 'group:' + group.id),
  }));
  return (rows || []).map(row => {
    const group = Number(row[kind + '_list_id']) > 0 && findGroup(row);
    if (group?.label) return {...row, kind, status:group.status, statusLabel:group.label};
    const statusLabel = workbenchStatusLabel(row.status, configuredLabel?.(kind, row.status, row));
    return {...row, kind, statusLabel};
  });
}
