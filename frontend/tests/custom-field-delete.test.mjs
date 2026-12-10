import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf('async function deleteCreatedCustomFieldById(');
assert.ok(start >= 0, 'the current field deletion entry must exist');
const code = source.slice(start, source.indexOf('\n}', start) + 2);
function setup() {
  const requests = [], effects = [];
  let allowed = true, confirmed = true;
  const state = { activeProjectId: 3, projectContextRevision: 0, user: { id: 7 }, tasks: [], bugs: [] };
  const ctx = vm.createContext({
    state, taskCreatedFields: [{ id: 'channel', title: '发布渠道' }],
    canManageFields: () => allowed, confirm: () => confirmed,
    taskCustomFieldKey: field => `custom:${field.id}`, taskCustomFieldDeletePending: new Set(), taskCustomFieldRegistryRequestSequence: 0,
    createProjectRequestContext: () => {
      const projectID = state.activeProjectId, revision = state.projectContextRevision, actor = state.user.id;
      return { projectID, isCurrent: () => state.activeProjectId === projectID && state.projectContextRevision === revision && state.user.id === actor };
    },
    api: (path, init) => new Promise((resolve, reject) => requests.push({ path, init, resolve, reject })),
    taskFieldOrder: ['title', 'custom:channel'], taskFieldVisibility: new Set(['title', 'custom:channel']),
    bugColumnOrder: ['name', 'custom:channel'], bugColumnVisibility: new Set(['name', 'custom:channel']),
    bugColumnDefinitions: { name: {}, 'custom:channel': {} },
    ...Object.fromEntries(['saveTaskCustomFields', 'saveTaskFieldConfiguration', 'saveBugFieldConfiguration', 'registerAttachedTaskCustomFields', 'renderTaskFieldConfiguration', 'registerAttachedBugCustomFields', 'applyBugColumnVisibility', 'renderTasks', 'renderBugs'].map(name => [name, () => effects.push(name)])),
  });
  vm.runInContext(code, ctx);
  return { ctx, state, requests, effects, permission: value => { allowed = value; }, confirmation: value => { confirmed = value; } };
}

test('deletion waits for the server and blocks repeat clicks before removing both views', async () => {
  const s = setup(), pending = s.ctx.deleteCreatedCustomFieldById('channel');
  await s.ctx.deleteCreatedCustomFieldById('channel');
  assert.equal(s.requests.length, 1);
  assert.equal(s.requests[0].init.method, 'DELETE');
  assert.equal(s.requests[0].path, '/api/v1/projects/3/task-custom-fields/channel');
  assert.equal(s.ctx.taskCreatedFields.length, 1);
  assert.deepEqual(s.effects, []);
  s.requests[0].resolve({ deleted: true });
  await pending;
  assert.equal(s.ctx.taskCreatedFields.length, 0);
  assert.deepEqual([...s.ctx.taskFieldOrder], ['title']);
  assert.deepEqual([...s.ctx.bugColumnOrder], ['name']);
  assert.equal(s.ctx.taskFieldVisibility.has('custom:channel'), false);
  assert.equal(s.ctx.bugColumnVisibility.has('custom:channel'), false);
  assert.equal('custom:channel' in s.ctx.bugColumnDefinitions, false);
  assert.equal(s.ctx.taskCustomFieldRegistryRequestSequence, 1);
  assert.equal(s.ctx.taskCustomFieldDeletePending.size, 0);
  for (const name of ['saveTaskCustomFields', 'saveTaskFieldConfiguration', 'saveBugFieldConfiguration', 'renderTasks', 'renderBugs']) assert.ok(s.effects.includes(name), name);
});

test('failed deletion keeps both views intact and rejects with a retryable explanation for the field manager', async () => {
  const s = setup(), pending = s.ctx.deleteCreatedCustomFieldById('channel');
  s.requests[0].reject(new Error('权限不足'));
  await assert.rejects(pending, /删除失败.*权限不足.*字段未删除.*重试/);
  assert.equal(s.ctx.taskCreatedFields.length, 1);
  assert.ok(s.ctx.taskFieldVisibility.has('custom:channel'));
  assert.ok(s.ctx.bugColumnVisibility.has('custom:channel'));
  assert.equal(s.ctx.taskCustomFieldDeletePending.size, 0);
  assert.deepEqual(s.effects, []);
  const retry = s.ctx.deleteCreatedCustomFieldById('channel');
  assert.equal(s.requests.length, 2);
  s.requests[1].resolve({ deleted: true });
  await retry;
  assert.equal(s.ctx.taskCreatedFields.length, 0);
});

test('late deletion cannot remove a same-ID field after project, account, or A-B-A changes', async () => {
  for (const change of [state => { state.activeProjectId = 4; }, state => { state.user.id = 8; }, state => { state.projectContextRevision += 2; }]) {
    const s = setup(), pending = s.ctx.deleteCreatedCustomFieldById('channel');
    change(s.state);
    const currentField = { id: 'channel', title: '新上下文字段' };
    s.ctx.taskCreatedFields = [currentField];
    s.requests[0].resolve({ deleted: true });
    await pending;
    assert.equal(s.ctx.taskCreatedFields[0], currentField);
    assert.equal(s.ctx.taskCustomFieldRegistryRequestSequence, 0);
    assert.equal(s.ctx.taskCustomFieldDeletePending.size, 0);
    assert.deepEqual(s.effects, []);
  }
});

test('cancelled, unavailable or unauthorized fields never send DELETE', async () => {
  for (const change of [s => s.permission(false), s => s.confirmation(false), s => { s.ctx.taskCreatedFields = []; }]) {
    const s = setup(); change(s);
    await s.ctx.deleteCreatedCustomFieldById('channel');
    assert.equal(s.requests.length, 0);
    assert.equal(s.ctx.taskCustomFieldDeletePending.size, 0);
    assert.deepEqual(s.effects, []);
  }
});
