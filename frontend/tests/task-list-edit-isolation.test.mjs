import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function declaration(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  const rest = source.slice(start);
  const end = rest.slice(1).search(/\n(?:async )?function /);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

function harness() {
  const requests = [];
  const permissions = new Set(['field:update']);
  const ctx = vm.createContext({
    state: { activeProjectId:3, tasks: [{ id: 1, task_list_id: 7 }, { id: 2, task_list_id: 0 }], taskBoard: [] },
    canProjectAction: action => permissions.has(action),
    taskEditSession: {}, taskTableInlineEdit: { taskID: 2, fieldKey: 'task-list', saving: false },
    api: async (url, { body }) => { requests.push({ url, body }); return { task: { id: 2, ...body } }; },
    saveTaskCenterBootstrapCache() {}, renderTasks() {}, writeLog() {},
  });
  for (const name of ['canEditFieldValues', 'taskInlinePayload', 'taskInlinePayloadMatchesTask', 'mergeTaskCenterTask', 'endTaskEditSession', 'cancelTaskTableInlineEdit', 'saveTaskTableInlineEdit']) {
    vm.runInContext(declaration(name), ctx);
  }
  return { ctx, requests, permissions };
}

test('a delayed event from the previous row cannot clear its QA list or the current editor', async () => {
  const { ctx, requests } = harness();
  for (const isConnected of [false, true]) {
    const stale = { dataset: { taskId: '1', taskFieldKey: 'task-list' }, value: '0', isConnected };
    assert.equal(await ctx.saveTaskTableInlineEdit(stale), false);
  }
  assert.equal(requests.length, 0);
  assert.equal(ctx.state.tasks[0].task_list_id, 7);
  assert.equal(ctx.taskTableInlineEdit.taskID, 2);
  await ctx.saveTaskTableInlineEdit({ dataset: { taskId: '2', taskFieldKey: 'task-list' }, value: '7', isConnected: true });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/v1/tasks/2/fields');
  assert.equal(ctx.state.tasks[0].task_list_id, 7);
  assert.equal(ctx.state.tasks[1].task_list_id, 7);
});

test('detached input for the same task and field cannot overwrite the newly selected list', async () => {
  const { ctx, requests } = harness();
  const stale = { dataset: { taskId: '2', taskFieldKey: 'task-list' }, value: '0', isConnected: false };
  assert.equal(await ctx.saveTaskTableInlineEdit(stale), false);
  assert.equal(requests.length, 0);
});

test('a read-only task field never sends a legacy list mutation',async()=>{
  const {ctx,requests,permissions}=harness();
  permissions.clear();
  assert.equal(await ctx.saveTaskTableInlineEdit({dataset:{taskId:'2',taskFieldKey:'task-list'},value:'7',isConnected:true}),false);
  assert.equal(requests.length,0);
  assert.equal(ctx.state.tasks[1].task_list_id,0);
  assert.equal(ctx.taskTableInlineEdit.taskID,2);
});
