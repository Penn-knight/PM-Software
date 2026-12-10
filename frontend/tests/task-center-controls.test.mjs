import { workItemSortFields, workItemSortChoices, sortWorkItems, renderWorkItemSortMenu } from '../work-item-toolbar-sort.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {taskGroupStatusOptions} from '../task-group-status.js';
import {indexWorkItemGroups} from '../work-item-navigation-counts.js';

const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function source(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  const end = app.indexOf('\n}', start);
  assert.ok(end >= start, `${name} has a closing brace`);
  return app.slice(start, end + 2);
}
function constant(name) {
  const start = app.indexOf(`const ${name} = `);
  assert.ok(start >= 0, `${name} exists`);
  return app.slice(start, app.indexOf('\n};', start) + 3);
}
const filterDefinitions = app.slice(app.indexOf('const taskCenterFilterFieldDefinitions ='), app.indexOf('function createTaskCenterFilterCondition('));
const names = ['createTaskCenterFilterCondition', 'taskCenterFilterMembers', 'taskCenterFilterStatusOptions',
  'taskCenterFilterValueOptions', 'taskCenterFilterDropdownKey', 'renderTaskFilterSelect', 'renderTaskFilterCondition',
  'renderTaskFilterPanel', 'filterTasksByTaskCenterConditions', 'taskTableAssigneeIDs', 'projectIdentityUsers',
  'selectedTaskCreationList', 'taskUserDisplayName', 'formatTaskDate', 'taskGroupValue', 'groupTasksByTaskCenterMode',
  'sortTasksByTaskCenterMode', 'renderTaskSortMenu', 'renderTaskGroupMenu'];
const json = value => JSON.parse(JSON.stringify(value));
const ids = items => Array.from(items, item => item.id);

function fixture() {
  const state = {
    user: {id: 1, display_name: '当前成员', status: 'active'}, activeProjectId: 1,
    membersProjectID: 1, projectMemberUsersActorID: 1,
    members: [{user_id: 1, project_id: 1}, {user_id: 3}, {user_id: 4, project_id: 2}, {user_id: 7, project_id: 1}],
    users: [{id: 1, display_name: '甲', status: 'active'}, {id: 2, display_name: '乙', status: 'disabled'},
      {id: 3, display_name: '旧丙', status: 'active'}, {id: 4, display_name: '其他项目', status: 'active'},
      {id: 5, display_name: '企业目录用户', status: 'active'}, {id: 6, display_name: '历史创建人', status: 'disabled'},
      {id: 7, display_name: '已停用成员', status: 'disabled'}, {id: 8, display_name: '缺陷负责人', status: 'disabled'}],
    projectMemberUsers: [{id: 3, display_name: '当前丙', status: 'active'}],
    tasks: [{id: 1, project_id: 1, assignee_id: 1, assignee_ids: [1, 2], created_by: 6, task_list_id: 11, task_group_id: 101, status: 'done', priority: 'P2'},
      {id: 2, project_id: 1, assignee_id: 0, assignee_ids: [3], created_by: 1, task_list_id: 11, task_group_id: 102, status: 'new', priority: 'custom-high'},
      {id: 3, project_id: 1, assignee_id: 0, created_by: 1, task_list_id: 12, task_group_id: 103, status: 'new', priority: ''},
      {id: 4, project_id: 2, assignee_id: 4, created_by: 5, task_list_id: 21, task_group_id: 201, status: 'new', priority: 'P2'}],
    bugs: [{id: 9, project_id: 1, assignee_id: 8, created_by: 1}],
    taskLists: [{id: 10, project_id: 1, parent_id: 0, name: '父目录'},
      {id: 11, project_id: 1, parent_id: 10, name: '研发'}, {id: 12, project_id: 1, parent_id: 10, name: '测试'},
      {id: 21, project_id: 2, parent_id: 20, name: '外部项目'}],
    taskGroups: [{id: 101, project_id: 1, task_list_id: 11, name: '🥇 进行中'},
      {id: 102, project_id: 1, task_list_id: 11, name: '✅ 已完成'},
      {id: 103, project_id: 1, task_list_id: 12, name: '🥇 进行中'},
      {id: 201, project_id: 2, task_list_id: 21, name: '外部状态'}],
    taskCenterTaskListID: 0, taskFilterConditions: [], taskFilterDropdownKey: '', taskGroupMode: 'none', taskSortMode: 'manual',
  };
  const taskFieldDefinitions = Object.fromEntries([['assignee','执行人'], ['creator','发起人'], ['status','进展'],
    ['priority','紧迫度'], ['start-at','计划开始'], ['due-at','计划截止'], ['created-at','录入时间'],
    ['updated-at','最后变更'], ['completed-at','实际完成']].map(([key, label]) => [key, {label}]));
  taskFieldDefinitions.creator.value = task => String(task.created_by);
  function menu(modes, key) {
    return modes.map(mode => ({dataset: {[key]: mode}, first: {textContent: ''}, attributes: {},
      querySelector() { return this.first; }, setAttribute(name, value) { this.attributes[name] = value; }}));
  }
  const elements = {taskFilterConditionList: {innerHTML: ''}, taskSortMenuLabel: {}, taskGroupMenuLabel: {},
    taskSortMenu: null,
    taskGroupMenu: menu(['none', 'assignee', 'start-at', 'due-at', 'creator', 'status', 'priority'], 'taskGroupMode')};
  const configuredTaskOptions = key => key === 'priority'
    ? [{value: 'P2', label: '普通'}, {value: 'custom-high', label: '配置的紧急'}]
    : [{value: 'new', label: '自定义待办'}, {value: 'done', label: '自定义完成'}];
  const context = vm.createContext({sortWorkItems, renderWorkItemSortMenu, centerSortFields: () => workItemSortFields('task', {definitions: taskFieldDefinitions, groups: state.taskGroups}), state, elements, taskFieldDefinitions, taskGroupStatusOptions, configuredTaskOptions, indexWorkItemGroups,
    retiredTaskStatusAliases: {todo: 'new', review: 'fixed', closed: 'done'},
    findUser: id => state.users.find(user => user.id === Number(id)),
    escapeHTML: value => String(value), escapeAttribute: value => String(value),
    $$: (_selector, root) => root});
  vm.runInContext([filterDefinitions, constant('groupValueGetters'), ...names.map(source)].join('\n'), context);
  const select = (field, operator, value) => {
    state.taskFilterConditions = [{id: 'condition', field, operator, value}];
    return context.filterTasksByTaskCenterConditions(state.tasks.filter(task => task.project_id === 1));
  };
  return {state, elements, taskFieldDefinitions, context, select};
}

test('opening filters never adds an implicit assignee condition and retired task fields are absent', () => {
  const f = fixture();
  assert.match(app, /taskFilterConditions:\s*\[\]/);
  assert.doesNotMatch(app, /populateDefaultTaskCenterFilterValue/);
  f.context.renderTaskFilterPanel();
  assert.equal(f.state.taskFilterConditions.length, 0);
  assert.match(f.elements.taskFilterConditionList.innerHTML, /暂无筛选条件/);
  f.state.taskFilterConditions = [f.context.createTaskCenterFilterCondition()];
  f.context.renderTaskFilterPanel();
  assert.equal(f.state.taskFilterConditions[0].value, '');
  assert.equal(f.context.taskCenterFilterValueOptions({field: 'task-list'}).length, 0);
  assert.doesNotMatch(html, /data-task-group-mode="task-source"/);
  assert.match(html, /id="taskSortMenuLabel">默认顺序/);
  assert(workItemSortChoices(workItemSortFields('task')).some(choice => choice.mode === 'completed-at:desc'));
});

test('member choices are project scoped and preserve referenced inactive or departed people', () => {
  const f = fixture();
  const options = json(f.context.taskCenterFilterMembers());
  assert.deepEqual(options.map(item => item.value), ['1', '3', '2', '6']);
  assert.equal(options.find(item => item.value === '3').label, '当前丙');
  assert.deepEqual(json(f.context.taskCenterFilterMembers('bug')).map(item => item.value), ['1', '3', '8']);
  f.state.members = [];
  assert.deepEqual(json(f.context.taskCenterFilterMembers()).map(item => item.value), ['1', '2', '6', '3']);
  f.state.tasks = [];
  assert.equal(f.context.taskCenterFilterMembers().length, 0, 'an empty member scope never opens the company directory');
  f.state.members = [{user_id: 3}]; f.state.membersProjectID = 2;
  assert.equal(f.context.taskCenterFilterMembers().length, 0, 'unscoped membership from another project is excluded');
});

test('assignee contains, excludes and empty operators use every displayed assignee', () => {
  const f = fixture();
  assert.deepEqual(ids(f.select('assignee', 'contains', '2')), [1]);
  assert.deepEqual(ids(f.select('assignee', 'does-not-contain', '2')), [2, 3]);
  assert.deepEqual(ids(f.select('assignee', 'is-empty', '')), [3]);
  assert.deepEqual(ids(f.select('assignee', 'is-not-empty', '')), [1, 2]);
  assert.deepEqual(ids(f.select('creator', 'contains', '6')), [1]);
});

test('stale fields, operators and deleted option values do not silently hide all rows', () => {
  const f = fixture();
  for (const condition of [
    ['task-list', 'contains', '11'], ['task-source', 'contains', 'manual'], ['priority', 'obsolete-operator', 'P2'],
    ['priority', 'contains', 'removed-priority'], ['status', 'contains', 'group:999'], ['__proto__', 'contains', 'anything'],
  ]) assert.deepEqual(ids(f.select(...condition)), [1, 2, 3], condition.join('/'));
  f.state.taskFilterConditions = [{field: 'task-list', operator: 'contains', value: '11'}];
  f.context.renderTaskFilterPanel();
  assert.equal(f.state.taskFilterConditions.length, 0);
});

test('status choices follow the current list groups and their stable IDs instead of old raw statuses', () => {
  const f = fixture();
  f.state.taskCenterTaskListID = 11;
  assert.deepEqual(json(f.context.taskCenterFilterValueOptions({field: 'status'})), [
    {value: 'group:101', label: '进行中'}, {value: 'group:102', label: '已完成'},
  ]);
  assert.deepEqual(ids(f.select('status', 'contains', 'group:101')), [1], 'a raw done task still displays its current list group');
  assert.deepEqual(ids(f.select('status', 'contains', 'group:102')), [2], 'the group is authoritative when raw status is stale');
  f.state.taskGroups[0].name = '🧪 联调';
  assert.equal(f.context.taskCenterFilterValueOptions({field: 'status'})[0].label, '联调');
  assert.deepEqual(ids(f.select('status', 'contains', 'group:101')), [1], 'renaming preserves the filter selection');
  f.state.taskCenterTaskListID = 0;
  const values = json(f.context.taskCenterFilterValueOptions({field: 'status'}));
  assert.deepEqual(values.slice(0, 3), [{value: 'group:101', label: '联调 · 研发'}, {value: 'group:102', label: '已完成 · 研发'}, {value: 'group:103', label: '进行中 · 测试'}]);
  assert.equal(values.some(option => option.value === 'group:201'), false);
  f.state.tasks.push({id: 5, project_id: 1, task_list_id: 0, status: 'closed'});
  assert.deepEqual(ids(f.select('status', 'contains', 'done')), [5], 'legacy raw aliases remain valid for tasks without lists');
});

test('configured option labels and renamed field labels appear in filters, sorting and grouping', () => {
  const f = fixture();
  assert.deepEqual(json(f.context.taskCenterFilterValueOptions({field: 'priority'})), [{value: 'P2', label: '普通'}, {value: 'custom-high', label: '配置的紧急'}]);
  assert.deepEqual(ids(f.select('priority', 'contains', 'custom-high')), [2]);
  const markup = f.context.renderTaskFilterCondition({id: 'p', field: 'priority', operator: 'contains', value: 'custom-high'});
  assert.match(markup, /紧迫度/); assert.match(markup, /配置的紧急/);
  f.state.taskSortMode = 'due-at'; f.context.renderTaskSortMenu();
  assert.equal(f.elements.taskSortMenuLabel.textContent, '计划截止 · 降序');
  assert.equal(f.state.taskSortMode, 'due-at:desc');
  f.state.taskGroupMode = 'assignee'; f.context.renderTaskGroupMenu();
  assert.equal(f.elements.taskGroupMenuLabel.textContent, '执行人');
  f.state.taskGroupMode = 'task-source'; f.context.renderTaskGroupMenu();
  assert.equal(f.state.taskGroupMode, 'none'); assert.equal(f.elements.taskGroupMenuLabel.textContent, '无分组');
});

test('default and completion sorting preserve real dates, missing values and stable ties', () => {
  const f = fixture();
  const tasks = [{id: 1, completed_at: '2026-10-01T08:00:00Z'}, {id: 2},
    {id: 3, completed_at: '2026-10-02T08:00:00Z'}, {id: 4, completed_at: '2026-10-02T08:00:00Z'}];
  assert.equal(f.context.sortTasksByTaskCenterMode(tasks), tasks);
  f.state.taskSortMode = 'completed-at';
  assert.deepEqual(ids(f.context.sortTasksByTaskCenterMode(tasks)), [3, 4, 1, 2]);
  assert.deepEqual(ids(tasks), [1, 2, 3, 4]);
});

test('work views group by field while lists always use their own groups', () => {
  const f = fixture(), tasks = f.state.tasks.slice(0, 2);
  f.state.taskGroupMode = 'assignee';
  assert.deepEqual(json(f.context.groupTasksByTaskCenterMode(tasks)).map(group => group.label), ['甲、乙', '旧丙']);
  f.state.taskGroupMode = 'task-source';
  assert.equal(f.context.groupTasksByTaskCenterMode(tasks)[0].tasks, tasks);
  f.state.taskCenterTaskListID = 11;
  assert.deepEqual(json(f.context.groupTasksByTaskCenterMode(tasks)).map(group => group.id), [101, 102]);
});
