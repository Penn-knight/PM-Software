import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function productionFunction(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Missing production function: ${start}`);
  return source.slice(first, last);
}

function fixture() {
  const task = { id: 19, project_id: 1, assignee_id: 2, title: '当前任务', child_count: 3 };
  const state = {
    token: 'account-a', activeProjectId: 1, projectContextRevision: 1,
    tasks: [{ ...task }], taskBoard: [{ tasks: [{ ...task }] }],
    taskDetail: { task: { ...task }, subtasks: [] }, taskCenterFilter: 'all',
  };
  const effects = [], requests = [];
  const sandbox = {
    state, globalTaskAssigneeSaveSequences: new Map(),
    canEditFieldValues: () => true, canProjectAction: code => code === 'task:assign',
    api(url, options) {
      assert.equal(url, '/api/v1/tasks/19/assignee');
      assert.equal(options.method, 'PATCH');
      return new Promise((resolve, reject) => requests.push({ body: options.body, resolve, reject }));
    },
    saveTaskCenterBootstrapCache: () => effects.push('cache'),
    syncGlobalAssigneeEntityTriggers: () => effects.push('triggers'),
    renderTasks: () => effects.push('render'),
    loadActivity: async () => { effects.push('activity'); },
    writeLog: () => effects.push('error'),
  };
  vm.createContext(sandbox);
  vm.runInContext(
    productionFunction('function globalAssigneeTaskForTrigger(', '\nfunction globalAssigneeBugForTrigger(')
    + productionFunction('function mergeTaskCenterTask(', '\nasync function saveGlobalTaskAssignee(')
    + productionFunction('async function saveGlobalTaskAssignee(', '\nasync function saveGlobalBugAssignee('),
    sandbox,
  );
  return { state, effects, requests, save: nextID => sandbox.saveGlobalTaskAssignee(19, nextID) };
}

test('current task assignee saves update list, board, detail and their visible effects', async () => {
  const { state, effects, requests, save } = fixture();
  const saving = save(7);
  assert.equal(requests[0].body.assignee_id, 7);
  requests[0].resolve({ task: { id: 19, assignee_id: 7 } });
  assert.equal(await saving, true);
  for (const task of [state.tasks[0], state.taskBoard[0].tasks[0], state.taskDetail.task]) {
    assert.equal(task.assignee_id, 7);
    assert.equal(task.child_count, 3, 'a partial API result must preserve list-only metadata');
  }
  assert.deepEqual(effects, ['cache', 'triggers', 'render', 'activity']);
});

for (const scenario of ['project-switch', 'project-round-trip', 'logout']) {
  test(`task assignee late responses cannot write state or effects after ${scenario}`, async () => {
    const { state, effects, requests, save } = fixture();
    const saving = save(7);
    if (scenario === 'logout') {
      state.token = '';
      state.tasks = [];
      state.taskBoard = [];
      state.taskDetail = null;
    } else {
      state.activeProjectId = 2;
      state.projectContextRevision++;
      if (scenario === 'project-round-trip') {
        state.activeProjectId = 1;
        state.projectContextRevision++;
      }
      const latest = { id: scenario === 'project-round-trip' ? 19 : 99, project_id: state.activeProjectId, assignee_id: 8, title: '新读取的数据' };
      state.tasks = [{ ...latest }];
      state.taskBoard = [{ tasks: [{ ...latest }] }];
      state.taskDetail = { task: { ...latest }, subtasks: [] };
    }
    const snapshot = JSON.stringify(state);
    requests[0].resolve({ task: { id: 19, project_id: 1, assignee_id: 7, title: '旧响应' } });
    assert.equal(await saving, false, 'the expired project/account context must be rejected');
    assert.equal(JSON.stringify(state), snapshot);
    assert.deepEqual(effects, [], 'stale requests must not cache, render or reload another context');
  });
}

test('newer task assignee saves keep ownership when responses arrive out of order', async () => {
  const { state, effects, requests, save } = fixture();
  const first = save(7), latest = save(8);
  requests[1].resolve({ task: { id: 19, assignee_id: 8 } });
  assert.equal(await latest, true);
  requests[0].resolve({ task: { id: 19, assignee_id: 7 } });
  assert.equal(await first, true);
  assert.equal(state.tasks[0].assignee_id, 8);
  assert.deepEqual(effects, ['cache', 'triggers', 'render', 'activity']);
});

test('task assignee request failures propagate without caching or changing visible state', async () => {
  const { state, effects, requests, save } = fixture();
  const snapshot = JSON.stringify(state), saving = save(7);
  requests[0].reject(new Error('request failed'));
  await assert.rejects(saving, /request failed/);
  assert.equal(JSON.stringify(state), snapshot);
  assert.deepEqual(effects, []);
});
