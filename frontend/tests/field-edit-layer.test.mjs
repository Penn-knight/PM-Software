import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const appSource = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const popoverSource = readFileSync(new URL('../field-create-popover.js', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replace('export function ', 'function ');
function functionSource(name) {
  const start = appSource.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, name);
  return appSource.slice(start, appSource.indexOf('\n}', start) + 2);
}
const initialDraft = () => ({ title: '发布渠道', type: 'single-select', options: ['商店', '官网'], metadata: [{ color: 'red' }, { color: 'green' }] });

function popoverSetup({ initial = initialDraft(), lockedType = false, fixedOptions = false, reuseContext = null } = {}) {
  const requests = [], listeners = {};
  let rowModel;
  const document = { activeElement: null, body: { append() {} }, querySelector: () => null,
    addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener: type => { delete listeners[type]; } };
  class Element {
    constructor() { this.value = ''; this.textContent = ''; this.hidden = false; this.disabled = false; this.attributes = {}; this.listeners = {}; this.style = {}; this.dataset = {}; this.nodes = new Map(); this.classList = { add() {} }; }
    querySelector(key) { if (!this.nodes.has(key)) this.nodes.set(key, new Element()); return this.nodes.get(key); }
    querySelectorAll() { return []; }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    focus() { document.activeElement = this; }
    remove() { this.removed = true; }
    before() {}
    insertAdjacentHTML() {}
    getClientRects() { return this.hidden ? [] : [{}]; }
  }
  const overlay = new Element(), form = new Element(); overlay.nodes.set('form', form);
  document.createElement = () => overlay;
  const title = new Element(), type = new Element(), submit = form.querySelector('[data-create-only]');
  type.value = 'text'; type.options = ['text', 'single-select'].map(value => ({ value })); type.add = option => type.options.push(option);
  const toggle = form.querySelector('[data-type-toggle]'), cancel = form.querySelector('[data-cancel]'), add = form.querySelector('[data-add-option]');
  const controls = [title, type, toggle, cancel, submit, add]; form.elements = Object.assign(controls, { title, type });
  form.querySelectorAll = selector => selector === '[type=submit]' ? [submit] : controls;
  const status = form.querySelector('[role=status]'); status.hidden = true;
  const options = form.querySelector('.field-create-options'); options.hidden = true;
  const rows = form.querySelector('.task-custom-field-options');
  const menu = form.querySelector('.field-create-type-menu'); menu.hidden = true;
  const choices = ['text', 'single-select'].map(key => { const node = new Element(); node.dataset.fieldType = key; return node; });
  menu.querySelectorAll = () => choices; menu.querySelector = () => choices.find(choice => choice.attributes['aria-selected'] === 'true');
  const ctx = reuseContext || vm.createContext();
  Object.assign(ctx, {
    document, window: { addEventListener() {}, removeEventListener() {} }, innerWidth: 1024, innerHeight: 768,
    fieldTypeLabels: { text: '单行文本', 'single-select': '单选' }, fieldOptionTypes: new Set(['single-select']), fieldTypeIcon: () => '',
    FormData: class { constructor(form) { this.form = form; } get(key) { return this.form.elements[key].value; } },
    renderFieldOptionRows: model => {
      rowModel = model;
      controls.splice(6);
      rows.inputs = model.values.map((value, index) => { const input = new Element(); input.value = value; input.dataset.taskCustomFieldOptionInput = index; controls.push(input); return input; });
      rows.removes = model.values.map(() => { const button = new Element(); button.disabled = !model.canRemove; controls.push(button); return button; });
      rows.querySelectorAll = () => rows.removes;
      rows.lastElementChild = { querySelector: () => rows.inputs.at(-1) };
    },
  });
  if (!reuseContext) vm.runInContext(popoverSource, ctx);
  const result = ctx.openFieldCreatePopover({ initial, lockedType, fixedOptions, count: 0,
    optionEditor: { colorPicker: { close() {} } },
    save: draft => new Promise((resolve, reject) => requests.push({ draft, resolve, reject })),
  });
  return { ctx, overlay, form, title, type, toggle, status, rows, controls, requests, result, document, initial,
    submit: () => form.listeners.submit({ preventDefault() {} }),
    outside: () => overlay.listeners.click({ target: overlay }),
    escape: () => listeners.keydown?.({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} }),
    option: (index, value) => { const input = rows.inputs[index]; input.value = value; rows.listeners.input({ target: { closest: () => input } }); },
    model: () => rowModel,
  };
}

test('outside cancellation discards both unchanged and edited drafts without saving', async () => {
  for (const changed of [false, true]) {
    const s = popoverSetup();
    if (changed) { s.title.value = '未保存标题'; s.option(0, '未保存选项'); }
    s.outside();
    assert.equal(await s.result, null);
    assert.equal(s.overlay.removed, true);
    assert.equal(s.requests.length, 0);
    assert.deepEqual(s.initial.options, ['商店', '官网']);
  }
});

for (const creating of [true, false]) test(`${creating ? 'create' : 'edit'} submit suppresses repeat clicks and cannot close while saving`, async () => {
  const s = popoverSetup({ initial: creating ? null : initialDraft() });
  s.title.value = '发布渠道';
  const first = s.submit(), duplicate = s.submit();
  s.outside(); s.escape();
  assert.equal(s.requests.length, 1);
  assert.equal(s.form.attributes['aria-busy'], 'true');
  assert.ok(s.controls.every(control => control.disabled));
  assert.notEqual(s.overlay.removed, true);
  s.requests[0].resolve('custom:channel');
  await Promise.all([first, duplicate]);
  assert.equal((await s.result).key, 'custom:channel');
  assert.equal(s.overlay.removed, true);
});

test('failed save keeps the current editor and draft visible and allows one retry', async () => {
  const s = popoverSetup({ lockedType: true, fixedOptions: true });
  s.title.value = '新渠道'; s.option(0, '新商店');
  const failed = s.submit(); s.requests[0].reject(new Error('保存失败：权限不足')); await failed;
  assert.notEqual(s.overlay.removed, true);
  assert.equal(s.status.hidden, false); assert.match(s.status.textContent, /保存失败.*权限不足/);
  assert.equal(s.title.value, '新渠道'); assert.equal(s.rows.inputs[0].value, '新商店');
  assert.equal(s.form.attributes['aria-busy'], 'false'); assert.equal(s.title.disabled, false);
  assert.equal(s.toggle.disabled, true); assert.ok(s.rows.removes.every(button => button.disabled));
  const retry = s.submit(); assert.equal(s.requests.length, 2);
  assert.equal(s.requests[1].draft.title, '新渠道'); assert.deepEqual([...s.requests[1].draft.options], ['新商店', '官网']);
  s.requests[1].resolve('custom:channel'); await retry; await s.result;
});

test('failed creation displays its error, preserves the draft and unlocks a retry', async () => {
  const s = popoverSetup({ initial: null }); s.title.value = '发布渠道';
  const failed = s.submit(); s.requests[0].reject(new Error('创建失败：权限不足')); await failed;
  assert.notEqual(s.overlay.removed, true);
  assert.equal(s.status.hidden, false); assert.match(s.status.textContent, /创建失败.*权限不足/);
  assert.equal(s.title.value, '发布渠道'); assert.equal(s.form.attributes['aria-busy'], 'false');
  assert.ok(s.controls.every(control => !control.disabled));
  const retry = s.submit(); assert.equal(s.requests.length, 2);
  assert.equal(s.requests[1].draft.title, '发布渠道'); assert.equal(s.requests[1].draft.type, 'text');
  s.requests[1].resolve('custom:channel'); await retry; await s.result;
});

test('reopening the same popover module starts with a clean draft, no pending lock and no old error', async () => {
  const first = popoverSetup({ initial: null }); first.title.value = '旧草稿';
  const pending = first.submit(); first.requests[0].reject(new Error('旧错误')); await pending;
  assert.equal(first.status.hidden, false); first.outside(); assert.equal(await first.result, null);
  const reopened = popoverSetup({ initial: null, reuseContext: first.ctx });
  assert.equal(reopened.title.value, ''); assert.equal(reopened.status.hidden, true);
  assert.ok(reopened.controls.every(control => !control.disabled));
  reopened.title.value = '新字段'; const saved = reopened.submit();
  assert.equal(reopened.requests.length, 1); assert.equal(first.requests.length, 1);
  reopened.requests[0].resolve('custom:new'); await saved;
  assert.equal((await reopened.result).key, 'custom:new');
});

test('blank names, empty options and duplicate options cannot send a save', async () => {
  const emptyTitle = popoverSetup(); emptyTitle.title.value = '   '; await emptyTitle.submit();
  assert.equal(emptyTitle.requests.length, 0); assert.equal(emptyTitle.document.activeElement, emptyTitle.title);
  assert.notEqual(emptyTitle.overlay.removed, true); emptyTitle.outside(); await emptyTitle.result;
  assert.match(popoverSource, /name="title"[^>]*required/);
  for (const option of ['', '官网']) {
    const s = popoverSetup(); s.option(0, option); await s.submit();
    assert.equal(s.requests.length, 0); assert.equal(s.status.hidden, false); assert.match(s.status.textContent, /不能为空或重复/);
    assert.notEqual(s.overlay.removed, true); s.outside(); await s.result;
  }
});

test('option reordering keeps its metadata paired with the value submitted to the server', async () => {
  const s = popoverSetup(); assert.equal(s.model().onMove(0, 1), true);
  const pending = s.submit();
  assert.deepEqual([...s.requests[0].draft.options], ['官网', '商店']);
  assert.deepEqual([...s.requests[0].draft.metadata].map(option => option.color), ['green', 'red']);
  s.requests[0].resolve('custom:channel'); await pending; await s.result;
});

function editSetup() {
  const requests = [], effects = [];
  let popover, allowed = true;
  const state = { activeProjectId: 3, projectContextRevision: 0, user: { id: 7 }, tasks: [], bugs: [] };
  const original = { id: 'channel', ...initialDraft(), taskCenterAttached: true, bugCenterAttached: false };
  const ctx = vm.createContext({
    state, taskCreatedFields: [original], taskCustomFieldRegistryRequestSequence: 0, taskCustomFieldTarget: 'task', taskCustomFieldOptionTypes: new Set(['single-select']),
    canManageFields: () => allowed, projectFieldNameConflict: () => false,
    createProjectRequestContext: () => { const projectID = state.activeProjectId, revision = state.projectContextRevision, actor = state.user.id; return { projectID, revision, isCurrent: () => state.activeProjectId === projectID && state.projectContextRevision === revision && state.user.id === actor }; },
    openFieldCreatePopover: options => { popover = options; return options; },
    api: (path, init) => new Promise((resolve, reject) => requests.push({ path, init, resolve, reject })),
    normalizeProjectTaskCustomField: value => value, linkedBugVersionFields: () => [], activeFieldOptions: () => [], customFieldOptionColor: () => 'gray',
    fieldColorPicker: {}, fieldColors: {}, fieldColor: value => value, taskFieldDeleteIconMarkup: () => '',
    saveCustomFieldAppearance: (...args) => effects.push(['appearance', ...args]),
    ...Object.fromEntries(['registerAttachedTaskCustomFields', 'registerAttachedBugCustomFields', 'saveTaskCustomFields', 'applySystemFieldLabels', 'syncConfiguredFieldFormOptions', 'renderTaskFieldConfiguration', 'syncBugColumnMenuFromHeaders', 'renderTasks', 'renderBugs'].map(name => [name, () => effects.push(name)])),
  });
  for (const name of ['fieldLayoutSystemKey', 'taskCustomFieldMutationIsCurrent', 'updateProjectTaskCustomFieldDefinition', 'editFieldFromLayout']) vm.runInContext(functionSource(name), ctx);
  return { ctx, state, requests, effects, original, open: async () => { await ctx.editFieldFromLayout('bug', 'custom:channel', {}, {}); return popover; }, permission: value => { allowed = value; } };
}

test('editing uses the canonical PATCH response and preserves each view attachment', async () => {
  const s = editSetup(), popover = await s.open();
  assert.equal(popover.initial.title, '发布渠道'); assert.equal(popover.lockedType, false);
  const pending = popover.save({ ...initialDraft(), title: '渠道' });
  assert.equal(s.requests[0].path, '/api/v1/projects/3/task-custom-fields/channel');
  assert.equal(s.requests[0].init.method, 'PATCH');
  assert.equal(s.ctx.taskCreatedFields[0], s.original);
  s.requests[0].resolve({ task_custom_field: { id: 'channel', ...initialDraft(), title: '规范渠道' } });
  assert.equal(await pending, 'custom:channel');
  assert.equal(s.ctx.taskCreatedFields[0].title, '规范渠道');
  assert.equal(s.ctx.taskCreatedFields[0].taskCenterAttached, true); assert.equal(s.ctx.taskCreatedFields[0].bugCenterAttached, false);
  assert.ok(s.effects.includes('renderTasks')); assert.ok(s.effects.includes('renderBugs'));
});

test('failed and stale edits never overwrite the registry or persist appearance into another context', async () => {
  for (const change of ['failure', 'project', 'account', 'revision']) {
    const s = editSetup(), popover = await s.open(), pending = popover.save(initialDraft());
    if (change === 'failure') s.requests[0].reject(new Error('权限不足'));
    else {
      if (change === 'project') s.state.activeProjectId = 4;
      if (change === 'account') s.state.user.id = 8;
      if (change === 'revision') s.state.projectContextRevision += 2;
      s.requests[0].resolve({ task_custom_field: { id: 'channel', ...initialDraft(), title: '过期标题' } });
    }
    await assert.rejects(pending, /权限不足|项目或权限已变更/);
    assert.equal(s.ctx.taskCreatedFields[0], s.original); assert.deepEqual(s.effects, []);
  }
});

test('lost permission prevents editing before a PATCH is sent', async () => {
  const s = editSetup(), popover = await s.open(); s.permission(false);
  await assert.rejects(popover.save(initialDraft()), /项目或权限已变更/);
  assert.equal(s.requests.length, 0); assert.deepEqual(s.effects, []);
});
