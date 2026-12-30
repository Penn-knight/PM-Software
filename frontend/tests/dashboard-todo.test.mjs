import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dateBucket, mountTodo} from '../dashboard-todo.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const navigationSource = [
  'openTodoItem', 'openDashboardRiskItem', 'loadWorkItemDetail',
  'claimTaskDetailNavigationIntent', 'beginTaskDetailRequest', 'invalidateTaskDetailRequest',
].map(name => app.match(new RegExp('^(?:async )?function ' + name + '\\([\\s\\S]*?^}', 'm'))[0]).join('\n');

function navigation(overrides = {}) {
  const state = {activeProjectId: 7, activeView: 'dashboard', user: {id: 9}, filters: {}};
  const lists = [], opened = [];
  const noop = () => {};
  const deps = {
    state, lists, elements: {}, bugListWorkspace: {render: noop},
    setView: view => { state.activeView = view; }, setTab: tab => { state.tab = tab; },
    closeTaskFilterPanel: noop, renderTaskCenterNavigation: noop, renderTaskStatusMenu: noop, renderTaskGroupMenu: noop,
    closeBugFilterPanel: noop, renderBugCenterNavigation: noop, renderBugStatusMenu: noop, renderBugGroupMenu: noop,
    renderTraceLinks: noop, renderComments: noop, renderTestCases: noop, isPrivateGeneratedCase: () => false,
    caseFeatureName: item => item.feature,
    createProjectRequestContext: (projectID = state.activeProjectId) => ({projectID, isCurrent: () => state.activeProjectId === projectID}),
    api: async path => path === '/api/v1/tasks/1' ? {task: {id: 1, project_id: 7}}
      : path === '/api/v1/test-cases/3' ? {test_case: {id: 3, project_id: 7}} : assert.fail(path),
    openTaskDetailDrawer: task => opened.push(['task', task.id]),
    openBugDetailByID: async id => opened.push(['bug', id]),
    loadBugs: async () => lists.push('bug'), loadTestCases: async () => lists.push('test_case'),
    showAppToast: message => assert.fail(message),
    ...overrides,
  };
  const handlers = new Function(...Object.keys(deps), `
    let taskDetailNavigationIntent = 0, taskDetailRequestSequence = 0, taskDetailCurrentRequest = 0;
    // Production loadTasks invalidates older detail requests before its first await.
    async function loadTasks() { invalidateTaskDetailRequest(); lists.push('task'); }
    ${navigationSource}
    return {openTodoItem, openDashboardRiskItem};
  `)(...Object.values(deps));
  return {...handlers, state, lists, opened};
}

test('todo links open task, defect and review details with one list refresh, dashboard links reuse the list', async () => {
  for (const [kind, id, view, tab] of [
    ['task', 1, 'tasks', 'task-list'], ['bug', 2, 'bugs', 'bug-list'], ['test_case', 3, 'testcases', 'testcase-review'],
  ]) {
    for (const fromTodo of [true, false]) {
      const {state, opened, lists, openTodoItem, openDashboardRiskItem} = navigation();
      await (fromTodo ? openTodoItem : openDashboardRiskItem)({kind, id, project_id: 7, status: 'pending_review', feature: '登录'});
      assert.equal(state.activeView, view);
      assert.equal(state.tab, tab);
      assert.deepEqual(lists, fromTodo ? [kind] : []);
      if (kind === 'test_case') {
        assert.equal(state.testCaseDetail.test_case.id, id);
        assert.deepEqual(state.caseReviewSelection, {projectID: 7, status: 'pending_review', feature: '登录', revealCaseID: id});
      } else {
        assert.deepEqual(opened, [[kind, id]]);
      }
    }
  }
});

test('a late todo response cannot replace the newer task drawer', async () => {
  const first = Promise.withResolvers();
  const {openTodoItem, opened, state} = navigation({
    api: path => path === '/api/v1/tasks/1' ? first.promise : {task: {id: 2, project_id: 7}},
  });
  const pending = openTodoItem({kind: 'task', id: 1, project_id: 7});
  await openTodoItem({kind: 'task', id: 2, project_id: 7});
  first.resolve({task: {id: 1, project_id: 7}});
  await pending;
  assert.deepEqual(opened, [['task', 2]]);
  assert.equal(state.taskDetail.task.id, 2);
});

test('an unscoped todo cannot redirect the user after leaving the workbench during project selection', async () => {
  const selection = Promise.withResolvers();
  const {openTodoItem, state, lists, opened} = navigation({switchActiveProject: () => selection.promise});
  state.activeProjectId = 0;
  const pending = openTodoItem({kind: 'bug', id: 2, project_id: 7});
  state.activeProjectId = 7;
  state.activeView = 'tasks';
  selection.resolve({isCurrent: () => true});
  await pending;
  assert.equal(state.activeView, 'tasks');
  assert.deepEqual(lists, []);
  assert.deepEqual(opened, []);
});

test('overdue rows show just the red deadline while today and the overdue filter remain available', t => {
  t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-10-29T02:00:00Z')});
  const host = {};
  const heading = {focus() {}, scrollIntoView() {}};
  const overdue = {dataset:{todoBucket:'overdue'}};
  const root = {
    closest() {}, removeAttribute() {},
    querySelector: selector => ({'[data-todo-content]':host, '#todoDetailHeading':heading})[selector],
    querySelectorAll: selector => selector === '[data-todo-bucket]' ? [overdue] : [],
  };
  mountTodo(root, {tasks:[
    {id:1, title:'回归', status:'new', due_date:'2026-10-28T20:15:00Z'},
    {id:2, title:'验收', status:'new', due_date:'2026-10-29'},
  ]}, {escape:String, status:item => item.status});
  assert.match(host.innerHTML, /data-todo-bucket="overdue"[^>]*><span>已逾期<\/span><strong class="instrument-danger">1</);
  assert.match(host.innerHTML, /class="todo-overdue">2026-10-28 20:15:00<\/td>/);
  assert.match(host.innerHTML, /2026-10-29 · 今天/);
  overdue.onclick();
  assert.match(host.innerHTML, /data-todo-open="task:1"/);
  assert.doesNotMatch(host.innerHTML, /data-todo-open="task:2"| · 已逾期/);
});

test('todo dates preserve Shanghai midnight and timestamp boundaries', () => {
  const beforeMidnight = new Date('2026-10-28T15:59:59Z');
  const afterMidnight = new Date('2026-10-28T16:00:00Z');
  assert.equal(dateBucket('2026-10-28', beforeMidnight), 'today');
  assert.equal(dateBucket('2026-10-28', afterMidnight), 'overdue');
  assert.equal(dateBucket('2026-10-29', beforeMidnight), 'future');
  assert.equal(dateBucket('2026-10-29', afterMidnight), 'today');
  assert.equal(dateBucket('2026-10-29T00:00:00+08:00', afterMidnight), 'today');
  assert.equal(dateBucket('2026-10-29T00:00:00+08:00', new Date('2026-10-28T16:00:01Z')), 'overdue');
  assert.equal(dateBucket('', afterMidnight), 'undated');
  assert.equal(dateBucket(null, afterMidnight), 'undated');
});

test('repeated date checks reuse the timezone formatter', async t => {
  const DateTimeFormat = Intl.DateTimeFormat;
  let constructions = 0;
  t.mock.method(Intl, 'DateTimeFormat', function (...args) {
    constructions++;
    return new DateTimeFormat(...args);
  });
  const {dateBucket: check} = await import('../dashboard-todo.js?formatter-test');
  const now = new Date('2026-10-28T16:00:00Z');
  for (let i = 0; i < 4000; i++) assert.equal(check('2026-10-29', now), 'today');
  assert.equal(constructions, 1);
});
