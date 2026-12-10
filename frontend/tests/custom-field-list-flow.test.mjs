import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const picker = readFileSync(new URL('../field-layout-picker.js', import.meta.url), 'utf8').replace('export function ', 'function ');
function functionSource(name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
class Element {
  constructor() {
    this.nodes = new Map(); this.listeners = {}; this.dataset = {}; this.value = ''; this.innerHTML = ''; this.hidden = false; this.disabled = false; this.isConnected = true;
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  querySelector(selector) { if (!this.nodes.has(selector)) this.nodes.set(selector, new Element()); return this.nodes.get(selector); }
  querySelectorAll() { return []; }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  remove() { this.removed = true; }
  focus() { this.focused = true; }
}
function setup(target = 'bug') {
  const overlays = [], effects = [], header = { innerHTML: '' };
  let failActivity = false, failDelete = false;
  const ctx = vm.createContext({
    document: { createElement: () => new Element(), body: { append: overlay => overlays.push(overlay) }, addEventListener() {}, removeEventListener() {} },
    state: { activeProjectId: 3, projectContextRevision: 0, tasks: [], bugs: [] },
    createProjectRequestContext: () => ({ projectID: 3, isCurrent: () => true }),
    canManageFields: () => true, canReorderFields: () => true,
    taskCreatedFields: [{ id: 'channel', title: '发布渠道', type: 'single-select', options: ['商店', '官网'], taskCenterAttached: false, bugCenterAttached: false }],
    taskFieldDefinitions: { title: { label: '任务名' }, creator: { label: '创建人' }, status: { label: '状态' } },
    bugColumnDefinitions: { name: { label: '缺陷名' }, creator: { label: '创建人' }, status: { label: '状态' } },
    taskFieldOrder: ['title', 'creator', 'status'], taskFieldVisibility: new Set(['title']),
    bugColumnOrder: ['name', 'creator', 'status'], bugColumnVisibility: new Set(['name']), bugDeletedColumns: new Set(),
    taskCustomFieldTypeLabels: { text: '单行文本', 'single-select': '单选', person: '人员' },
    linkedBugVersionFields: () => [], isTaskCustomFieldSystemLabelConflict: () => false,
    configuredSystemField: () => null, activeFieldOptions: () => [], customFieldOptionColor: () => 'gray',
    elements: { bugTable: {} }, $: () => header, escapeAttribute: value => value, escapeHTML: value => value,
    api: async () => { if (failActivity) throw new Error('布局保存失败'); },
    deleteCreatedCustomFieldById: async () => { if (failDelete) throw new Error('删除失败：权限不足。字段未删除，请重试。'); },
    editFieldFromLayout: async () => {}, createFieldFromLayout: async () => {},
    ...Object.fromEntries(['closeTaskFieldConfig', 'closeBugColumnMenu', 'saveTaskCustomFields', 'saveTaskFieldConfiguration', 'saveBugFieldConfiguration', 'renderTaskFieldConfiguration', 'applyBugColumnVisibility', 'syncBugColumnMenuFromHeaders', 'renderTasks', 'renderBugs', 'initializeGlobalColumnResizers'].map(name => [name, () => effects.push(name)])),
  });
  vm.runInContext(picker, ctx);
  for (const name of ['taskCustomFieldKey', 'fieldLayoutSystemKey', 'taskSystemFieldTypeGuess', 'registerAttachedTaskCustomFields', 'registerAttachedBugCustomFields', 'openWorkItemFieldLayout']) vm.runInContext(functionSource(name), ctx);
  const open = () => { ctx.openWorkItemFieldLayout(target, 'list', new Element()); return overlays.at(-1); };
  return { ctx, overlays, effects, header, open, activityFailure: () => { failActivity = true; }, deletionFailure: () => { failDelete = true; } };
}
function choose(overlay, key, checked) {
  overlay.querySelector('.field-layout-groups').listeners.change({ target: { dataset: { key }, checked } });
}
function click(overlay, selector) {
  const target = { closest: query => query === selector ? target : null };
  return overlay.listeners.click({ target });
}

test('the current field picker renders selectable fields, management actions and live search', async () => {
  const s = setup(), overlay = s.open(), groups = overlay.querySelector('.field-layout-groups');
  assert.match(groups.innerHTML, /data-key="custom:channel"/);
  assert.match(groups.innerHTML, /发布渠道/);
  await click(overlay, '[data-manage]');
  const manager = overlay.querySelector('.field-manager-table-wrap');
  assert.match(manager.innerHTML, /aria-label="编辑发布渠道"/);
  assert.match(manager.innerHTML, /aria-label="删除发布渠道"/);
  assert.match(manager.innerHTML, /aria-label="编辑状态"[^>]*disabled/);
  assert.doesNotMatch(manager.innerHTML, /aria-label="删除状态"/);
  const search = overlay.querySelector('input'); search.value = '不存在'; search.listeners.input();
  assert.match(manager.innerHTML, /没有匹配的字段/);
  assert.doesNotMatch(manager.innerHTML, /data-field-key="custom:channel"/);
});

for (const target of ['bug', 'task']) test(`${target}: selecting attaches only on confirmation, and hiding preserves the reusable field`, async () => {
  const s = setup(target), overlay = s.open(), key = 'custom:channel';
  choose(overlay, key, true);
  assert.equal(s.ctx.taskCreatedFields[0][target === 'bug' ? 'bugCenterAttached' : 'taskCenterAttached'], false);
  assert.deepEqual(s.effects.filter(name => name.startsWith('save')), []);
  await click(overlay, '[data-save]');
  const definitions = target === 'bug' ? s.ctx.bugColumnDefinitions : s.ctx.taskFieldDefinitions;
  const visible = target === 'bug' ? s.ctx.bugColumnVisibility : s.ctx.taskFieldVisibility;
  assert.equal(definitions[key].label, '发布渠道');
  assert.ok(visible.has(key));
  assert.equal(overlay.removed, true);
  assert.equal(overlay.querySelector('[role=status]').hidden, true, 'a successful save must not swallow an error while closing');
  const hidden = s.open(); choose(hidden, key, false); await click(hidden, '[data-save]');
  assert.equal(visible.has(key), false);
  assert.equal(s.ctx.taskCreatedFields.length, 1, 'hiding must not delete the registry field');
  assert.equal(s.ctx.taskCreatedFields[0][target === 'bug' ? 'bugCenterAttached' : 'taskCenterAttached'], true);
  const restored = s.open(); choose(restored, key, true); await click(restored, '[data-save]');
  assert.ok(visible.has(key));
  const order = target === 'bug' ? s.ctx.bugColumnOrder : s.ctx.taskFieldOrder;
  assert.equal(order.filter(item => item === key).length, 1, 'repeated visibility changes must not duplicate columns');
  if (target === 'bug') assert.match(s.header.innerHTML, /data-bug-column-key="custom:channel"[^>]*>发布渠道/);
});

test('cancelled draft selection never attaches or persists a field', async () => {
  const s = setup(), overlay = s.open();
  choose(overlay, 'custom:channel', true); await click(overlay, '[data-close]');
  assert.equal(overlay.removed, true);
  assert.equal(s.ctx.taskCreatedFields[0].bugCenterAttached, false);
  assert.equal(s.ctx.bugColumnVisibility.has('custom:channel'), false);
  assert.deepEqual(s.effects.filter(name => name.startsWith('save')), []);
});

test('a task layout save failure keeps the draft open and leaves both views unchanged', async () => {
  const s = setup('task'), overlay = s.open(); s.activityFailure();
  choose(overlay, 'custom:channel', true); await click(overlay, '[data-save]');
  const status = overlay.querySelector('[role=status]');
  assert.equal(status.hidden, false); assert.match(status.textContent, /布局保存失败/);
  assert.notEqual(overlay.removed, true); assert.equal(overlay.querySelector('[data-save]').disabled, false);
  assert.equal(s.ctx.taskCreatedFields[0].taskCenterAttached, false);
  assert.equal(s.ctx.taskFieldVisibility.has('custom:channel'), false);
  assert.equal(s.ctx.bugColumnVisibility.has('custom:channel'), false);
  assert.match(overlay.querySelector('ol').innerHTML, /data-key="custom:channel"/);
});

test('the field manager displays failed deletion and retains the field and controls', async () => {
  const s = setup(), overlay = s.open(); s.deletionFailure(); await click(overlay, '[data-manage]');
  const button = { disabled: false, dataset: { fieldAction: 'delete' }, closest: () => ({ dataset: { fieldKey: 'custom:channel' } }) };
  await overlay.listeners.click({ target: { closest: selector => selector === '[data-field-action]' ? button : null } });
  const status = overlay.querySelector('[role=status]');
  assert.equal(status.hidden, false); assert.match(status.textContent, /删除失败.*权限不足.*字段未删除/);
  assert.match(overlay.querySelector('.field-manager-table-wrap').innerHTML, /data-field-key="custom:channel"/);
  assert.notEqual(overlay.removed, true); assert.equal(overlay.inert, false);
  assert.equal(overlay.querySelector('input').focused, true);
});
