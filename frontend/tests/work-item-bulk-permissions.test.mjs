import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const source = app.slice(app.indexOf('function bulkActionAllowed('), app.indexOf('function bulkMemberOptions('));

function fixture() {
  const grants = new Set(['field:update', 'task:update', 'policy:bug-delete', 'task:assign', 'bug:assign']);
  const items = [
    { id: 11, project_id: 1, assignee_id: 7 }, { id: 12, project_id: 1, assignee_id: 7 },
    { id: 13, project_id: 1, assignee_id: 9 }, { id: 14, project_id: 2, assignee_id: 7 },
  ];
  const state = {
    activeProjectId: 1, token: 'session', user: { id: 7, company_role: 'member' },
    members: [{ project_id: 1, user_id: 7, role: 'member' }, { project_id: 2, user_id: 7, role: 'owner' }],
    projects: [{ id: 1, owner_id: 9 }], tasks: items, bugs: items,
  };
  const requests = [], prompts = [], refreshes = [];
  const ctx = vm.createContext({
    state, AbortController, deletedTaskIDs: new Set(), boardViewScope: () => String(state.activeProjectId),
    requestProjectPermissions: async () => ({effective_permissions: Object.fromEntries([...grants].map(code => [code, true]))}),
    createProjectRequestContext: () => ({ projectID: 1, isCurrent: () => state.activeProjectId === 1 }),
    canProjectAction: code => grants.has(code), canEditFieldValues: () => grants.has('field:update'),
    bulkPermissionsFallback: () => false, showAppToast() {},
    taskBulkController: { syncPermissions() {} }, bugBulkController: { syncPermissions() {} },
    refreshProjectWork: async context => refreshes.push(context.projectID),
    openMacConfirm: async prompt => { prompts.push(prompt); return true; },
    api: async (path, options) => requests.push({ path, ...options }),
  });
  vm.runInContext(source, ctx);
  return { ctx, state, grants, prompts, requests, refreshes };
}

for (const kind of ['task', 'bug']) {
  const deleteGrant = kind === 'task' ? 'task:update' : 'policy:bug-delete';
  test(`${kind} deletion requires project-scoped permission and assignment or management of every selected item`, async () => {
    const { ctx, state, grants, prompts, requests } = fixture();
    grants.delete('field:update');
    assert.equal(ctx.canDeleteWorkItem(kind, 11), true);
    assert.equal(ctx.canDeleteWorkItem(kind, 13), false);
    assert.equal(ctx.canDeleteWorkItem(kind, 14), false);
    assert.equal(await ctx.runWorkItemBulkDelete(kind, [11, 12]), false);
    grants.add('field:update');
    assert.equal(await ctx.runWorkItemBulkDelete(kind, [11, 13]), false);
    assert.equal(prompts.length, 0);
    state.members[0].role = 'owner';
    assert.equal(ctx.canDeleteWorkItem(kind, 13), true);
    grants.delete(deleteGrant);
    assert.equal(ctx.canDeleteWorkItem(kind, 13), false);
    grants.add(deleteGrant);
    assert.equal(await ctx.runWorkItemBulkDelete(kind, [11, 13]), true);
    assert.deepEqual(requests.map(row => row.method), ['DELETE', 'DELETE']);
  });

  test(`${kind} delete confirmation expires even when a revoked permission comes back before submit`, async () => {
    const { ctx, grants, requests } = fixture();
    let signal;
    ctx.openMacConfirm = async prompt => {
      signal = prompt.signal;
      grants.delete(deleteGrant);
      ctx.syncBulkPermissions();
      grants.add(deleteGrant);
      ctx.syncBulkPermissions();
      return true;
    };
    assert.equal(await ctx.runWorkItemBulkDelete(kind, [11]), false);
    assert.equal(signal.aborted, true);
    assert.deepEqual(requests, []);
    ctx.openMacConfirm = async () => true;
    assert.equal(await ctx.runWorkItemBulkDelete(kind, [11]), true);
    assert.equal(requests.length, 1);
  });

  test(`${kind} assigned user loses batch deletion on edit revocation, even with independent row-delete rights`, async () => {
    const { ctx, grants, requests } = fixture();
    ctx.openMacConfirm = async ({signal}) => {
      grants.delete('field:update');
      ctx.syncBulkPermissions();
      assert.equal(ctx.canDeleteWorkItem(kind, 11), true);
      assert.equal(signal.aborted, true);
      grants.add('field:update');
      ctx.syncBulkPermissions();
      return true;
    };
    assert.equal(await ctx.runWorkItemBulkDelete(kind, [11, 12]), false);
    assert.deepEqual(requests, []);
  });

  test(`${kind} a server-side revocation before the next poll blocks confirmed batch deletion`, async () => {
    const { ctx, requests } = fixture();
    ctx.requestProjectPermissions = async () => ({effective_permissions: {[deleteGrant]: true, 'field:update': false}});
    let applied;
    ctx.applyEffectivePermissions = grants => { applied = grants; };
    assert.equal(await ctx.runWorkItemBulkDelete(kind, [11, 12]), false);
    assert.equal(applied['field:update'], false);
    assert.deepEqual(requests, []);
    ctx.requestProjectPermissions = async () => { throw new Error('offline'); };
    assert.equal(await ctx.runWorkItemBulkDelete(kind, [11, 12]), false);
    assert.deepEqual(requests, []);
  });

  test(`${kind} context menu keeps share, filters deletion and guards an open confirmation`, async () => {
    const { ctx, grants, requests } = fixture();
    const share = {getAttribute: () => 'share'};
    const remove = {getAttribute: () => 'delete'};
    ctx.$$ = () => [share, remove];
    const name = kind === 'task' ? 'Task' : 'Bug';
    ctx[kind + 'Context' + name + 'ID'] = 11;
    ctx['close' + name + 'ContextMenu'] = () => {};
    const action = 'handle' + name + 'ContextMenuAction';
    for (const fn of ['function workItemContextActions(', 'async function ' + action + '(']) {
      const start = app.indexOf(fn);
      assert.notEqual(start, -1);
      vm.runInContext(app.slice(start, app.indexOf('\n}', start) + 2), ctx);
    }
    assert.deepEqual(ctx.workItemContextActions(kind, 13, {}), [share]);
    assert.equal(remove.disabled, true);
    assert.deepEqual(ctx.workItemContextActions(kind, 11, {}), [share, remove]);
    ctx.openMacConfirm = async ({signal}) => {
      grants.delete(deleteGrant);
      ctx.syncBulkPermissions();
      assert.equal(signal.aborted, true);
      grants.add(deleteGrant);
      return true;
    };
    await ctx[action]('delete');
    assert.deepEqual(requests, []);

    // The server may revoke access before the next permission poll reaches the UI.
    let checks = 0;
    ctx.openMacConfirm = async () => true;
    ctx.requestProjectPermissions = async (context, options) => {
      assert.equal(context.projectID, 1);
      assert.equal(options.fresh, true);
      checks++;
      return {effective_permissions: {[deleteGrant]: false, 'field:update': true}};
    };
    ctx.applyEffectivePermissions = updated => {
      if (!updated[deleteGrant]) grants.delete(deleteGrant);
      ctx.syncBulkPermissions();
    };
    await ctx[action]('delete');
    assert.equal(checks, 1);
    assert.equal(ctx.canDeleteWorkItem(kind, 11), false);
    assert.deepEqual(requests, []);
  });

  test(`${kind} updates need the correct grants, and authorization is checked between requests`, async () => {
    const { ctx, grants, requests, refreshes } = fixture();
    grants.delete(`${kind}:assign`);
    assert.equal(await ctx.runWorkItemBulkUpdate(kind, 'assignee', '9', [11]), false);
    assert.equal(await ctx.runWorkItemBulkUpdate(kind, 'priority', 'high', [14]), false);
    assert.equal(requests.length, 0);
    grants.add(`${kind}:assign`);
    const request = ctx.api;
    ctx.api = async (...args) => {
      await request(...args);
      grants.delete('field:update');
      ctx.syncBulkPermissions();
      grants.add('field:update');
      ctx.syncBulkPermissions();
    };
    await ctx.runWorkItemBulkUpdate(kind, 'assignee', '9', [11, 12]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.assignee_id, 9);
    assert.equal(requests[0].path, `/api/v1/${kind}s/11/assignee`);
    assert.deepEqual(refreshes, [1]);
    ctx.api = request;
    assert.equal(await ctx.runWorkItemBulkUpdate(kind, 'status', 'fixed', [12]), true);
    assert.equal(requests[1].path, `/api/v1/${kind}s/12/status`);
  });

  test(`${kind} inline and bulk assignment reject stale grants and failed verification`, async () => {
    const { ctx, requests } = fixture();
    const assign = kind + ':assign';
    const applied = [];
    ctx.applyEffectivePermissions = grants => applied.push(grants);
    let checks = 0;
    ctx.requestProjectPermissions = async (context, options) => {
      assert.equal(context.projectID, 1);
      assert.equal(options.fresh, true);
      checks++;
      return {effective_permissions: {[assign]: false, 'field:update': true}};
    };
    const submit = () => ctx.withBulkAccess(kind, 'assignee', () => ctx.api('/unexpected', {}));
    assert.equal(await submit(), false);
    assert.equal(await ctx.runWorkItemBulkUpdate(kind, 'assignee', '9', [11, 12]), false);
    assert.equal(checks, 2);
    assert.equal(applied.length, 2);
    ctx.requestProjectPermissions = async () => ({effective_permissions: {[assign]: true, 'field:update': false}});
    assert.equal(await submit(), false);
    ctx.requestProjectPermissions = async () => { throw new Error('offline'); };
    assert.equal(await submit(), false);
    assert.deepEqual(requests, []);
  });

  test(`${kind} assignment cannot resume after revocation during a permission check`, async () => {
    const { ctx, grants, requests } = fixture();
    const pending = Promise.withResolvers();
    ctx.requestProjectPermissions = () => pending.promise;
    const single = ctx.withBulkAccess(kind, 'assignee', () => ctx.api('/unexpected', {}));
    const bulk = ctx.runWorkItemBulkUpdate(kind, 'assignee', '9', [11, 12]);
    const otherKind = kind === 'task' ? 'bug' : 'task';
    const other = ctx.withBulkAccess(otherKind, 'assignee', () => true);
    grants.delete(kind + ':assign');
    ctx.syncBulkPermissions();
    grants.add(kind + ':assign');
    ctx.syncBulkPermissions();
    pending.resolve({effective_permissions: {'field:update': true, 'task:assign': true, 'bug:assign': true}});
    assert.deepEqual(await Promise.all([single, bulk, other]), [false, false, true]);
    assert.deepEqual(requests, []);
  });

  test(`${kind} bulk priority uses the same write route as the inline editor`, async () => {
    const { ctx, requests } = fixture();
    assert.equal(await ctx.runWorkItemBulkUpdate(kind, 'priority', 'P0', [11, 12]), true);
    const suffix = kind === 'task' ? '/fields' : '';
    assert.deepEqual(requests.map(r => [r.method, r.path, r.body.priority]),
      [11, 12].map(id => ['PATCH', `/api/v1/${kind}s/${id}${suffix}`, 'P0']));
  });

  test(`${kind} stops after a server denial but continues after an individual workflow rejection`, async () => {
    for (const status of [403, 400]) {
      const { ctx, requests } = fixture();
      const request = ctx.api;
      ctx.api = async (...args) => {
        await request(...args);
        if (requests.length === 1) throw Object.assign(new Error('denied'), { status });
      };
      await ctx.runWorkItemBulkUpdate(kind, 'status', 'fixed', [11, 12]);
      assert.equal(requests.length, status === 403 ? 1 : 2);
    }
  });
}
