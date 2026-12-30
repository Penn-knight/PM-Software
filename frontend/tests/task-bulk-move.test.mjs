import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const code = app.slice(app.indexOf('function taskBulkMoveLists('), app.indexOf('async function runWorkItemBulkUpdate('));

function fixture() {
  const tasks = [
    { id: 101, project_id: 1, task_list_id: 8, title: '父任务', status: 'in_progress' },
    { id: 102, project_id: 1, task_list_id: 8, parent_task_id: 101, priority: 'high' },
    { id: 103, project_id: 1, task_list_id: 9 },
    { id: 104, project_id: 2, task_list_id: 12 },
  ];
  const state = {
    token: 'session', activeProjectId: 1, taskCenterTaskListID: 8,
    taskLists: [
      { id: 7, project_id: 1, name: '2026' },
      { id: 8, project_id: 1, parent_id: 7, name: '1.8' },
      { id: 9, project_id: 1, parent_id: 7, name: '1.9' },
      { id: 10, project_id: 1, parent_id: 7, name: '子目录', navigation_only: true },
      { id: 11, project_id: 1, parent_id: 10, name: '1.9' },
      { id: 12, project_id: 2, parent_id: 14, name: '其他项目' },
    ],
    tasks, taskBoard: [{ tasks }], taskDetail: { task: tasks[0], subtasks: [tasks[1]] },
  };
  const requests = [], prompts = [], toasts = [], renders = [];
  const ctx = vm.createContext({
    state, AbortController, boardStatusRevision: { task: 0 },
    canEditFieldValues: () => true, bulkPermissionsFallback: () => false,
    boardViewScope: () => String(state.taskCenterTaskListID),
    createProjectRequestContext: () => ({ projectID: 1, isCurrent: () => state.activeProjectId === 1 }),
    openMacConfirm: async prompt => { prompts.push(prompt); return true; },
    api: async (path, options) => {
      requests.push({ path, ...options });
      const tasks = options.body.task_ids.filter(id => id !== 103).map(id => ({
        id, task_list_id: 9, task_group_id: 92, status: 'in_progress',
      }));
      return { moved: tasks.length, tasks };
    },
    renderTasks: tasks => renders.push(tasks), showAppToast: message => toasts.push(message),
    saveTaskCenterBootstrapCache() {}, saveWorkspaceBootstrapCache() {},
    loadTasks() {}, loadTaskBoard() {}, loadTaskActivity() {},
  });
  vm.runInContext(code, ctx);
  return { ctx, state, requests, prompts, toasts, renders };
}

test('bulk destinations use existing project lists even in collapsed folders and exclude directories and stale selections', () => {
  const { ctx } = fixture();
  assert.deepEqual(structuredClone(ctx.taskBulkMoveLists([101, 102])), [
    { value: '8', group: '2026', label: '1.8', count: 0, disabled: true },
    { value: '9', group: '2026', label: '1.9', count: 2, disabled: false },
    { value: '11', group: '2026 / 子目录', label: '1.9', count: 2, disabled: false },
  ]);
  assert.equal(ctx.taskBulkMoveLists([101, 104]).length, 0);
  assert.equal(ctx.taskBulkMoveLists([101, 999]).length, 0);
});

test('mixed-source selection submits once, skips tasks already there and updates all task projections immediately', async () => {
  const { ctx, requests, state, renders, prompts, toasts } = fixture();
  assert.equal(await ctx.runTaskBulkMove('9', [101, 102, 103]), true);
  assert.match(prompts[0].message, /2 条任务.*2026 \/ 1\.9.*1 条已在/);
  assert.deepEqual(structuredClone(requests), [{
    path: '/api/v1/projects/1/tasks/batch-move', method: 'POST',
    body: { task_ids: [101, 102, 103], task_list_id: 9 },
  }]);
  assert.equal(renders.length, 1);
  assert.equal(state.taskCenterTaskListID, 8);
  assert.equal(state.tasks[0].task_list_id, 9);
  assert.equal(state.taskBoard[0].tasks[1].task_group_id, 92);
  assert.equal(state.taskDetail.task.title, '父任务');
  assert.equal(state.taskDetail.subtasks[0].parent_task_id, 101);
  assert.equal(state.taskDetail.subtasks[0].priority, 'high');
  assert.equal(state.taskDetail.subtasks[0].task_list_id, 9);
  assert.equal(ctx.boardStatusRevision.task, 1);
  assert.match(toasts[0], /2 条任务/);
});

test('cancel, lost access, removed target, and switching projects during confirmation do not submit', async () => {
  for (const mode of ['cancel', 'deny', 'revoke', 'remove', 'switch']) {
    const { ctx, state, requests } = fixture();
    ctx.canEditFieldValues = () => mode !== 'deny';
    ctx.openMacConfirm = async () => {
      if (mode === 'revoke') ctx.canEditFieldValues = () => false;
      if (mode === 'remove') state.taskLists = state.taskLists.filter(list => list.id !== 9);
      if (mode === 'switch') state.activeProjectId = 2;
      return mode !== 'cancel';
    };
    assert.equal(await ctx.runTaskBulkMove('9', [101]), false, mode);
    assert.equal(requests.length, 0, mode);
  }
});

test('server rejection and a late response after switching accounts cannot overwrite the list', async () => {
  for (const mode of ['error', 'stale']) {
    const { ctx, state, renders, toasts } = fixture();
    ctx.api = async () => {
      if (mode === 'error') throw Object.assign(new Error('缺少对应分组'), { status: 400 });
      state.token = 'different session';
      return { moved: 1, tasks: [{ id: 101, task_list_id: 9 }] };
    };
    assert.equal(await ctx.runTaskBulkMove('9', [101]), false);
    assert.equal(renders.length, 0);
    assert.equal(state.tasks[0].task_list_id, 8);
    assert.deepEqual(toasts, mode === 'error' ? ['缺少对应分组'] : []);
  }
});
