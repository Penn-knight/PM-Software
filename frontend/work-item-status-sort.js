import { groupStatusMeaning } from './task-group-status.js?v=5';

// Aggregate views share workflow order; the owning group's name is authoritative.
const statusOrder = new Map([
  ['new', 0], ['assigned', 1], ['in_progress', 1], ['reopened', 1],
  ['fixed', 2], ['verified', 2], ['done', 2], ['ready_for_test', 2],
  ['deferred', 3], ['rejected', 4], ['closed', 5],
]);

export function workItemStatusLookup(groups, target) {
  const listKey = `${target}_list_id`;
  const groupKey = `${target}_group_id`;
  const key = (projectID, listID, groupID) => `${Number(projectID)}/${Number(listID)}/${Number(groupID)}`;
  const meanings = new Map((groups || []).map(group => [
    key(group.project_id, group[listKey], group.id), groupStatusMeaning(group.name),
  ]));
  return item => meanings.get(key(item.project_id, item[listKey], item[groupKey])) ?? item.status;
}

export function workItemStatusRank(groups, target) {
  const status = workItemStatusLookup(groups, target);
  // Unknown historical states remain visible, before closed items.
  return item => statusOrder.get(status(item)) ?? 4;
}

export function sortWorkItemsByStatus(items, groups, target) {
  const rank = workItemStatusRank(groups, target);
  return items.map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ item }) => item);
}
