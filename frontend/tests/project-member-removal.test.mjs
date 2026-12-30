import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {projectPermissionRole} from '../permission-policy-state.js';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

function setup() {
  const requests = [], confirmations = [], deletions = [], refreshes = [];
  const project = {id: 'userRows'}, enterprise = {id: 'enterpriseUserRows'};
  const users = [
    {id: 1, username: 'self', company_role: 'admin'},
    {id: 2, username: 'root', company_role: 'super_admin'},
    {id: 3, username: 'tester', company_role: 'member'},
    {id: 4, username: 'other', company_role: 'member'},
  ];
  const state = {
    user: users[0], users, activeProjectId: 8, membersProjectID: 8,
    members: users.map(user => ({id: user.id + 100, project_id: user.id === 4 ? 9 : 8, user_id: user.id, role: 'developer'})),
  };
  const ctx = vm.createContext({
    state, projectPermissionRole, elements: {userRows: project}, document: {getElementById: () => enterprise},
    canProjectAction: code => code === 'policy:project-members' && !state.revoked,
    $$(selector, container) {
      const attribute = selector.slice(1, -1);
      const key = attribute.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      return Array.from(container.innerHTML.matchAll(new RegExp(attribute + '="([0-9]+)"', 'g')), ([_, id]) => ({
        dataset: {[key]: id},
        addEventListener(event, handler) { container[key + id] = handler; },
      }));
    },
    escapeHTML: String, escapeAttribute: String, label: String, userStatusLabel: String,
    renderUserPickerOptions() {}, renderTaskUserPickerOptions() {}, renderWorkLogUserFilterOptions() {},
    openMacConfirm(options) { confirmations.push(options); return true; },
    api(path, {method}) { requests.push([method, path]); },
    loadMembers() { refreshes.push('members'); }, loadProjects() { refreshes.push('projects'); },
    deleteUser(id) { deletions.push(id); }, writeLog() {},
  });
  for (const name of ['renderUsers', 'removeProjectMember', 'createProjectRequestContext', 'canManageDirectoryMembers',
    'canEditDirectoryRole', 'renderCurrentRole', 'openProjectRoleEditor', 'updateProjectMemberRole']) {
    const start = source.search(new RegExp('(?:async )?function ' + name + '\\('));
    vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), ctx);
  }
  ctx.renderUsers(users);
  return {project, enterprise, state, ctx, requests, confirmations, deletions, refreshes};
}

function editor() {
  const fixture = setup();
  const {ctx, state, project, requests} = fixture;
  state.projects = [{id: 8, name: 'A'}, {id: 9, name: 'B'}];
  state.token = 'session';
  const select = {dispatchEvent() {}}, submit = {}, modal = {hidden: true};
  const form = {elements: {namedItem: () => select}, querySelector: () => submit};
  Object.assign(ctx.elements, {projectRoleForm: form, projectRoleModal: modal});
  Object.assign(ctx, {
    Event, $: () => ({}), showAppToast() {}, saveWorkspaceBootstrapCache() {},
    api(path, {method, body}) { requests.push([method, path, body.role]); },
  });
  project.projectRoleEdit3();
  assert.equal(modal.hidden, false);
  assert.equal(select.value, 'developer');
  select.value = 'observer';
  return {...fixture, modal, save: () => form.onsubmit({preventDefault() {}})};
}

test('project member edits PATCH the current membership and never modify enterprise or other project roles', async () => {
  const {ctx, state, project, enterprise, save, requests, refreshes} = editor();
  assert.doesNotMatch(project.innerHTML, /data-user-edit/);
  assert.match(enterprise.innerHTML, /data-user-edit="3"/);
  assert.doesNotMatch(enterprise.innerHTML, /data-project-role-edit/);
  await save();
  assert.deepEqual(requests, [['PATCH', '/api/v1/projects/8/members/103', 'observer']]);
  assert.deepEqual(refreshes, ['members']);
  assert.equal(state.users[2].company_role, 'member');
  state.members[2].role = 'observer';
  ctx.renderUsers(state.users);
  assert.match(project.innerHTML, /data-user-role="guest"/);
  assert.doesNotMatch(enterprise.innerHTML, /data-user-role="guest"/);
  state.activeProjectId = state.membersProjectID = 9;
  state.members = [{id: 203, project_id: 9, user_id: 3, role: 'developer'}];
  ctx.renderUsers(state.users);
  assert.doesNotMatch(project.innerHTML, /data-user-role="guest"/);
});

test('a stale role editor cannot change another project, member or login', async () => {
  for (const change of [
    state => { state.activeProjectId = 9; },
    state => { state.projectContextRevision = 2; },
    state => { state.token = 'other'; },
    state => { state.revoked = true; },
    state => { state.members[2] = {...state.members[2], id: 203}; },
    state => { state.members[2] = {...state.members[2], role: 'owner'}; },
  ]) {
    const {state, save, requests} = editor();
    change(state);
    await save();
    assert.deepEqual(requests, []);
  }
});

test('the account menu follows the active membership and does not reuse stale roles from another project', () => {
  const {ctx, state} = setup();
  state.user = state.users[2];
  state.projectMemberUsersActorID = state.user.id;
  state.members[2].role = 'observer';
  ctx.elements.userMenuRole = {};
  ctx.renderCurrentRole();
  assert.equal(ctx.elements.userMenuRole.textContent, 'guest');
  state.activeProjectId = 9;
  ctx.renderCurrentRole();
  assert.equal(ctx.elements.userMenuRole.textContent, '正在读取项目角色…');
  state.membersProjectID = 9;
  state.members = [{project_id: 9, user_id: 3, role: 'developer'}];
  ctx.renderCurrentRole();
  assert.equal(ctx.elements.userMenuRole.textContent, 'member');
  assert.equal(state.user.company_role, 'member');
});

test('project removal uses membership ID and never calls enterprise account deletion', async () => {
  const {project, enterprise, requests, confirmations, deletions, refreshes} = setup();
  assert.doesNotMatch(project.innerHTML, /data-user-delete|>删除<|>other</);
  assert.doesNotMatch(enterprise.innerHTML, /data-remove-member/);
  assert.deepEqual([...project.innerHTML.matchAll(/data-remove-member="(\d+)"/g)].map(match => match[1]), ['103']);
  await project.removeMember103();
  assert.equal(confirmations[0].title, '移除项目成员');
  assert.match(confirmations[0].message, /tester/);
  assert.deepEqual(requests, [['DELETE', '/api/v1/projects/8/members/103']]);
  assert.deepEqual(refreshes, ['members', 'projects']);
  assert.deepEqual(deletions, []);
  await enterprise.userDelete3();
  assert.deepEqual(deletions, [3]);
});

test('wrong project, self, protected users and non-admin removal are rejected before confirmation', async () => {
  const {ctx, state, project, confirmations, requests} = setup();
  for (const id of [101, 102, 104, 3, 0]) await ctx.removeProjectMember(id);
  state.user.company_role = 'member';
  await project.removeMember103();
  ctx.renderUsers(state.users);
  assert.doesNotMatch(project.innerHTML, /data-remove-member/);
  assert.deepEqual(confirmations, []);
  assert.deepEqual(requests, []);
});

test('cancel or stale confirmation cannot remove a membership after project, account or role changes', async () => {
  for (const change of [
    () => false,
    state => { state.activeProjectId = 9; },
    state => { state.projectContextRevision = 1; },
    state => { state.user = state.users[1]; },
    state => { state.user.company_role = 'member'; },
    state => { state.revoked = true; },
    state => { state.users[2].company_role = 'super_admin'; },
    state => { state.members[2].user_id = 4; },
    state => { state.membersProjectID = 0; },
  ]) {
    const {ctx, state, project, requests} = setup();
    ctx.openMacConfirm = () => change(state) !== false;
    await project.removeMember103();
    assert.deepEqual(requests, []);
  }
});
