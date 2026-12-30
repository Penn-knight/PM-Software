import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function functions(...names) {
  return names.map(name => {
    const match = source.match(new RegExp('^(?:async )?function ' + name + '\\([\\s\\S]*?^\\}', 'm'));
    assert.ok(match, name);
    return match[0];
  }).join('\n');
}

for (const exit of ['logout', 'expired']) {
  test(exit + ' clears hidden project views before the next login, even with no replacement project', () => {
    const data = ['users', 'projects', 'members', 'projectMemberUsers', 'modules', 'versions',
      'projectApprovals', 'projectGroups', 'tasks', 'taskBoard', 'taskGroups', 'taskLists',
      'bugs', 'bugBoard', 'bugGroups', 'bugLists', 'testCases', 'aiJobs', 'notifications'];
    const state = {
      token: 'A', user: {id: 1}, activeProjectId: 7, projectContextRevision: 2,
      membersProjectID: 7, projectMemberUsersActorID: 1, projectScope: 'participating',
      projectSearch: 'private', documentAttachments: {}, projectGroupDetail: {},
      effectivePermissions: {}, permissionEditor: {}, taskDetail: {}, bugDetail: {},
      taskListInitializedIDs: new Set([1]), taskListCollapsedIDs: new Set([2]), revealedTaskGroupIDs: new Set([3]),
    };
    for (const field of data) state[field] = [{id: 7}];
    const noop = () => {};
    const renders = new Map();
    const context = vm.createContext({
      state, elements: {projectSearch: {value: 'private'}},
      projectInstrumentMount: {identity:'old'},
      disposeProjectInstrument: () => renders.set('disposed', true),
      loadProjectInstrument: () => renders.set('pending', state.projectDirectoryPending),
      on: (_, __, handler) => { context.logout = handler; },
      taskDesktopReminders: {stop: noop}, dateReminderToasts: {stop: noop},
      attachmentThumbnailCache: {clearAccount: noop}, localStorage: {removeItem: noop},
      taskCenterRevealedParentIDs: new Set(), taskCenterParentToggleOperations: new Map(),
      globalColumnWidthsByTable: new Map(), taskDetailNavigationIntent: 0,
      taskTitleInlineEdit: {value: 'private'}, taskTableInlineEdit: {taskID: 7},
      bugTableInlineEdit: {bugID: 8}, bugTableInlineIntent: {version: 1},
      bugListWorkspace: {reset: noop, render: () => renders.set('bugLists', state.bugLists)},
      commitBugListWrite: rows => { state.bugs = rows; },
      document: {querySelector: () => null},
    });
    for (const name of [
      'stopNotificationBellPolling', 'syncSessionActivity', 'setView', 'writeLog',
      'dismissDocumentListDialogs', 'syncDocumentLibraryView', 'loadTaskCustomFields',
      'registerAttachedTaskCustomFields', 'registerAttachedBugCustomFields', 'loadTaskFieldConfiguration',
      'loadBugFieldConfiguration', 'clearWorkbenchCache', 'clearRenderedImageSources', 'syncTracePanels',
      'resetWorkItemToolbarContext', 'closeTaskDetailDrawer', 'closeBugDetailDrawer', 'resetTaskDetailNavigation',
      'hideTaskListCreateInput', 'clearTaskActivityImagePreviews', 'setTaskListGroupVisible',
      'syncAIGenerationProjectContext',
    ]) context[name] = noop;
    const cleanup = functions('clearAccountWorkspace', 'resetSessionProjects', 'clearProjectScopedData', 'resetCaseSession',
      'createProjectRequestContext', 'discardExpiredSession');
    for (const [, name] of cleanup.matchAll(/\b(render\w+)\(/g)) {
      context[name] = rows => renders.set(name, rows);
    }
    vm.runInContext(cleanup + '\n' + source.match(/^on\(elements\.logoutButton,[\s\S]*?^\}\);/m)[0], context);
    const pending = context.createProjectRequestContext();
    if (exit === 'logout') context.logout();
    else context.discardExpiredSession();
    assert.equal(state.user, null);
    assert.equal(state.token, '');
    assert.equal(state.activeProjectId, 0);
    assert.equal(context.taskTitleInlineEdit, null);
    assert.equal(context.taskTableInlineEdit, null);
    assert.equal(context.bugTableInlineEdit, null);
    assert.ok(context.bugTableInlineIntent.version > 1);
    assert.equal(context.projectInstrumentMount, undefined);
    assert.equal(renders.get('disposed'), true);
    assert.equal(renders.get('pending'), true);
    assert.equal(state.membersProjectID, 0);
    assert.equal(state.projectMemberUsersActorID, 0);
    assert.equal(state.projectScope, 'all');
    assert.equal(context.elements.projectSearch.value, '');
    for (const field of data) assert.equal(state[field].length, 0, field);
    for (const field of ['documentAttachments', 'projectGroupDetail', 'effectivePermissions',
      'permissionEditor', 'taskDetail', 'bugDetail']) assert.equal(state[field], null, field);
    for (const view of ['renderTaskLists', 'renderTaskListPickerOptions', 'bugLists', 'renderTasks',
      'renderBugs', 'renderBugBoard', 'renderUsers', 'renderMembers', 'renderProjects', 'renderVersions']) {
      assert.equal(renders.get(view)?.length, 0, view);
    }
    // Returning to the very same project must not revive a previous session's request.
    Object.assign(state, {token: 'B', user: {id: 2}, activeProjectId: 7});
    assert.equal(pending.isCurrent(), false);
  });
}

function liveWorkspace() {
  const state = {user:{id:7}, token:'session', activeProjectId:3, projectContextRevision:4, projectDirectoryRevision:2};
  const events = [];
  const context = vm.createContext({
    state, URL, location:{origin:'http://app.test'}, currentBearer:()=>state.token,
    writeLog:()=>{}, requestCoordinator:{invalidate:()=>events.push('invalidate')},
    workspaceBootstrapCacheKey:()=>'workspace:7:3', taskCenterBootstrapCacheKey:()=>'tasks:7:3',
    localStorage:{removeItem:key=>events.push(key)}, closeRevokedProjectEditors:()=>events.push('close'),
    clearAccountWorkspace() {
      state.activeProjectId = 0;
      state.projectContextRevision++;
      events.push('clear');
    },
    async refreshAll({restoreLinks}) {
      assert.equal(restoreLinks, false);
      events.push('reload directory');
    },
  });
  vm.runInContext(functions('accountRequestGuard','handleProjectAccessLoss','performAPIRequestOnce'), context);
  return {state,context,events};
}

test('a notification denial and a simultaneous poll revoke only one workspace without signing out', async () => {
  const {state,context,events} = liveWorkspace();
  const pending = Promise.withResolvers();
  context.fetch = () => pending.promise;
  const notification = context.performAPIRequestOnce('/api/v1/notifications?project_id=3');
  const read = context.performAPIRequestOnce('/api/v1/projects/3/tasks');
  pending.resolve({ok:false, status:403, text:async()=>'{"error":"project membership required"}'});
  for (const result of await Promise.allSettled([notification,read])) assert.equal(result.reason.status,403);
  context.handleProjectAccessLoss(3,4);
  assert.equal(state.activeProjectId,0);
  assert.equal(state.token,'session');
  assert.equal(state.user.id,7);
  assert.equal(state.projectDirectoryRevision,3);
  assert.deepEqual(events,['invalidate','close','clear','workspace:7:3','tasks:7:3','reload directory']);
});

test('denied actions, foreign project reads and late replies never switch the current workspace', async () => {
  const {state,context,events} = liveWorkspace();
  const denied = message => Response.json({error:message},{status:403});
  context.fetch = async () => denied('project owner or admin role required');
  await assert.rejects(context.performAPIRequestOnce('/api/v1/projects/3/members/9',{method:'DELETE'}), /admin role/);
  context.fetch = async () => denied('project membership required');
  await assert.rejects(context.performAPIRequestOnce('/api/v1/projects/5/tasks'), /membership/);
  const late = context.performAPIRequestOnce('/api/v1/projects/3/tasks');
  state.projectContextRevision++;
  await assert.rejects(late, /membership/);
  context.currentBearer = () => '';
  context.handleProjectAccessLoss(3,5);
  assert.equal(state.activeProjectId,3);
  assert.deepEqual(events,[]);
});

test('late approvals, groups and details cannot overwrite the new account on success or failure', async () => {
  const state = {};
  let request;
  const context = vm.createContext({
    state, api: () => request.promise,
    renderProjectApprovals: assert.fail, renderProjectGroups: assert.fail, renderProjectGroupDetail: assert.fail,
  });
  vm.runInContext(functions('loadProjectApprovals', 'loadProjectGroups', 'openProjectGroup', 'accountRequestGuard'), context);
  for (const reject of [false, true]) {
    Object.assign(state, {token: 'A', user: {id: 1}});
    request = Promise.withResolvers();
    const reads = [context.loadProjectApprovals(), context.loadProjectGroups(), context.openProjectGroup(1)];
    const other = {projectApprovals: ['B'], projectGroups: ['B'], projectGroupDetail: {id: 2}};
    Object.assign(state, other, {token: 'B', user: {id: 2}});
    if (reject) request.reject(new Error('old session'));
    else request.resolve({approvals: ['A'], project_groups: ['A'], id: 1});
    await Promise.all(reads);
    for (const [key, value] of Object.entries(other)) assert.equal(state[key], value);
  }
});
