import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const access = app.slice(app.indexOf('function bulkActionAllowed('), app.indexOf('async function runTaskBulkMove('));
const menuActions = app.slice(app.indexOf('function workItemContextActions('), app.indexOf('function closeBugContextMenu('));

const row = (id, assignee_id = 7, project_id = 1) => ({id, assignee_id, project_id});
const grants = {task: 'task:update', bug: 'policy:bug-delete'};

function fixture() {
  const permissions = new Set(['field:update', ...Object.values(grants)]);
  const state = {
    user: {id: 7, company_role: 'member'}, activeProjectId: 1, token: 'session',
    projects: [{id: 1, owner_id: 9}], members: [{user_id: 7, project_id: 1, role: 'member'}],
    tasks: [row(11), row(12)], bugs: [row(11), row(12)],
  };
  const ctx = vm.createContext({
    state, AbortController,
    createProjectRequestContext: () => ({projectID: 1, isCurrent: () => state.activeProjectId === 1}),
    canProjectAction: code => permissions.has(code), canEditFieldValues: () => permissions.has('field:update'),
    bulkPermissionsFallback: () => false, $$: (_, menu) => menu,
    taskBulkController: {syncPermissions() {}}, bugBulkController: {syncPermissions() {}},
  });
  vm.runInContext(access + '\n' + menuActions, ctx);
  function toggle(kind, enabled) {
    if (enabled) permissions.add(grants[kind]);
    else permissions.delete(grants[kind]);
    ctx.syncBulkPermissions();
  }
  // Simulate a confirmation whose positive result arrives after the abort event.
  function pending(kind, action, ids) {
    let signal, submit;
    const done = ctx.withBulkAccess(kind, action, operation => {
      signal = operation.signal;
      return new Promise(resolve => { submit = () => resolve(operation.allowed()); });
    }, ids);
    assert.equal(signal?.aborted, false);
    return {signal, submit, done};
  }
  return {ctx, state, toggle, pending};
}

for (const [kind, other] of [['task', 'bug'], ['bug', 'task']]) {
  test(`${kind} delete revocation cancels only its own open confirmations, including across a rapid regrant`, async () => {
    const {ctx, toggle, pending} = fixture();
    const single = pending(kind, 'delete', [11]);
    const batch = pending(kind, 'bulk-delete', [11, 12]);
    const otherSingle = pending(other, 'delete', [11]);
    const otherBatch = pending(other, 'bulk-delete', [11, 12]);
    const edit = pending(kind, 'priority', [11, 12]);
    toggle(kind, false);
    assert.equal(single.signal.aborted, true);
    assert.equal(batch.signal.aborted, true);
    for (const op of [otherSingle, otherBatch, edit]) assert.equal(op.signal.aborted, false);
    assert.equal(await ctx.withBulkAccess(kind, 'delete', () => true, [11]), false);
    toggle(kind, true);
    for (const op of [single, batch, otherSingle, otherBatch, edit]) op.submit();
    assert.deepEqual(await Promise.all([single.done, batch.done, otherSingle.done, otherBatch.done, edit.done]),
      [false, false, true, true, true]);
    assert.equal(await ctx.withBulkAccess(kind, 'delete', () => true, [11]), true);
    assert.equal(await ctx.withBulkAccess(kind, 'bulk-delete', () => true, [11, 12]), true);
  });

  test(`${kind} context menu keeps share and restores its original delete button independently`, () => {
    const {ctx, toggle} = fixture();
    const share = {getAttribute: () => 'share'};
    const remove = {getAttribute: () => 'delete'};
    const menu = [share, remove];
    const actions = () => ctx.workItemContextActions(kind, 11, menu);
    assert.deepEqual(actions(), menu);
    toggle(kind, false);
    assert.deepEqual(actions(), [share]);
    assert.equal(remove.disabled, true);
    assert.equal(remove.hidden, true);
    assert.equal(ctx.canDeleteWorkItem(other, 11), true);
    toggle(kind, true);
    assert.deepEqual(actions(), menu);
    assert.equal(remove.disabled, false);
    assert.equal(remove.hidden, false);
  });

  test(`${kind} detail-only records respect project scope, live grants, and newer list ownership`, async () => {
    const {ctx, state, toggle, pending} = fixture();
    state[kind + 'Detail'] = {[kind]: row(22)};
    assert.equal(ctx.canDeleteWorkItem(kind, 22), true);
    assert.equal(ctx.canDeleteWorkItem(other, 22), false);
    assert.equal(await ctx.withBulkAccess(kind, 'delete', () => true, [22]), true);
    const detail = pending(kind, 'delete', [22]);
    toggle(kind, false);
    assert.equal(detail.signal.aborted, true);
    assert.equal(ctx.canDeleteWorkItem(kind, 22), false);
    toggle(kind, true);
    detail.submit();
    assert.equal(await detail.done, false);
    assert.equal(ctx.canDeleteWorkItem(kind, 22), true);
    state[kind + 's'].push(row(22, 9));
    assert.equal(ctx.canDeleteWorkItem(kind, 22), false);
    state[kind + 'Detail'][kind] = row(23, 7, 2);
    assert.equal(ctx.canDeleteWorkItem(kind, 23), false);
  });
}

test('a subtask outside the current list cannot inherit its parent’s or a stale drawer’s delete access', () => {
  const {ctx, state, toggle} = fixture();
  state.taskDetail = {task: row(11), subtasks: [row(31), row(32, 9), row(33, 7, 2)]};
  assert.equal(ctx.canDeleteWorkItem('task', 31), true);
  assert.equal(ctx.canDeleteWorkItem('task', 32), false);
  assert.equal(ctx.canDeleteWorkItem('task', 33), false);
  toggle('task', false);
  assert.equal(ctx.canDeleteWorkItem('task', 31), false);
  toggle('task', true);
  assert.equal(ctx.canDeleteWorkItem('task', 31), true);
  state.tasks.push(row(31, 9));
  assert.equal(ctx.canDeleteWorkItem('task', 31), false);
});
