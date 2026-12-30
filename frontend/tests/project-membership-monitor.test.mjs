import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { createProjectMembershipMonitor } from '../project-membership-monitor.js';

const A = {id: 9, name: 'A', members: [{user_id: 7}]};
const B = {id: 8, name: 'B', owner_id: 7};
const directory = (...projects) => ({permission_actor_id: 7, projects});

function fixture(t, projects = []) {
  t.mock.timers.enable({apis: ['setTimeout', 'Date'], now: 10000});
  const state = {
    user: {id: 7}, token: 'one', projects, activeProjectId: projects[0]?.id || 0,
    projectScope: 'participating', projectContextRevision: 1, projectDirectoryRevision: 1,
  };
  const reads = [], changes = [], access = [];
  const monitor = createProjectMembershipMonitor({
    state, hasSession: () => !state.expired, isOpen: () => state.menuOpen,
    read(scope, signal) {
      const deferred = Promise.withResolvers();
      reads.push({...deferred, scope, signal});
      return deferred.promise;
    },
    apply(result, scope) {
      changes.push({result, scope});
      state.projects = result.projects;
      state.activeProjectId ||= state.projects[0].id;
    },
    syncAccess: result => access.push(result),
  });
  monitor.start();
  t.after(() => monitor.stop());
  return {state, monitor, reads, changes, access};
}

test('permission-only changes update the directory while key ordering and role-only reads do not repaint it', async t => {
  const project = {...A, effective_permissions:{'task:create':true, 'bug:create':false}};
  const {monitor, reads, changes, access} = fixture(t, [project]);
  const check = monitor.check();
  reads[0].resolve({...directory({...A, effective_permissions:{'bug:create':false, 'task:create':true}}),
    member:{user_id:7, project_id:A.id, role:'observer'}});
  await check;
  assert.equal(changes.length, 0);
  assert.equal(access[0].member.role, 'observer');
  t.mock.timers.tick(1500);
  const second = monitor.check();
  reads[1].resolve(directory({...A, effective_permissions:{'task:create':false, 'bug:create':false}}));
  await second;
  assert.equal(changes.length, 1);
  assert.equal(access[1].projects[0].effective_permissions['task:create'], false);
});

test('foreground permissions, role reads and pending saves win over an older directory check', async t => {
  const {state, monitor, reads, changes, access} = fixture(t, [A]);
  for (const edit of [{effectivePermissions:{}}, {members:[]}, {permissionEditor:{busy:true}}]) {
    const check = monitor.check();
    Object.assign(state, edit);
    reads.at(-1).resolve(directory({...A, effective_permissions:{'task:create':true}}));
    await check;
    t.mock.timers.tick(1500);
  }
  assert.equal(access.length, 0);
  assert.equal(changes.length, 0);
});

test('periodic checks find the first project and update an open menu without selecting the new first row', async t => {
  const {state, reads, changes} = fixture(t);
  t.mock.timers.tick(5000);
  assert.equal(reads[0].scope, 'participating');
  state.menuOpen = true;
  reads[0].resolve(directory(A));
  await flush();
  assert.equal(state.activeProjectId, A.id);
  t.mock.timers.tick(5000);
  reads[1].resolve(directory(B, A));
  await flush();
  assert.equal(state.activeProjectId, A.id);
  assert.deepEqual(state.projects, [B, A]);
  assert.equal(changes[1].scope, 'participating');
  t.mock.timers.tick(5000);
  reads[2].resolve(directory({...B}, {...A}));
  await flush();
  assert.equal(changes.length, 2, 'unchanged directory should not rerender');
});

test('joining a previously visible project is detected even when IDs are identical', async t => {
  const {monitor, reads, changes} = fixture(t, [A, {...B, owner_id: 1}]);
  const check = monitor.check();
  reads[0].resolve(directory(A, B));
  await check;
  assert.equal(changes.length, 1);
});

test('startup, foreground loads, concurrent wakeups and logout cannot race the account check', async t => {
  const {state, monitor, reads, changes} = fixture(t);
  for (const key of ['projectDirectoryPending', 'projectDirectoryLoading', 'expired']) {
    state[key] = true;
    await monitor.check();
    state[key] = false;
  }
  assert.equal(reads.length, 0);
  const check = monitor.check();
  await monitor.check();
  assert.equal(reads.length, 1);
  monitor.stop();
  assert.ok(reads[0].signal.aborted);
  reads[0].resolve(directory(A));
  await check;
  t.mock.timers.tick(65000);
  assert.equal(reads.length, 1);
  assert.equal(changes.length, 0);
});

test('discard directory responses after a session, scope, project or foreground read change', async t => {
  const {state, monitor, reads, changes} = fixture(t, [A]);
  for (const update of [
    {projectDirectoryRevision: 2}, {projectContextRevision: 2}, {projectScope: 'all'},
    {activeProjectId: B.id}, {token: 'two'}, {expired: true}, {user: {id: 6}},
  ]) {
    const previous = {...state, expired: false};
    const check = monitor.check();
    Object.assign(state, update);
    reads.at(-1).resolve(directory(A, B));
    await check;
    Object.assign(state, previous);
    t.mock.timers.tick(1500);
  }
  assert.equal(reads.length, 7);
  assert.equal(changes.length, 0);
});

test('a failed read, wrong actor or missing active project cannot clear the workspace', async t => {
  const {state, monitor, reads, changes} = fixture(t, [A]);
  for (const result of [null, {projects: [B, A], permission_actor_id: 8}, directory(B), directory()]) {
    const check = monitor.check();
    if (result) reads.at(-1).resolve(result);
    else reads.at(-1).reject(new Error('offline'));
    await check;
    t.mock.timers.tick(1500);
  }
  assert.deepEqual(state.projects, [A]);
  assert.equal(changes.length, 0);
  t.mock.timers.tick(20000);
  reads.at(-1).resolve(directory(A, B));
  await flush();
  assert.equal(changes.length, 1);
});
