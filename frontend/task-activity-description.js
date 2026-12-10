import {bugRichTextToPlainText, normalizeBugRichText} from './bug-rich-text.js?v=20260908-format-draft-v16';
import {groupStatusLabel} from './task-group-status.js?v=5';

const fieldNames = {
  updated:'标题', status_changed:'状态', group_status_changed:'状态', assignee_changed:'负责人',
  followers_changed:'关注人', priority_changed:'优先级', severity_changed:'严重程度', type_changed:'类型',
  platforms_changed:'出现平台', reproducible_changed:'是否必现', start_date_changed:'开始时间',
  due_date_changed:'截止时间', task_list_changed:'任务清单', module_changed:'模块', version_changed:'版本',
  found_version_changed:'发现版本', fixed_version_changed:'修复版本', related_task_changed:'关联任务',
  related_test_case_changed:'关联用例', reproduce_steps_changed:'复现步骤', expected_result_changed:'预期结果',
  actual_result_changed:'实际结果',
};
const statuses = {new:'新建', todo:'待处理', assigned:'已指派', in_progress:'进行中', blocked:'阻塞',
  review:'待验收', fixed:'已解决', ready_for_test:'待验证', verified:'已验收', reopened:'重新激活',
  rejected:'已驳回', deferred:'延期中', done:'已完成', closed:'已关闭', cancelled:'已取消'};
const priorities = {P0:'紧急', P1:'高', P2:'中', P3:'低', P4:'最低'};
const severities = {blocker:'致命', critical:'严重', major:'一般', minor:'轻微', suggestion:'次要'};
const types = {functional:'功能', api:'API', ui:'UI', performance:'性能', security:'安全', compatibility:'兼容性',
  development:'开发', requirement:'需求', documentation:'文档', deployment:'部署', testing:'测试', other:'其他'};
const referenceFields = {
  assignee_changed:['users','成员'], task_list_changed:['task_lists','清单'], module_changed:['modules','模块'],
  version_changed:['versions','版本'], found_version_changed:['versions','版本'], fixed_version_changed:['versions','版本'],
  related_task_changed:['tasks','任务'], related_test_case_changed:['test_cases','用例'],
};
const dateFormat = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit',
  day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'});

function parse(value) {
  try { return JSON.parse(value); } catch { return undefined; }
}

function formatDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date).replace(/:00$/, '');
}

function change(name, before, after, single = 'set') {
  if (after == null) return before == null ? `修改了${name}（未记录具体变更）`
    : `修改了${name}（原为“${before || '未设置'}”，新值未记录）`;
  if (before == null) {
    if (!after) return `保存了${name}（未设置，原值未记录）`;
    const result = single === 'edit' ? `修改了${name}：${after}` : `将${name}改为${after}`;
    return result + '（原值未记录）';
  }
  if (before === after) return `保存了${name}（前后均为“${after || '未设置'}”）`;
  if (after === '') return `清除了${name}（原为“${before}”）`;
  return `将${name}从“${before || '未设置'}”改为“${after}”`;
}

function referenceName(id, collection, noun, references, projectID) {
  if (!/^\d+$/.test(id)) return id;
  if (Number(id) === 0) return '';
  const item = references[collection]?.find(row => Number(row.id) === Number(id)
    && (!projectID || !row.project_id || Number(row.project_id) === Number(projectID)));
  return item?.display_name || item?.username || item?.name || item?.title || `${noun} #${id}`;
}

function listValue(value) {
  if (Array.isArray(value)) return value.map(listValue).filter(Boolean).join('、');
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function enumLabel(labels, key) {
  return Object.hasOwn(labels, key) ? labels[key] : key;
}

function displayValue(log, side, refs) {
  const stored = log[side + '_value'];
  const raw = String(stored ?? '').trim();
  const label = String(log[side + '_value_label'] ?? '').trim();
  if (stored == null && !label) return undefined;
  const action = log.action;
  if (action === 'status_changed' && !raw && !label) return undefined;
  if (action === 'assignee_changed' && (raw === '0' || (stored != null && !raw))) return '未分配';
  if (label && label !== raw && !incompleteReferenceLabel(action, raw, label)) {
    return action === 'group_status_changed' ? groupStatusLabel(label) : label;
  }
  const reference = referenceFields[action];
  if (reference) return referenceName(raw, ...reference, refs, log.project_id);
  if (!raw) return '';
  if (action === 'status_changed' || action === 'group_status_changed') {
    if (raw.startsWith('group:')) {
      const group = referenceName(raw.slice(6), log.target_type === 'bug' ? 'bug_groups' : 'task_groups', '分组', refs, log.project_id);
      return groupStatusLabel(group);
    }
    const status = refs.statusLabel?.(raw, log) || enumLabel(statuses, raw);
    return action === 'group_status_changed' ? groupStatusLabel(status) || status : status;
  }
  if (action === 'priority_changed') return refs.priorityLabel?.(raw, log) || enumLabel(priorities, raw);
  if (action === 'severity_changed') return refs.severityLabel?.(raw, log) || enumLabel(severities, raw);
  if (action === 'type_changed') return refs.typeLabel?.(raw, log) || enumLabel(types, raw);
  if (action === 'reproducible_changed') return enumLabel({true:'是', false:'否', 1:'是', 0:'否'}, raw);
  if (action === 'followers_changed' || action === 'platforms_changed') {
    const values = parse(raw);
    if (Array.isArray(values) && action === 'followers_changed') return values.map(id => referenceName(String(id), 'users', '成员', refs, log.project_id)).join('、');
    return values === undefined ? raw : listValue(values);
  }
  if (action === 'start_date_changed' || action === 'due_date_changed') return formatDate(raw);
  if (['reproduce_steps_changed','expected_result_changed','actual_result_changed'].includes(action)) return bugRichTextToPlainText(raw);
  return raw;
}

// Some older responses silently omit deleted followers or use empty-reference labels for nonempty IDs.
function incompleteReferenceLabel(action, raw, label) {
  if (action === 'followers_changed') {
    const ids = parse(raw);
    return Array.isArray(ids) && ids.length > label.split('、').length;
  }
  if (action === 'assignee_changed') return raw && raw !== '0' && ['未知成员','未分配'].includes(label);
  return action === 'task_list_changed' && Number(raw) > 0 && label === '未归属清单';
}

function dateSettingDescription(log, refs) {
  const savedBefore = parse(log.old_value), after = parse(log.new_value);
  // A zero-valued legacy record did not capture the entity's previous date.
  const before = savedBefore && (savedBefore.field || savedBefore.start_at || savedBefore.end_at || savedBefore.remind_at) ? savedBefore : undefined;
  const field = String(after?.field || before?.field || '').trim();
  const isCustom = field.startsWith('custom:');
  const name = {start_date:'开始时间', due_date:'截止时间', closed_at:'关闭时间'}[field]
    || after?.field_label || before?.field_label || (isCustom && refs.customFieldLabel?.(field, log)) || field || '日期';
  // Both date settings carry a copy of the range. Only one endpoint belongs to this field.
  const endpoint = isCustom ? 'end_at' : {start_date:'start_at', due_date:'end_at', closed_at:'end_at'}[field];
  const values = endpoint ? [[endpoint, name], ['remind_at','提醒时间']] : [['remind_at','提醒时间']];
  const parts = [];
  for (const [key, label] of values) {
    const oldValue = formatDate(before?.[key]), newValue = formatDate(after?.[key]);
    if (oldValue === newValue || (!oldValue && !newValue)) continue;
    const subject = key === 'remind_at' && !parts.length ? `${name}的提醒时间` : label;
    if (key === 'remind_at' && !oldValue && newValue) parts.push(`设置了${subject}：${newValue}${oldValue == null ? '（原值未记录）' : ''}`);
    else parts.push(change(subject, oldValue, newValue));
  }
  if (parts.length) return parts.join('，');
  if (endpoint && before?.[endpoint] == null && after?.[endpoint] === '') return change(name, undefined, '');
  if (endpoint && before?.[endpoint] != null && after?.[endpoint] != null && before?.remind_at != null && after?.remind_at != null) {
    return `保存了${name}设置（${name}与提醒时间均未变）`;
  }
  return `保存了${name}设置（未记录具体变更）`;
}

function commentNeedsDetail(log) {
  return [log.old_value, log.new_value].some(value => typeof value === 'string'
    && (value.length > 120 || /[\r\n]|data-pm-rich-text=/.test(value)));
}

function commentChangeDescription(log) {
  const before = log.old_value, after = log.new_value;
  if (log.action === 'comment_deleted') {
    if (!before) return '删除了评论（原正文未记录）';
    return commentNeedsDetail(log) ? '删除了评论' : `删除了评论：“${before}”`;
  }
  if (commentNeedsDetail(log)) return '编辑了评论';
  if (before && after && before !== after) return `编辑了评论，将“${before}”改为“${after}”`;
  if (before && before === after) return `保存了评论（正文仍为“${before}”）`;
  if (after) return `编辑了评论，新正文为“${after}”${before == null ? '（原值未记录）' : '（原正文为空）'}`;
  if (before) return after === '' ? `清除了评论正文（原为“${before}”）` : `编辑了评论（原为“${before}”，新正文未记录）`;
  return '编辑了评论（历史记录未保存正文）';
}

export function taskCenterActivityDescription(log, references = {}) {
  const kindNames = {task_list:'任务清单', task_group:'分组', task_field:'字段', bug_list:'缺陷清单', bug_group:'分组', bug_field:'字段'};
  const kind = kindNames[log?.target_type];
  if (kind) {
    if (log.action === 'groups_reordered') return '调整了分组顺序';
    if (log.action === 'created') return `创建了${kind}${log.new_value ? '：' + log.new_value : ''}`;
    if (log.action === 'deleted') return `删除了${kind}${log.old_value ? '：' + log.old_value : ''}`;
    if (log.action === 'updated') return log.old_value && log.new_value && log.old_value !== log.new_value
      ? `将${kind}“${log.old_value}”重命名为“${log.new_value}”` : change(kind, log.old_value || undefined, log.new_value,'edit');
  }
  switch (log?.action) {
    case 'description_changed': return log.target_type === 'bug' ? '修改了缺陷描述' : '修改了任务描述';
    case 'comment_updated':
    case 'comment_deleted': return commentChangeDescription(log);
    case 'custom_field_changed': {
      const before = parse(log.old_value), after = parse(log.new_value);
      const value = snapshot => snapshot && Object.hasOwn(snapshot, 'value') ? listValue(snapshot.value) : undefined;
      return change(after?.name || before?.name || '自定义字段', value(before), value(after), 'edit');
    }
    case 'date_setting_changed': return dateSettingDescription(log, references);
    case 'list_fields_changed': return '修改了列表字段的显示及顺序';
    case 'detail_fields_changed': return '修改了详情字段的显示及顺序';
  }
  if (!Object.hasOwn(fieldNames, log?.action)) return null;
  const field = fieldNames[log.action];
  if (log.action === 'updated' && !['task','bug','test_case'].includes(log.target_type)) return null;
  if (log.action === 'updated' && !(log.old_value && log.new_value && log.old_value !== log.new_value)) {
    const kind = {task:'任务', bug:'缺陷', test_case:'用例'}[log.target_type];
    const titleNote = log.new_value ? (log.old_value ? `标题仍为“${log.new_value}”，` : `记录标题为“${log.new_value}”，原值未记录，`) : '';
    return `更新了${kind}（${titleNote}历史记录未保存具体变更）`;
  }
  const before = displayValue(log, 'old', references), after = displayValue(log, 'new', references);
  if (before && before === after && referenceFields[log.action] && Number(log.old_value) > 0 && Number(log.new_value) > 0 && Number(log.old_value) !== Number(log.new_value)) {
    return change(field, `${before} #${log.old_value}`, `${after} #${log.new_value}`);
  }
  return change(field, before, after, log.action === 'followers_changed' ? 'edit' : 'set');
}

function snapshotMarkup(label, value) {
  const content = value == null ? '<span class="task-activity-description-empty">未记录</span>'
    : String(value).trim() ? normalizeBugRichText(value) : '<span class="task-activity-description-empty">-空-</span>';
  return `<div class="task-activity-description-snapshot"><span class="task-activity-description-label">${label}</span><div class="task-activity-description-content">${content}</div></div>`;
}

// Use only the saved bodies for descriptions and comments, including deleted content.
export function descriptionChangeMarkup(log) {
  const action = log?.action;
  const isComment = action === 'comment_updated' || action === 'comment_deleted';
  if (action !== 'description_changed' && !(isComment && commentNeedsDetail(log))) return '';
  const before = log.old_value, after = log.new_value;
  if (!before && !after) return '<p class="task-activity-description-history-note">历史记录未保存修改内容</p>';
  const snapshots = action === 'comment_deleted' ? snapshotMarkup('被删除的评论', before)
    : snapshotMarkup('修改前', before) + snapshotMarkup('修改后', after);
  const body = `<div class="task-activity-description-change">${snapshots}</div>`;
  if (!isComment) return body;
  const summary = action === 'comment_deleted' ? '查看被删除的评论' : '查看修改前后的评论';
  return `<details><summary>${summary}</summary>${body}</details>`;
}

