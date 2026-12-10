import test from 'node:test';
import assert from 'node:assert/strict';
import { sortWorkItemsByStatus } from '../work-item-status-sort.js';

for (const target of ['task', 'bug']) {
  const listKey = `${target}_list_id`, groupKey = `${target}_group_id`;
  const names = ['❓待开始', '🥇进行中', '✅已解决', '⏰延期中', '📴已关闭'];
  const groups = names.map((name, index) => ({ id: index + 1, project_id: 1, [listKey]: 10, name }));
  const item = (id, groupID, status = 'new') => ({ id, project_id: 1, [listKey]: 10, [groupKey]: groupID, status });

  test(`${target}: group status overrides stale raw status, stable and non-mutating`, () => {
    const items = [item(1, 5), item(2, 3), item(3, 1, 'closed'), item(4, 4), item(5, 2), item(6, 1)];
    const before = structuredClone(items);
    assert.deepEqual(sortWorkItemsByStatus(items, groups, target).map(row => row.id), [3, 6, 5, 2, 4, 1]);
    assert.deepEqual(items, before);
  });

  test(`${target}: status transitions and renamed groups reorder immediately`, () => {
    const items = [item(1, 1), item(2, 2), item(3, 3)];
    items[0][groupKey] = 5;
    assert.deepEqual(sortWorkItemsByStatus(items, groups, target).map(row => row.id), [2, 3, 1]);
    const renamed = groups.map(group => group.id === 3 ? { ...group, name: '待开始' } : group);
    assert.deepEqual(sortWorkItemsByStatus(items, renamed, target).map(row => row.id), [3, 2, 1]);
  });

  test(`${target}: scopes group identities to project and list; legacy and custom states remain visible`, () => {
    const items = [item(1, 99, 'closed'), item(2, 99, 'deferred'), item(3, 99, 'fixed'),
      item(4, 99, 'in_progress'), item(5, 99, 'new'), item(6, 99, 'legacy-custom'), item(7, 6)];
    const scopedGroups = [...groups, { id: 99, project_id: 2, [listKey]: 10, name: '待开始' },
      { id: 99, project_id: 1, [listKey]: 20, name: '待开始' },
      { id: 6, project_id: 1, [listKey]: 10, name: '等待复核' }];
    assert.deepEqual(sortWorkItemsByStatus(items, scopedGroups, target).map(row => row.id), [5, 4, 7, 3, 2, 6, 1]);
    assert.deepEqual(sortWorkItemsByStatus([], scopedGroups, target), []);
  });
}
