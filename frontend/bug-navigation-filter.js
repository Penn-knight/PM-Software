// Navigation relationships are independent of the toolbar's status/field filters.
export function filterBugsByNavigation(bugs, { filter, userID, projectID, activityLogs = [] }) {
  const project = Number(projectID);
  if (!Number.isSafeInteger(project) || project <= 0) return [];
  const items = (Array.isArray(bugs) ? bugs : []).filter(bug => Number(bug.project_id) === project);
  if (!['responsible', 'following', 'created', 'assigned'].includes(filter)) return items;
  const account = Number(userID);
  if (!Number.isSafeInteger(account) || account <= 0) return [];
  const assigned = new Set();
  if (filter === 'assigned') {
    for (const log of activityLogs) {
      if (Number(log.project_id) !== project || log.target_type !== 'bug' || log.action !== 'assignee_changed') continue;
      if (Number(log.actor_id) === account && Number(log.new_value) > 0
        && Number(log.old_value || 0) !== Number(log.new_value)) assigned.add(Number(log.target_id));
    }
  }
  return items.filter(bug => {
    if (filter === 'responsible') return Number(bug.assignee_id) === account;
    if (filter === 'following') return (bug.follower_ids || []).some(id => Number(id) === account);
    if (filter === 'created') return Number(bug.created_by) === account;
    // Keep real assignments even after a later reassignment; creator/editor is not the assigning user.
    return assigned.has(Number(bug.id));
  });
}
