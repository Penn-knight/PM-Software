import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function functionSource(name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `${name} must exist`);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, `${name} must have a closing brace`);
  return source.slice(start, end + 2);
}
function setup() {
  const requests = [], effects = [], popovers = [];
  let allowed = true;
  const state = { activeProjectId: 3, projectContextRevision: 0, user: { id: 7 } };
  const ctx = vm.createContext({
    state, taskCustomFieldRegistryRequestSequence: 0, taskCreatedFields: [],
    canManageFields: () => allowed, taskFieldDefinitions: {}, bugColumnDefinitions: {}, taskCustomFieldTarget: 'task',
    createProjectRequestContext: () => {
      const projectID = state.activeProjectId, revision = state.projectContextRevision, actor = state.user.id;
      return { projectID, revision, isCurrent: () => state.activeProjectId === projectID && state.projectContextRevision === revision && state.user.id === actor };
    },
    api: (path, init) => new Promise((resolve, reject) => requests.push({ path, init, resolve, reject })),
    taskCustomFieldDefinitionRequestBody: field => ({ field_id: field.id, title: field.title, field_type: field.type, options: field.options }),
    normalizeProjectTaskCustomField: field => field || null,
    createTaskCustomFieldID: () => `field-${requests.length + 1}`,
    openFieldCreatePopover: options => { popovers.push(options); return options; },
    fieldColorPicker: {}, fieldColors: {}, fieldColor: value => value, taskFieldDeleteIconMarkup: () => '',
    saveCustomFieldAppearance: (...args) => effects.push(['appearance', ...args]),
    saveTaskCustomFields: () => effects.push(['persist']),
  });
  for (const name of ['taskCustomFieldMutationIsCurrent', 'createProjectTaskCustomFieldDefinition', 'projectFieldNameConflict', 'createFieldFromLayout']) {
    vm.runInContext(functionSource(name), ctx);
  }
  return { ctx, state, requests, effects, popovers, permission: value => { allowed = value; } };
}
const draft = { title: '发布渠道', type: 'single-select', options: ['商店', '官网'], metadata: [{ color: 'red' }, { color: 'green' }] };

test('initial project revision zero accepts success; stale and missing contexts are rejected', () => {
  const s = setup();
  s.ctx.taskCustomFieldRegistryRequestSequence = 1;
  const expected = { projectID: 3, revision: 0, requestToken: 1, isCurrent: () => true };
  assert.equal(s.ctx.taskCustomFieldMutationIsCurrent(expected), true);
  for (const change of [{ revision: undefined }, { revision: 1 }, { projectID: 4 }, { requestToken: 2 }, { isCurrent: () => false }]) {
    assert.equal(s.ctx.taskCustomFieldMutationIsCurrent({ ...expected, ...change }), false);
  }
});

test('the current create popover POST registers the canonical field and persists its appearance', async () => {
  const s = setup(), anchor = {};
  const popover = s.ctx.createFieldFromLayout('bug', anchor);
  assert.equal(popover.anchor, anchor);
  assert.equal(popover.count, 0);
  const pending = popover.save(draft);
  assert.equal(s.requests.length, 1);
  assert.equal(s.requests[0].path, '/api/v1/projects/3/task-custom-fields');
  assert.equal(s.requests[0].init.method, 'POST');
  assert.equal(s.requests[0].init.body.field_type, 'single-select');
  assert.deepEqual([...s.requests[0].init.body.options], draft.options);
  assert.equal(s.ctx.taskCreatedFields.length, 0, 'registry changes only after server success');
  const field = { id: 'canonical-id', ...draft };
  s.requests[0].resolve({ task_custom_field: field });
  assert.equal(await pending, 'custom:canonical-id');
  assert.equal(s.ctx.taskCreatedFields[0], field);
  assert.equal(s.effects[0][0], 'appearance');
  assert.equal(s.effects[0][2], 3);
  assert.equal(s.effects[0][3], draft.metadata);
  assert.equal(s.effects[1][0], 'persist');
});

test('failed creation leaves the registry unchanged and the same draft can be retried', async () => {
  const s = setup(), popover = s.ctx.createFieldFromLayout('task', {});
  const first = popover.save(draft);
  s.requests[0].reject(new Error('无权管理项目字段'));
  await assert.rejects(first, /无权管理项目字段/);
  assert.equal(s.ctx.taskCreatedFields.length, 0);
  assert.deepEqual(s.effects, []);
  const retry = popover.save(draft);
  assert.deepEqual([...s.requests[1].init.body.options], draft.options);
  s.requests[1].resolve({ task_custom_field: { id: 'retry', ...draft } });
  assert.equal(await retry, 'custom:retry');
  assert.equal(s.ctx.taskCreatedFields.length, 1);
});

test('a late success cannot register or persist a field after project, account, or A-B-A changes', async () => {
  for (const change of [s => { s.activeProjectId = 4; }, s => { s.user.id = 8; }, s => { s.projectContextRevision += 2; }]) {
    const s = setup(), pending = s.ctx.createFieldFromLayout('bug', {}).save(draft);
    change(s.state);
    const replacement = { id: 'same-id', title: '新项目字段' };
    s.ctx.taskCreatedFields = [replacement];
    s.requests[0].resolve({ task_custom_field: { id: 'same-id', ...draft } });
    await assert.rejects(pending, /项目已变更/);
    assert.equal(s.ctx.taskCreatedFields[0], replacement);
    assert.deepEqual(s.effects, []);
  }
});

test('late registry ownership cannot overwrite a newer registry request', async () => {
  const s = setup(), pending = s.ctx.createFieldFromLayout('bug', {}).save(draft);
  s.ctx.taskCustomFieldRegistryRequestSequence++;
  s.requests[0].resolve({ task_custom_field: { id: 'old', ...draft } });
  await assert.rejects(pending, /项目已变更/);
  assert.equal(s.ctx.taskCreatedFields.length, 0);
  assert.deepEqual(s.effects, []);
});

test('permission, field limit, duplicate name and stale popovers fail before POST', async () => {
  for (const [change, message] of [
    [s => s.permission(false), /权限已变更/],
    [s => { s.ctx.taskCreatedFields = Array.from({ length: 50 }, (_, id) => ({ id })); }, /50个/],
    [s => s.ctx.taskCreatedFields.push({id:'release', title:draft.title}), /已有同名自定义字段/],
    [s => { s.state.activeProjectId = 4; }, /项目或权限已变更/],
  ]) {
    const s = setup(), popover = s.ctx.createFieldFromLayout('task', {});
    change(s);
    await assert.rejects(popover.save(draft), message);
    assert.equal(s.requests.length, 0);
    assert.deepEqual(s.effects, []);
  }
});

test('task list explains the reserved attachment name even with an empty field registry', async () => {
  const s = setup();
  await assert.rejects(s.ctx.createFieldFromLayout('task', {}).save({...draft, title:'附件'}), /“附件”是系统保留名称/);
  assert.equal(s.requests.length, 0);
});
