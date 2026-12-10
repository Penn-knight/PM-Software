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
function harness(fail = false) {
  const parent = { id: 19, project_id: 3, assignee_id: 1 };
  const child = { id: 20, project_id: 3, parent_task_id: 19, assignee_id: 1 };
  const requests = [];
  const permissions = new Set(['field:update', 'task:assign']);
  const renders = [];
  const candidates = [{ id: 1, name: '原负责人' }, { id: 2, name: '新负责人' }];
  const ctx = vm.createContext({
    state: { activeProjectId:3, tasks: [parent, child], taskBoard: [], taskDetail: { task: parent, subtasks: [child] } },
    canProjectAction: (action,projectID=3) => Number(projectID)===3 && permissions.has(action),
    globalTaskAssigneeSaveSequences: new Map(),
    globalAssigneeCandidatesForProject: id => { assert.equal(id, 3); return candidates; },
    escapeAttribute: String,
    renderTaskDetailSubtaskAssignee: task => `<span class="task-detail-subtask-avatar">${task.assignee_id}</span>`,
    taskDetailAssigneeValue: () => '<span>父任务负责人</span>',
    api: async (url, options) => {
      requests.push({ url, options });
      if (fail) throw new Error('保存失败');
      return { task: { ...child, assignee_id: options.body.assignee_id } };
    },
    saveTaskCenterBootstrapCache() {}, syncGlobalAssigneeEntityTriggers() {}, writeLog() {},
    renderTasks: tasks => renders.push(tasks),
  });
  for (const name of ['canEditFieldValues', 'globalTaskAssigneeIdentityMarkup', 'renderGlobalTaskAssigneeTrigger', 'globalAssigneeTaskForTrigger', 'globalAssigneeTriggerContext', 'mergeTaskCenterTask', 'saveGlobalTaskAssignee']) {
    vm.runInContext(declaration(name), ctx);
  }
  const trigger = { dataset: { assigneeScope: 'task-detail-subtask', assigneeEntityType: 'task', assigneeEntityId: '20', assigneeProjectId: '3' } };
  return { ctx, trigger, requests, candidates, child, permissions, renders };
}

test('subtask avatar opens the shared picker and keeps its compact appearance', () => {
  const { ctx, child } = harness();
  const html = ctx.renderGlobalTaskAssigneeTrigger(child, 'task-detail-subtask');
  assert.match(html, /data-global-assignee-trigger/);
  assert.match(html, /task-detail-subtask-avatar-button/);
  assert.match(html, /task-detail-subtask-avatar/);
  assert.doesNotMatch(html, /data-task-detail-subtask-field-assignee/);
  assert.match(declaration('renderTaskDetailSubtaskComposer'), /renderGlobalTaskAssigneeTrigger\(subtask, "task-detail-subtask"\)/);
});

test('subtask shares parent candidates, supports unassignment, and saves only the child', async () => {
  const { ctx, trigger, requests, candidates, renders } = harness();
  let context = ctx.globalAssigneeTriggerContext(trigger);
  assert.ok(context);
  assert.equal(context.candidates, candidates);
  assert.equal(context.allowUnassigned, true);
  assert.equal(context.selectedID, 1);
  await context.onSelect(2);
  assert.equal(requests[0].url, '/api/v1/tasks/20/assignee');
  assert.equal(ctx.state.taskDetail.task.assignee_id, 1);
  assert.equal(ctx.state.taskDetail.subtasks[0].assignee_id, 2);
  assert.equal(ctx.state.tasks[1].assignee_id, 2);
  assert.equal(renders.at(-1)[1].assignee_id, 2);
  context = ctx.globalAssigneeTriggerContext(trigger);
  assert.equal(context.selectedID, 2);
  await context.onSelect(0);
  assert.equal(ctx.state.taskDetail.subtasks[0].assignee_id, 0);
  assert.equal(requests[1].options.body.assignee_id,0);
  assert.equal(ctx.state.taskDetail.task.assignee_id,1);
});

test('failed subtask assignee save retains its current assignee', async () => {
  const { ctx, trigger } = harness(true);
  const context = ctx.globalAssigneeTriggerContext(trigger);
  assert.ok(context);
  await assert.rejects(context.onSelect(2), /保存失败/);
  assert.equal(ctx.state.taskDetail.subtasks[0].assignee_id, 1);
});

test('assignment permission prevents opening a subtask picker and a read-only avatar has no editor trigger',()=>{
  const {ctx,trigger,permissions,requests,child}=harness();
  permissions.delete('task:assign');
  assert.equal(ctx.globalAssigneeTriggerContext(trigger),null);
  assert.equal(requests.length,0);
  permissions.delete('field:update');
  const html=ctx.renderGlobalTaskAssigneeTrigger(child,'task-detail-subtask');
  assert.match(html,/task-detail-subtask-avatar/);
  assert.doesNotMatch(html,/data-global-assignee-trigger|<button/);
});
