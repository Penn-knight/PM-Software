import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { filterByGroupCompletion, workItemNavigationCounts, renderWorkItemNavigationCounts } from '../work-item-navigation-counts.js';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const extract = name => source.slice(source.indexOf(`function ${name}(`)).split('\nfunction ')[0];
const group = { id: 7, project_id: 3, task_list_id: 2, bug_list_id: 2, name: '已关闭' };
const state = { taskGroups: [group], bugGroups: [group], taskStatusScope: 'all' };
const context = vm.createContext({ state, filterByGroupCompletion });
vm.runInContext(`${extract('filterTasksByStatusScope')}\n${extract('filterBugsByStatusScope')}`, context);

test('completion lookup preserves the first scoped match and only reads each group once', () => {
  for (const kind of ['task', 'bug']) {
    const listKey = kind + '_list_id', groupKey = kind + '_group_id';
    let reads = 0;
    const groups = [
      {id: 9, project_id: 2, [listKey]: 1, name: '进行中'},
      {id: 9, project_id: 1, [listKey]: 2, name: '进行中'},
      {id: '9', project_id: '1', [listKey]: 1, get name() { reads++; return '已完成'; }},
      {id: 9, project_id: 1, [listKey]: 1, name: '进行中'},
      {id: 9, project_id: 1, name: '已完成'},
    ];
    const items = Array.from({length: 200}, (_, i) => ({id: i+1, project_id: 1, [listKey]: '1', [groupKey]: 9, status: 'new'}));
    const missingList = {id: 201, project_id: 1, [groupKey]: 9, status: 'new'};
    assert.deepEqual(filterByGroupCompletion([...items, missingList], groups, kind, 'completed'), items);
    assert.equal(reads, 1);
  }
});

for (const kind of ['task', 'bug']) {
  test(`${kind} sidebar counts follow default navigation, project, account and group completion`, () => {
    const items = [
      { id: 1, project_id: 3, assignee_id: 4, created_by: 4, follower_ids: [4], status: 'new' },
      { id: 2, project_id: 3, assignee_id: 4, created_by: 4, follower_ids: [4], status: 'new', [`${kind}_list_id`]: 2, [`${kind}_group_id`]: 7 },
      { id: 3, project_id: 3, assignee_id: 9, created_by: 9, status: 'new' },
      { id: 4, project_id: 8, assignee_id: 4, created_by: 4, status: 'new' },
      { id: 5, project_id: 3, status: 'new', deleted_at: '2026-11-04' },
      { id: 6, project_id: 3, status: 'new' },
    ];
    const options = { kind, items, projectID: 3, userID: 4, deletedIDs: new Set([6]),
      activityLogs: [{ project_id: 3, target_type: kind, target_id: 3, action: 'assignee_changed', actor_id: 4, old_value: '0', new_value: '9' }],
      unreadActivityCount: 2,
      filterByStatus: kind === 'task' ? context.filterTasksByStatusScope : context.filterBugsByStatusScope };
    assert.deepEqual(workItemNavigationCounts(options), { responsible: 1, following: 1, all: 3, created: 1, assigned: 1, completed: 1, activity: 2 });
    assert.equal(state.taskStatusScope, 'all', 'counting does not mutate the open table scope');
    assert.equal(workItemNavigationCounts({ ...options, userID: 9 }).responsible, 1);
    assert.ok(Object.values(workItemNavigationCounts({ ...options, userID: 0 })).every(n => n === 0));
    const changed = items.filter(item => item.id !== 1).map(item => item.id === 3 ? { ...item, status: 'closed' } : item);
    assert.equal(workItemNavigationCounts({ ...options, items: changed }).completed, 2);
    assert.equal(workItemNavigationCounts({ ...options, items: changed }).responsible, 0);
  });
}

test('sidebar count updates reuse one node and preserve captions and accessible quantities', () => {
  for (const kind of ['task', 'bug']) {
    const children = [];
    const button = { dataset: { [kind === 'task' ? 'taskCenterFilter' : 'bugCenterFilter']: 'all' },
      get textContent() { return `全部${kind === 'task' ? '任务' : '缺陷'}${children.map(n => n.textContent).join('')}`; },
      querySelector: () => children[0], append: node => children.push(node),
      ownerDocument: { createElement: () => ({ setAttribute(name, value) { this[name] = value; } }) } };
    const caption = button.textContent;
    renderWorkItemNavigationCounts([button], kind, { all: 12 });
    renderWorkItemNavigationCounts([button], kind, { all: 0 });
    assert.equal(children.length, 1);
    assert.equal(button.dataset.navigationLabel, caption);
    assert.equal(children[0].textContent, '0');
    assert.equal(children[0]['aria-label'], '0项');
  }
});

test('activity badge disappears at zero and reappears for unread updates in both centers', () => {
  for (const kind of ['task', 'bug']) {
    const node = { setAttribute(name, value) { this[name] = value; } };
    const button = { dataset: { [kind === 'task' ? 'taskCenterFilter' : 'bugCenterFilter']: 'activity' },
      textContent: '动态', querySelector: () => node };
    for (const count of [3, 0, 2, 0]) {
      renderWorkItemNavigationCounts([button], kind, { activity: count });
      assert.equal(node.hidden, count === 0);
      assert.equal(node.textContent, count === 0 ? '' : String(count));
      assert.equal(node['aria-label'], `${count}条未读动态`);
      assert.equal(button.dataset.navigationLabel, '动态');
    }
  }
});
