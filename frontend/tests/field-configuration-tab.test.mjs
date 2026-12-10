import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function functionSource(name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
function setup(target = 'bug', scope = 'list') {
  const effects = [], requests = [], storage = new Map();
  let picker, allowed = true, respond = async () => ({});
  const state = { activeProjectId: 3, projectContextRevision: 0, user: { id: 7 }, tasks: [], bugs: [] };
  const trigger = { isConnected: true, focus: () => effects.push('trigger-focus') };
  const fallback = { focus: () => effects.push('fallback-focus') };
  const ctx = vm.createContext({
    state, canManageFields: () => allowed, canReorderFields: () => true,
    createProjectRequestContext: () => {
      const projectID = state.activeProjectId, revision = state.projectContextRevision, actor = state.user.id;
      return { projectID, revision, isCurrent: () => state.activeProjectId === projectID && state.projectContextRevision === revision && state.user.id === actor };
    },
    document: { querySelector: () => fallback }, localStorage: { setItem: (key, value) => storage.set(key, value) },
    openFieldLayoutPicker: options => { picker = options; },
    taskCreatedFields: [{ id: 'channel', title: '发布渠道', type: 'single-select', options: ['商店'], taskCenterAttached: false, bugCenterAttached: false }],
    taskFieldDefinitions: { title: { label: '任务名' }, creator: { label: '创建人' }, status: { label: '状态' } },
    bugColumnDefinitions: { name: { label: '缺陷名' }, creator: { label: '创建人' }, status: { label: '状态' }, obsolete: { label: '已删除字段' } },
    taskFieldOrder: ['title', 'creator'], taskFieldVisibility: new Set(['title']),
    bugColumnOrder: ['name', 'creator'], bugColumnVisibility: new Set(['name']), bugDeletedColumns: new Set(['obsolete']),
    taskCustomFieldTypeLabels: { text: '单行文本', 'single-select': '单选', person: '人员' },
    isTaskCustomFieldSystemLabelConflict: () => false, configuredSystemField: () => null,
    activeFieldOptions: () => [], customFieldOptionColor: () => 'gray',
    detailFieldEntries: () => [{ key: 'created_by', label: '创建人' }, { key: 'custom:channel', label: '发布渠道', custom: true }],
    selectedDetailFields: () => ['created_by'], elements: { bugTable: {} },
    api: (path, init) => { requests.push({ path, init }); return respond(); },
    createFieldFromLayout: (...args) => { effects.push(['create', ...args]); },
    editFieldFromLayout: (...args) => { effects.push(['edit', ...args]); },
    deleteCreatedCustomFieldById: async (...args) => { effects.push(['delete', ...args]); },
    ...Object.fromEntries(['closeTaskFieldConfig', 'closeBugColumnMenu', 'registerAttachedTaskCustomFields', 'registerAttachedBugCustomFields', 'saveTaskCustomFields', 'saveTaskFieldConfiguration', 'saveBugFieldConfiguration', 'renderTaskFieldConfiguration', 'applyBugColumnVisibility', 'syncBugColumnMenuFromHeaders', 'renderTasks', 'renderBugs', 'initializeGlobalColumnResizers', 'renderTaskDetailDrawer', 'renderBugDetailDrawer'].map(name => [name, () => effects.push(name)])),
  });
  for (const name of ['detailFieldStorageKey', 'fieldLayoutSystemKey', 'taskSystemFieldTypeGuess', 'openWorkItemFieldLayout']) vm.runInContext(functionSource(name), ctx);
  const open = () => { ctx.openWorkItemFieldLayout(target, scope, trigger); return picker; };
  return { ctx, state, effects, requests, storage, trigger, open, permission: value => { allowed = value; }, response: callback => { respond = callback; } };
}

test('task and defect toolbar entries use the current field picker without legacy modal markup', () => {
  assert.ok(html.includes('id="taskFieldConfigButton"'));
  assert.ok(html.includes('id="bugColumnMenuButton"'));
  assert.doesNotMatch(html, /id="taskCustomField(?:Modal|Configured|AttachButton)/);
});

for (const target of ['bug', 'task']) for (const kind of ['custom', 'system']) test(`${target}: current picker saves ${kind} field visibility without altering the other view`, async () => {
  const s = setup(target), picker = s.open(), key = kind === 'custom' ? 'custom:channel' : 'creator';
  assert.ok(picker.fields().some(field => field.key === key));
  assert.equal(picker.selected.includes(key), false);
  const required = target === 'bug' ? ['name'] : ['task-id', 'title'];
  await picker.save([...required, key]);
  const visible = target === 'bug' ? s.ctx.bugColumnVisibility : s.ctx.taskFieldVisibility;
  const other = target === 'bug' ? s.ctx.taskFieldVisibility : s.ctx.bugColumnVisibility;
  assert.ok(visible.has(key)); assert.equal(other.has(key), false);
  if (kind === 'custom') {
    assert.equal(s.ctx.taskCreatedFields[0][target === 'bug' ? 'bugCenterAttached' : 'taskCenterAttached'], true);
    assert.equal(s.ctx.taskCreatedFields[0][target === 'bug' ? 'taskCenterAttached' : 'bugCenterAttached'], false);
  }
  if (target === 'task') {
    assert.equal(s.requests[0].path, '/api/v1/projects/3/task-view-activity');
    assert.equal(s.requests[0].init.body.scope, 'list');
  }
});

test('management preserves system-field restrictions and excludes deleted defect columns', async () => {
  const s = setup(), picker = s.open(), fields = picker.management.fields();
  assert.equal(fields.some(field => field.key === 'obsolete'), false);
  assert.equal(fields.find(field => field.key === 'status').editable, false);
  assert.equal(fields.find(field => field.key === 'custom:channel').system, false);
  assert.equal(fields.find(field => field.key === 'custom:channel').editable, true);
  await assert.rejects(picker.management.delete('creator'), /系统字段不能删除/);
  assert.equal(s.effects.some(effect => Array.isArray(effect) && effect[0] === 'delete'), false);
  await picker.management.delete('custom:channel');
  assert.deepEqual(s.effects.find(effect => Array.isArray(effect) && effect[0] === 'delete'), ['delete', 'channel']);
});

test('stale picker create/edit/delete/save callbacks cannot mutate a new project or account', async () => {
  for (const change of [s => { s.state.activeProjectId = 4; }, s => { s.state.user.id = 8; }, s => { s.state.projectContextRevision += 2; }, s => s.permission(false)]) {
    const s = setup(), picker = s.open(); change(s);
    if (s.state.activeProjectId !== 3 || s.state.user.id !== 7 || s.state.projectContextRevision !== 0) assert.throws(() => picker.create({}), /项目已切换/);
    assert.throws(() => picker.management.edit('custom:channel', {}), /项目或权限已变更/);
    await assert.rejects(picker.management.delete('custom:channel'), /项目或权限已变更/);
    await assert.rejects(picker.save(['name', 'custom:channel']), /项目或权限已变更/);
    assert.equal(s.requests.length, 0);
    assert.equal(s.ctx.taskCreatedFields[0].bugCenterAttached, false);
    assert.equal(s.effects.some(effect => Array.isArray(effect)), false);
  }
});

test('a delayed task layout save cannot persist into a project selected while its request was pending', async () => {
  const s = setup('task'), picker = s.open(); let resolve;
  s.response(() => new Promise(yes => { resolve = yes; }));
  const pending = picker.save(['task-id', 'title', 'custom:channel']);
  s.state.activeProjectId = 4;
  s.ctx.taskFieldVisibility = new Set(['creator']);
  resolve({}); await pending;
  assert.deepEqual([...s.ctx.taskFieldVisibility], ['creator']);
  assert.equal(s.ctx.taskCreatedFields[0].taskCenterAttached, false);
  assert.equal(s.effects.some(effect => typeof effect === 'string' && effect.startsWith('save')), false);
});

for (const target of ['bug', 'task']) test(`${target}: detail layout persists under account/project scope without changing list visibility`, async () => {
  const s = setup(target, 'detail'), picker = s.open();
  await picker.save(['created_by', 'custom:channel']);
  assert.equal(s.storage.get(`detail-field-layout:7:3:${target}:v1`), '["created_by","custom:channel"]');
  assert.equal(s.ctx.taskFieldVisibility.has('custom:channel'), false);
  assert.equal(s.ctx.bugColumnVisibility.has('custom:channel'), false);
  assert.equal(s.ctx.taskCreatedFields[0].taskCenterAttached, false);
  assert.equal(s.ctx.taskCreatedFields[0].bugCenterAttached, false);
});

test('closing restores focus to the connected configuration trigger or its current replacement', () => {
  const s = setup(), picker = s.open(); picker.restoreFocus();
  assert.ok(s.effects.includes('trigger-focus'));
  s.trigger.isConnected = false; picker.restoreFocus();
  assert.ok(s.effects.includes('fallback-focus'));
});

test('unauthorized users cannot open field configuration', () => {
  const s = setup(); s.permission(false);
  assert.equal(s.open(), undefined);
  assert.deepEqual(s.effects, []);
});
