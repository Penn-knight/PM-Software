import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {setImmediate as flush} from 'node:timers/promises';
import vm from 'node:vm';
import {sameGrants} from '../project-membership-monitor.js';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const initial = {'task:create': true, 'policy:project-members': true};
const directory = grants => ({
  permission_actor_id: 7,
  projects: [{id: 9, permission_actor_id: 7, effective_permissions: grants}],
});

function setup() {
  const member = {project_id: 9, user_id: 7, role: 'developer'};
  const state = {
    activeView: 'tasks', activeProjectId: 9, projectContextRevision: 1, token: 'session',
    user: {id: 7, company_role: 'admin'}, users: [{id: 2}], projectMemberUsers: [{id: 7, company_role: 'admin'}],
    membersProjectID: 9, members: [member], projects: directory(initial).projects,
  };
  const applies = [], reads = [], actions = {}, renders = [];
  const elements = {permissionRows: {}, openUserCreateModalButton: {}, userCreateModal: {hidden: true}};
  const ctx = vm.createContext({
    state, elements, sameGrants, permissionRequests: new Map(),
    document: {querySelector: () => null, querySelectorAll: () => [], getElementById: () => actions},
    requestProjectPermissions() {
      const request = Promise.withResolvers();
      reads.push(request);
      return request.promise;
    },
    applyEffectivePermissions(grants, context, options) {
      state.effectivePermissions = {grants, context};
      applies.push(options);
    },
    renderMembers() {}, renderUser() {}, renderUsers() {}, clearWorkbenchCache() {},
    persistCurrentUser() {}, saveWorkspaceBootstrapCache() {}, rememberSettingsSnapshot() {}, renderPermissions(value) { renders.push(value); },
  });
  for (const name of ['syncLiveProjectAccess', 'createProjectRequestContext', 'loadPermissions',
    'loadUsers', 'canProjectAction', 'canManageDirectoryMembers', 'syncMemberManagementControls',
    'openProjectEditor', 'syncProjectEditPermission', 'syncProjectDialogPermissions', 'setProjectEditSaveFeedback',
    'setProjectIDDefaults', 'rememberProjectGrants']) {
    const start = source.search(new RegExp('(?:async )?function ' + name + '\\('));
    assert.ok(start >= 0, name);
    vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), ctx);
  }
  const context = ctx.createProjectRequestContext();
  state.effectivePermissions = {grants: initial, context};
  state.permissionEditor = {context, matrix: {version: 1, grants: {}}, editable_roles: ['member']};
  return {ctx, state, member, elements, applies, reads, renders, actions};
}

const response = (grants, version = 2) => ({
  permissions: [], matrix: {version, grants: {}}, effective_permissions: grants, editable_roles: ['member'],
});

test('editing another project keeps the current workspace and its form defaults through revocation and save', async () => {
  const {ctx, state, elements} = setup();
  const other = {id: 12, permission_actor_id: 7, effective_permissions: {'project:update': true}, name: 'Other'};
  state.projects.push(other);
  const fields = {project_id: {hasAttribute: () => false}, name: {}, code: {}, description: {}, status: {}};
  const form = {elements: fields, checkValidity: () => true};
  fields.project_id.form = form;
  const taskProject = {form: {}, value: '9', hasAttribute: () => false};
  const requests = [];
  Object.assign(elements, {
    projectEditForm: form, projectEditModal: {hidden: true}, projectEditSaveButton: {dataset: {}, disabled: false},
    projectEditSaveFeedback: {},
  });
  Object.assign(ctx, {
    $: () => elements.projectEditModal, $$: () => [fields.project_id, taskProject],
    syncAIGenerationProjectContext() {}, renderProjectEditImage() {}, writeLog() {}, loadProjects() {},
    FormData: class { get(key) { return fields[key].value; } },
    api(path, options) { requests.push([path, options.method, options.body.description]); },
    on(target, event, fn) { if (target === form && event === 'submit') ctx.submit = fn; },
  });
  vm.runInContext(source.slice(source.indexOf('on(elements.projectEditForm, "submit"'),
    source.indexOf('on(elements.projectDeleteConfirmButton, "click"')), ctx);
  ctx.openProjectEditor(12);
  assert.equal(state.activeProjectId, 9);
  assert.equal(taskProject.value, '9');
  assert.equal(elements.projectEditModal.hidden, false);
  fields.description.value = 'draft';
  ctx.setProjectIDDefaults(9);
  assert.equal(Number(fields.project_id.value), 12);
  other.effective_permissions['project:update'] = false;
  ctx.syncProjectDialogPermissions();
  assert.equal(elements.projectEditSaveButton.disabled, true);
  const event = {preventDefault() {}, currentTarget: form};
  await ctx.submit(event);
  assert.equal(requests.length, 0);
  other.effective_permissions['project:update'] = true;
  ctx.syncProjectDialogPermissions();
  assert.equal(elements.projectEditSaveButton.disabled, false);
  await ctx.submit(event);
  assert.deepEqual(requests, [['/api/v1/projects/12', 'PATCH', 'draft']]);
  assert.equal(state.activeProjectId, 9);
  assert.equal(taskProject.value, '9');
  assert.equal(state.projectContextRevision, 1);
});

test('returning to a project reuses only its own latest grants and rejects stale directory writes', () => {
  const {ctx, state} = setup();
  state.projects.push({id: 12, permission_actor_id: 7, effective_permissions: {'task:create': true}});
  const context = ctx.createProjectRequestContext();
  ctx.rememberProjectGrants({'task:create': false}, context);
  state.activeProjectId = 12;
  state.projectContextRevision++;
  assert.equal(ctx.canProjectAction('task:create'), true);
  ctx.rememberProjectGrants({'task:create': true}, context);
  state.activeProjectId = 9;
  state.projectContextRevision++;
  ctx.rememberProjectGrants({'task:create': true}, context);
  assert.equal(ctx.canProjectAction('task:create'), false);
  assert.equal(ctx.canProjectAction('task:create', 12), true);
});

test('only the active actor can supersede an older permission request, without replacing an open draft', async () => {
  const {ctx, state, applies, reads} = setup();
  const draft = state.permissionEditor;
  draft.dirty = true;
  const pending = ctx.loadPermissions();
  const denied = directory({'task:create': false});
  ctx.syncLiveProjectAccess({...denied, permission_actor_id: 8});
  ctx.syncLiveProjectAccess(directory({...initial}));
  assert.equal(applies.length, 0);
  ctx.syncLiveProjectAccess(denied);
  reads[0].resolve(response(initial));
  await pending;
  assert.equal(applies.length, 1);
  assert.equal(ctx.canProjectAction('task:create'), false);
  assert.equal(state.permissionEditor, draft);
});

test('project and company roles refresh even when the effective grant map is identical', async () => {
  const {ctx, state, member, actions, elements, applies, reads} = setup();
  const update = {...directory(initial), member: {...member, role: 'observer'}, profile: {id: 7, company_role: 'guest'}};
  ctx.syncLiveProjectAccess(update);
  assert.equal(state.members[0].role, 'observer');
  assert.equal(state.projectMemberUsers[0].company_role, 'guest');
  assert.equal(state.user.company_role, 'guest');
  assert.equal(state.users.length, 0);
  assert.equal(applies[0].identityChanged, true);
  assert.equal(actions.hidden, true);
  assert.equal(elements.permissionRows.inert, true);
  ctx.syncLiveProjectAccess(update);
  assert.equal(applies.length, 1);
  reads[0].resolve({...response(initial), editable_roles: []});
  await flush();
  assert.equal(state.permissionEditor.editable_roles.length, 0);
});

test('a dirty permission matrix keeps its values while live action permissions change', async () => {
  const {ctx, state, reads, renders} = setup();
  const editor = state.permissionEditor;
  editor.dirty = true;
  const pending = ctx.loadPermissions({background: true});
  reads[0].resolve(response({'task:create': false}));
  await pending;
  assert.equal(ctx.canProjectAction('task:create'), false);
  assert.equal(state.permissionEditor, editor);
  assert.equal(renders.length, 0);
});

test('revoking member management closes the invitation and disables its trigger without losing account privileges', () => {
  const {ctx, state, elements} = setup();
  const enterprise = {};
  let closed = false;
  ctx.document.querySelectorAll = () => [enterprise];
  ctx.document.querySelector = () => ({close() { closed = true; }});
  for (const allowed of [true, false, true]) {
    state.effectivePermissions.grants = {'policy:project-members': allowed};
    ctx.syncMemberManagementControls();
    assert.equal(elements.openUserCreateModalButton.disabled, !allowed);
    assert.equal(elements.openUserCreateModalButton.hidden, !allowed);
    assert.equal(enterprise.disabled, false);
  }
  assert.equal(closed, true);
});
