import { filterTasksByNavigation } from './task-navigation-filter.js?v=4';
import { filterBugsByNavigation } from './bug-navigation-filter.js?v=1';
import { groupStatusMeaning } from './task-group-status.js?v=5';

const relationshipFilters = ['responsible', 'following', 'created', 'assigned'];
const completedStatuses = {task: new Set(['done', 'closed']), bug: new Set(['done', 'verified', 'closed'])};

export function indexWorkItemGroups(groups, kind, valueForGroup) {
  const listKey = kind + '_list_id';
  const groupKey = kind + '_group_id';
  const index = new Map();
  for (const group of groups) {
    const project = Number(group.project_id), list = Number(group[listKey]), id = Number(group.id);
    if (Number.isNaN(project) || Number.isNaN(list) || Number.isNaN(id)) continue;
    const key = project + '/' + list + '/' + id;
    // The first matching group is authoritative, including in older snapshots.
    if (!index.has(key)) index.set(key, valueForGroup(group));
  }
  return item => index.get(Number(item.project_id) + '/' + Number(item[listKey]) + '/' + Number(item[groupKey]));
}

export function filterByGroupCompletion(items, groups, kind, scope) {
  if (!items.length || scope === 'all') return items;
  const completed = scope === 'completed';
  const statuses = completedStatuses[kind];
  if (!groups.length) return items.filter(item => statuses.has(item.status) === completed);
  const statusFor = indexWorkItemGroups(groups, kind, group => groupStatusMeaning(group.name));
  return items.filter(item => statuses.has(statusFor(item) ?? item.status) === completed);
}

// Sidebar totals describe each destination's default scope, not the open table's filters/page.
export function workItemNavigationCounts({ kind, items, projectID, userID, activityLogs = [],
  unreadActivityCount = 0, deletedIDs = new Set(), filterByStatus }) {
  const counts = Object.fromEntries([...relationshipFilters, 'all', 'completed', 'activity'].map(key => [key, 0]));
  if (!(Number(projectID) > 0) || !(Number(userID) > 0)) return counts;
  const currentItems = (items || []).filter(item => !item.deleted_at && !deletedIDs.has(Number(item.id)));
  const filterByNavigation = kind === 'task' ? filterTasksByNavigation : filterBugsByNavigation;
  const projectItems = filterByNavigation(currentItems, { filter: 'all', projectID, userID });
  const open = filterByStatus(projectItems, 'open');
  counts.all = projectItems.length;
  counts.completed = projectItems.length - open.length;
  for (const filter of relationshipFilters) {
    counts[filter] = filterByNavigation(open, { filter, projectID, userID, activityLogs }).length;
  }
  counts.activity = unreadActivityCount;
  return counts;
}

export function renderWorkItemNavigationCounts(buttons, kind, counts) {
  for (const button of buttons) {
    const filter = kind === 'task' ? button.dataset.taskCenterFilter : button.dataset.bugCenterFilter;
    if (!Object.hasOwn(counts, filter)) continue;
    // Preserve the caption before appending a number so page titles never include totals.
    button.dataset.navigationLabel ||= button.textContent.trim();
    let count = button.querySelector('.work-item-nav-count');
    if (!count) {
      count = button.ownerDocument.createElement('span');
      count.className = 'work-item-nav-count';
      button.append(count);
    }
    count.hidden = filter === 'activity' && counts[filter] === 0;
    count.textContent = count.hidden ? '' : String(counts[filter]);
    count.setAttribute('aria-label', `${counts[filter]}${filter === 'activity' ? '条未读动态' : '项'}`);
  }
}
