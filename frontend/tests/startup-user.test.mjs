import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { readStoredUser, readStoredValue } from '../startup-cache.js';
import { sharedWorkItemPath, shareRegistrationPath } from '../share-auth.js';

test('invalid or unavailable user cache falls back to no cached user', () => {
  for (const raw of ['{broken', 'null', '[]', 'true', '42', '"user"', '']) {
    assert.equal(readStoredUser({getItem: () => raw}), null);
  }
  assert.equal(readStoredUser({getItem() { throw new Error('storage denied'); }}), null);
  assert.deepEqual(readStoredUser({getItem: () => '{"id":2,"username":"alice"}'}), {id: 2, username: 'alice'});
});

test('storage reads catch failures of the browser storage getter as well as getItem', () => {
  const denied = {};
  Object.defineProperty(denied, 'localStorage', {get() { throw new Error('storage getter denied'); }});
  assert.equal(readStoredValue(() => denied.localStorage, 'token'), null);
  assert.equal(readStoredUser(() => denied.localStorage), null);
  const entries = new Map([['token', 'session-token'], ['activeProjectId', '3']]);
  const storage = {getItem: key => entries.get(key) ?? null};
  assert.equal(readStoredValue(() => storage, 'token'), 'session-token');
  assert.equal(readStoredValue(storage, 'activeProjectId'), '3');
  assert.equal(readStoredValue(storage, 'missing'), null);
});

const appSource = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function sourceFunction(start, end) {
  const startIndex = appSource.indexOf(start);
  const endIndex = appSource.indexOf(end, startIndex);
  assert.ok(startIndex >= 0 && endIndex > startIndex, `Missing application function: ${start}`);
  return appSource.slice(startIndex, endIndex);
}

function projectSession({preferred, cached, userID = 7} = {}) {
  const storage = new Map([['activeProjectId', '3']]);
  if (preferred) storage.set('activeProjectId:7', preferred);
  if (cached) storage.set('project-directory:7:all:v1', JSON.stringify({savedAt:Date.now(), data:cached}));
  const noop = () => {};
  const events = [];
  const sandbox = vm.createContext({
    userID, readStoredValue, localStorage:{
      getItem:key=>storage.get(key) ?? null,
      setItem:(key,value)=>storage.set(key,String(value)),
    },
    projectSwitcher:null, resetWorkbenchTabs:noop,
    syncProjectCreationPermission:noop, renderProjects:noop, renderProjectScopeNavigation:noop,
    cacheProjectImages:async()=>false, setProjectIDDefaults:noop,
    renderUsers:noop, updateWorkbenchNotifications:noop,
    clearProjectScopedData:()=>events.push(['clear',state.activeProjectId]),
    hydrateWorkspaceBootstrapCache:()=>{
      assert.equal(state.projectDirectoryPending,false);
      assert.ok(state.projects.some(project=>project.id===state.activeProjectId));
      events.push(['hydrate',state.activeProjectId]);
      return true;
    },
    currentDocumentTreePreferences:()=>({key:'document-tree'}),
    loadNotificationSettings:noop, loadAdvancedNotificationSettings:noop,
    refreshNotificationBell:()=>events.push(['bell',state.activeProjectId]),
    refreshActiveWorkbench:()=>events.push(['workbench',state.activeProjectId]),
    document:{body:{classList:{remove:noop}}}, bugListWorkspace:{syncAddButton:noop},
  });
  // Use the real selection setter so a write to the wrong account's key fails the test.
  const state = vm.runInContext(`const state = {
    token:'session', user:{id:userID}, projectScope:'all', projects:[], activeView:'tasks',
    ${sourceFunction('  get activeProjectId() {', '  workflowReadRevision:')}
  };\n` + sourceFunction('function preferredProjectID(', 'const groupValueGetters =')
    + sourceFunction('async function loadProjects(', 'async function loadProjectApprovals()') + '\nstate',sandbox);
  return {state, events, sandbox, storage};
}

test('neither a warm directory after revocation nor a previous account can activate a project on startup', async () => {
  for (const userID of [7, 8]) {
    const {state,events,sandbox} = projectSession({preferred:'3',cached:[{id:3}],userID});
    const directory = Promise.withResolvers();
    const pending = sandbox.loadProjects(directory.promise);
    assert.equal(state.activeProjectId,0);
    assert.equal(state.projects.length,0);
    assert.equal(state.projectDirectoryPending,true);
    assert.deepEqual(events,[]);
    directory.resolve({result:{permission_actor_id:userID,projects:[]}});
    assert.equal(await pending,true);
    assert.equal(state.activeProjectId,0);
    assert.equal(state.projectDirectoryPending,false);
    assert.deepEqual(events,[['workbench',0]]);
  }
});

test('a confirmed directory restores only a visible selection, including when one project was revoked', async () => {
  for (const [preferred,expected] of [['9',9],['3',8],[null,8]]) {
    const {state,events,sandbox} = projectSession({preferred,cached:[{id:3},{id:8},{id:9}]});
    const directory = Promise.withResolvers();
    const pending = sandbox.loadProjects(directory.promise);
    assert.equal(state.activeProjectId,0);
    assert.deepEqual(events,[]);
    directory.resolve({result:{permission_actor_id:7,projects:[{id:8},{id:9}]}});
    assert.equal(await pending,true);
    assert.equal(state.activeProjectId,expected);
    assert.deepEqual(state.projects.map(project=>project.id),[8,9]);
    assert.deepEqual(events,[['hydrate',expected],['bell',expected],['workbench',expected]]);
  }
});

test('a directory refresh clears a revoked workspace before rendering a replacement or an empty state', async () => {
  for (const next of [8,0]) {
    const {state,events,sandbox} = projectSession({preferred:'3'});
    sandbox.api = async () => ({projects:[{id:3},{id:8}]});
    await sandbox.loadProjects();
    events.length = 0;
    const revision = state.projectContextRevision;
    sandbox.api = async () => ({projects:next ? [{id:next}] : []});
    await sandbox.loadProjects();
    assert.equal(state.activeProjectId,next);
    assert.ok(state.projectContextRevision > revision);
    assert.deepEqual(events,next
      ? [['clear',next],['hydrate',next],['bell',next],['workbench',next]]
      : [['clear',0],['workbench',0]]);
  }
});

test('accounts sharing a browser keep separate selections even with access to the same projects', async () => {
  const {state,sandbox,storage} = projectSession({preferred:'3'});
  sandbox.api = async () => ({permission_actor_id:state.user.id,projects:[{id:8},{id:3}]});
  await sandbox.loadProjects();
  assert.equal(state.activeProjectId,3);
  state.user = {id:8};
  state.token = 'other';
  sandbox.resetSessionProjects();
  assert.equal(state.activeProjectId,0);
  assert.equal(state.projects.length,0);
  await sandbox.loadProjects();
  assert.equal(state.activeProjectId,8);
  assert.equal(storage.get('activeProjectId:7'),'3');
  assert.equal(storage.get('activeProjectId:8'),'8');
});

for (const source of ['monitor', 'scope button']) {
  test('first project found by ' + source + ' loads work once, a second only updates the directory', async () => {
    const {state, sandbox} = projectSession();
    const result = {permission_actor_id:7, projects:[{id:9}]};
    const reads = [], loads = [], defaults = [];
    for (const name of ['loadSystemFieldLabels', 'applySystemFieldLabels', 'loadSystemHealth', 'loadUsers',
      'refreshCenterActivity', 'loadPermissions', 'loadProjectApprovals', 'loadProjectGroups',
      'saveWorkspaceBootstrapCache']) sandbox[name] = () => {};
    const started = Promise.withResolvers();
    const work = Promise.withResolvers();
    sandbox.api = async path => { reads.push(path); return result; };
    sandbox.setProjectIDDefaults = id => defaults.push(id);
    sandbox.refreshProjectWork = context => {
      loads.push(context.projectID);
      started.resolve();
      return work.promise;
    };
    vm.runInContext(sourceFunction('function refreshProjectDirectory(', 'async function loadProjects(')
      + sourceFunction('async function refreshAll(', 'let dateSettingRequestSequence'), sandbox);
    state.projectScope = 'participating';
    state.projectDirectoryPending = false;
    const first = source === 'monitor'
      ? sandbox.applyMembershipDirectory(result, 'participating') : sandbox.refreshProjectDirectory();
    await started.promise;
    assert.equal(state.activeProjectId, 9);
    assert.equal(state.projectDirectoryLoading, 0);
    const revision = state.projectContextRevision;
    sandbox.applyMembershipDirectory({...result, projects:[{id:8},{id:9}]}, 'participating');
    assert.deepEqual(state.projects.map(project => project.id), [8,9]);
    assert.equal(state.activeProjectId, 9);
    assert.equal(state.projectContextRevision, revision);
    assert.deepEqual(defaults, [9]);
    assert.deepEqual(loads, [9]);
    assert.deepEqual(reads, source === 'monitor' ? [] : ['/api/v1/projects?scope=participating']);
    work.resolve();
    await first;
  });
}

test('a late project directory is ignored after a change of account, session or scope', async () => {
  for (const change of [{user:{id:8}},{token:'other'},{projectScope:'participating'}]) {
    const {state,events,sandbox} = projectSession({preferred:'3'});
    const directory = Promise.withResolvers();
    sandbox.api = () => directory.promise;
    const pending = sandbox.loadProjects();
    Object.assign(state,change);
    directory.resolve({projects:[{id:3}]});
    assert.equal(await pending,false);
    assert.equal(state.activeProjectId,0);
    assert.equal(state.projects.length,0);
    assert.equal(state.projectDirectoryPending,true);
    assert.deepEqual(events,[]);
  }
});

test('out-of-order directory responses and errors cannot overwrite a newer revocation', async () => {
  for (const fail of [false,true]) {
    const {state,events,sandbox} = projectSession({preferred:'3'});
    const old = Promise.withResolvers();
    sandbox.api = () => old.promise;
    const pending = sandbox.loadProjects();
    sandbox.api = async () => ({permission_actor_id:7,projects:[]});
    assert.equal(await sandbox.loadProjects(),true);
    if (fail) old.reject(new Error('old directory unavailable'));
    else old.resolve({projects:[{id:3}]});
    assert.equal(await pending,false);
    assert.equal(state.activeProjectId,0);
    assert.equal(state.projects.length,0);
    assert.deepEqual(events,[['workbench',0]]);
  }
});

test('a mismatched permission actor cannot publish projects or hydrate a workspace', async () => {
  const {state,events,sandbox} = projectSession({preferred:'3'});
  sandbox.api = async () => ({permission_actor_id:8,projects:[{id:3}]});
  await assert.rejects(sandbox.loadProjects(),/登录账号已变更/);
  assert.equal(state.activeProjectId,0);
  assert.equal(state.projects.length,0);
  assert.deepEqual(events,[['workbench',0]]);
});

test('only an expired initial request retries the directory after session renewal', async () => {
  const {state,sandbox} = projectSession({preferred:'3'});
  const calls = [];
  sandbox.api = async (path,options) => {
    calls.push([path,options.cache]);
    return {permission_actor_id:7,projects:[{id:3}]};
  };
  const unavailable = Object.assign(new Error('directory unavailable'),{status:503});
  await assert.rejects(sandbox.loadProjects(Promise.resolve({error:unavailable})),/directory unavailable/);
  assert.deepEqual(calls,[]);
  assert.equal(await sandbox.loadProjects(Promise.resolve({error:{status:401}})),true);
  assert.deepEqual(calls,[['/api/v1/projects','no-store']]);
  assert.equal(state.activeProjectId,3);
});

test('a failed directory load does not hide a real permission error or activate a fallback project', async () => {
  const {state,sandbox} = projectSession({preferred:'3'});
  sandbox.api = async () => { throw new Error('project membership required'); };
  await assert.rejects(sandbox.loadProjects(),/project membership required/);
  assert.equal(state.activeProjectId,0);
  assert.equal(state.projectDirectoryPending,false);
});

for (const failure of ['getter', 'getItem', 'setItem']) {
  test(`unauthenticated init and navigation display login when storage ${failure} throws`, async () => {
    const classes = new Set();
    const classList = {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
    };
    const loginPanel = {classList};
    const body = {dataset: {}, classList};
    const logs = [];
    let presented = false;
    const registerLink = {};
    const sandbox = {
      readStoredValue, readStoredUser,
      sharedWorkItemPath, shareRegistrationPath,
      location: {href: 'http://app.test/?task=41'},
      document: {body, getElementById: id => id === 'shareRegisterLink' ? registerLink : null},
      $: selector => selector === '#loginView' ? loginPanel : null,
      $$: selector => selector === '.view' ? [loginPanel] : [],
      elements: {pageTitle: {}, pageDescription: {}},
      pageMeta: {login: ['登录', '登录项目']},
      loginPresentation: {sync: show => { presented = show; }},
      writeLog: message => logs.push(message),
      api: () => assert.fail('No API request should run without a token'),
    };
    for (const name of [
      'syncBugColumnMenuFromHeaders', 'renderUser', 'loadNotificationSettings',
      'bindNotificationSettings', 'loadAdvancedNotificationSettings',
      'bindAdvancedNotificationSettings', 'bindProjectPickers', 'bindAIGenerationContextFields',
      'invalidateTaskDetailRequest', 'closeTaskDetailDrawer', 'invalidateBugAIStepsRequest',
      'resetBugListAttachmentPreviews', 'renderTaskCenterNavigation', 'renderBugCenterNavigation',
      'syncTestcaseReviewNavigation', 'initializeGlobalColumnResizers',
    ]) sandbox[name] = () => {};
    const storage = {
      getItem() { if (failure === 'getItem') throw new Error('read denied'); return null; },
      setItem() { throw new Error('write denied'); },
    };
    Object.defineProperty(sandbox, 'localStorage', {
      get() { if (failure === 'getter') throw new Error('storage getter denied'); return storage; },
    });
    vm.createContext(sandbox);
    // Execute the production state initializers and init/setView functions; UI
    // rendering dependencies are isolated so this check opens no service ports.
    const initializers = ['token', 'user', '_activeProjectId'].map(key => {
      const match = appSource.match(new RegExp(`^  ${key}: .+,$`, 'm'));
      assert.ok(match, `Missing state initializer: ${key}`);
      return match[0];
    });
    vm.runInContext(`const state = {${initializers.join('\n')}};\n`
      + sourceFunction('async function init() {', '\nfunction bindProjectPickers()')
      + sourceFunction('function setView(view) {', '\nfunction syncTestcaseReviewNavigation()'), sandbox);
    await vm.runInContext('init()', sandbox);
    assert.equal(vm.runInContext('state.token', sandbox), '');
    assert.equal(vm.runInContext('state.user', sandbox), null);
    assert.equal(vm.runInContext('state._activeProjectId', sandbox), 0);
    assert.equal(body.dataset.activeView, 'login');
    assert.equal(presented, true);
    assert.equal(classes.has('active'), true);
    assert.equal(classes.has('is-login'), true);
    assert.deepEqual(logs, ['请先登录']);
    assert.equal(registerLink.hidden, false);
    assert.equal(registerLink.href, '/join-enterprise.html?task=41');
  });
}
