import { workItemStatusRank } from './work-item-status-sort.js?v=4';

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const directions = {
  text: ['名称正序', '名称倒序'],
  number: ['从小到大', '从大到小'],
  date: ['最早在前', '最新在前'],
  version: ['低版本在前', '高版本在前'],
  priority: ['紧急优先', '低优先级优先'],
  severity: ['严重优先', '轻微优先'],
  status: ['待开始在前', '已关闭在前'],
};

export function workItemSortFields(target, {
  definitions = {}, groups = [], versions = [], deleted = new Set(),
  userName = String, assigneeIDs = item => [item.assignee_id], options = () => [],
} = {}) {
  const fields = [];
  const add = (key, label, type, value) => {
    if (!deleted.has(key)) fields.push({ key, label: definitions[key]?.label || label, type, value });
  };
  const names = ids => ids.filter(id => Number(id) > 0).map(userName).filter(Boolean).sort(collator.compare).join('、');
  const enumValue = (key, defaults) => {
    const configured = options(key);
    const ranks = new Map(defaults.map((id, index) => [id, index]));
    configured.forEach((option, index) => {
      if (!ranks.has(option.value)) ranks.set(option.value, defaults.length + index);
    });
    return item => ranks.get(item[key]) ?? null;
  };
  add('number', 'ID', 'number', item => item[`${target}_code`] || item.id);
  add(target === 'task' ? 'title' : 'name', target === 'task' ? '标题' : '缺陷名称', 'text', item => item.title);
  add('status', '状态', 'status', workItemStatusRank(groups, target));
  add('priority', '优先级', 'priority', enumValue('priority', ['P0', 'P1', 'P2', 'P3', 'P4']));
  if (target === 'bug') {
    add('severity', '严重程度', 'severity', enumValue('severity', ['blocker', 'critical', 'major', 'minor', 'suggestion']));
    for (const [key, label] of [['type', '类型'], ['platforms', '平台']]) {
      const labels = new Map(options(key).map(option => [option.value, option.label]));
      add(key, label, 'text', item => Array.isArray(item[key])
        ? item[key].map(value => labels.get(value) || value).sort(collator.compare).join('、')
        : labels.get(item[key]) || item[key]);
    }
    const versionNames = new Map(versions.map(version => [Number(version.id), version.name]));
    add('version', '版本', 'version', item => versionNames.get(Number(item.found_version_id)) || item.found_version_name);
  }
  add('assignee', '负责人', 'text', item => names(assigneeIDs(item)));
  add('creator', '创建人', 'text', item => names([item.created_by]));
  const dates = [
    ['start-at', '开始时间', 'start_date'], ['due-at', '截止时间', 'due_date'],
    ['created-at', '创建时间', 'created_at'],
    ...(target === 'task' ? [['completed-at', '完成时间', 'completed_at']] : []),
  ];
  dates.forEach(([key, label, property]) => add(key, label, 'date', item => item[property]));
  for (const [key, definition] of Object.entries(definitions)) {
    const field = definition.customField;
    if (!field || !['text', 'multiline', 'number', 'date', 'person', 'single-select', 'multi-select', 'radio', 'checkbox'].includes(field.type)) continue;
    const type = field.type === 'number' || field.type === 'date' ? field.type
      : definition.label === '版本' ? 'version' : 'text';
    add(key, definition.label, type, item => {
      const raw = item.custom_fields?.[field.id];
      if (field.type === 'person') return names(Array.isArray(raw) ? raw : String(raw ?? '').split(/[,，\s]+/));
      return Array.isArray(raw) ? [...raw].sort(collator.compare).join('、') : raw;
    });
  }
  return fields;
}

export function workItemSortChoices(fields) {
  return [{ mode: 'manual', label: '默认顺序' }, ...fields.flatMap(field =>
    ['asc', 'desc'].map((direction, index) => ({
      mode: `${field.key}:${direction}`, field: field.key, fieldLabel: field.label,
      label: directions[field.type][index],
    })))];
}

export function normalizeWorkItemSortMode(mode, fields) {
  // Older date-only selections meant newest first.
  const candidate = fields.some(field => field.key === mode && field.type === 'date') ? `${mode}:desc` : mode;
  return workItemSortChoices(fields).some(choice => choice.mode === candidate) ? candidate : 'manual';
}

export function sortWorkItems(items, mode, fields) {
  const source = Array.isArray(items) ? items : [];
  const normalized = normalizeWorkItemSortMode(mode, fields);
  if (normalized === 'manual') return source;
  const separator = normalized.lastIndexOf(':');
  const field = fields.find(candidate => candidate.key === normalized.slice(0, separator));
  const direction = normalized.slice(separator + 1) === 'asc' ? 1 : -1;
  const valueFor = item => {
    const raw = field.value(item);
    if (raw == null || typeof raw === 'string' && !raw.trim()) return null;
    if (field.type === 'date') {
      const timestamp = raw instanceof Date ? raw.getTime() : Date.parse(raw);
      return Number.isFinite(timestamp) ? timestamp : null;
    }
    if (['number', 'priority', 'severity', 'status'].includes(field.type)) {
      const number = Number(raw);
      return Number.isFinite(number) ? number : null;
    }
    return String(raw);
  };
  return source.map((item, index) => ({ item, index, value: valueFor(item) }))
    .sort((left, right) => {
      if (left.value === null || right.value === null) {
        return left.value === right.value ? left.index - right.index : left.value === null ? 1 : -1;
      }
      const comparison = typeof left.value === 'number' ? left.value - right.value : collator.compare(left.value, right.value);
      return comparison * direction || left.index - right.index;
    }).map(({ item }) => item);
}

export function renderWorkItemSortMenu({ menu, trigger, label, target, mode, fields }) {
  const selectedMode = normalizeWorkItemSortMode(mode, fields);
  const choices = workItemSortChoices(fields);
  const selected = choices.find(choice => choice.mode === selectedMode);
  const direction = selectedMode.endsWith(':desc') ? 'desc' : 'asc';
  if (label) label.textContent = selected.field ? `${selected.fieldLabel} · ${direction === 'asc' ? '升序' : '降序'}` : selected.label;
  trigger?.setAttribute('aria-label', `${target === 'task' ? '任务' : '缺陷'}排序：${label?.textContent || selected.label}`);
  if (!menu) return selectedMode;
  const document = menu.ownerDocument;
  const fragment = document.createDocumentFragment();
  const buttonFor = choice => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset[`${target}SortMode`] = choice.mode;
    button.setAttribute('role', 'menuitemradio');
    button.setAttribute('aria-checked', String(choice.mode === selectedMode));
    button.setAttribute('aria-label', choice.field ? `${choice.fieldLabel}：${choice.label}` : choice.label);
    const text = document.createElement('span');
    text.textContent = choice.label;
    const check = document.createElement('span');
    check.className = 'task-sort-menu-check';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = '√';
    button.append(text, check);
    return button;
  };
  fragment.append(buttonFor(choices[0]));
  const directions = document.createElement('div');
  directions.className = 'work-item-sort-directions';
  directions.setAttribute('role', 'group');
  directions.setAttribute('aria-label', '排序方向');
  for (const value of ['asc', 'desc']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.sortDirection = value;
    button.disabled = !selected.field;
    if (selected.field) button.dataset[`${target}SortMode`] = `${selected.field}:${value}`;
    button.setAttribute('aria-pressed', String(Boolean(selected.field) && direction === value));
    button.textContent = value === 'asc' ? '升序' : '降序';
    directions.append(button);
  }
  fragment.append(directions);
  fields.forEach(field => {
    const choice = choices.find(candidate => candidate.mode === `${field.key}:${direction}`);
    const button = buttonFor(choice);
    button.dataset.sortField = field.key;
    button.setAttribute('aria-label', field.label);
    button.firstElementChild.textContent = field.label;
    fragment.append(button);
  });
  menu.replaceChildren(fragment);
  return selectedMode;
}

export function handleWorkItemSortKey(event, menu, close, trigger) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    close();
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); trigger?.focus(); }
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
  if (!buttons.length) return;
  event.preventDefault();
  const current = buttons.indexOf(menu.ownerDocument.activeElement);
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[index].focus();
}
