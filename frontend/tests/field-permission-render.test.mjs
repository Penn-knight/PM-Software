import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const functionSource = name => app.slice(app.indexOf('function ' + name + '(')).split('\n}')[0] + '\n}';

test('date controls resolve each list once per permission render and read current grants on click', () => {
  let idReads = 0;
  const tasks = Array.from({length: 5000}, (_, i) => ({
    get id() { idReads++; return i + 1; }, allowed: false,
  }));
  const state = {tasks, bugs: [{id: '5000', allowed: true}],
    taskDetail: {task: {id: 5000, allowed: true}, subtasks: [{id: 6000, allowed: true}]}};
  function control(type, id) {
    const attributes = new Map();
    return {dataset: {dateEntityType: type, dateEntityId: String(id), dateFieldKey: 'due_date'}, disabled: false,
      matches: () => true, hasAttribute: key => attributes.has(key), setAttribute: (k, v) => attributes.set(k, v)};
  }
  const taskControls = Array.from({length: 100}, (_, i) => control('task', 4901 + i));
  const subtask = control('task', 6000), bug = control('bug', 5000);
  const table = {querySelectorAll: () => [...taskControls, subtask, bug]};
  const document = {querySelectorAll: () => [table]};
  const env = vm.createContext({state, document, canEditWorkItemDates: item => !!item?.allowed, canEditFieldValues: () => true});
  vm.runInContext(['workItemDateControlPermission', 'syncFieldValuePermissions'].map(functionSource).join('\n'), env);
  env.syncFieldValuePermissions();
  assert.ok(idReads <= tasks.length);
  assert.ok(taskControls.every(field => field.disabled));
  assert.equal(bug.disabled, false, 'the same id in a different resource uses its own permission');
  assert.equal(subtask.disabled, false, 'details outside the loaded list still supply permissions');
  tasks.at(-1).allowed = true;
  assert.equal(env.workItemDateControlPermission(taskControls.at(-1)), true);
  tasks.at(-1).allowed = false;
  assert.equal(env.workItemDateControlPermission(taskControls.at(-1)), false);
});
