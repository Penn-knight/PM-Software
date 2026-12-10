const ids = value => (Array.isArray(value) ? value : String(value ?? '').split(/[,，\s]+/))
  .map(Number).filter(id => Number.isSafeInteger(id) && id > 0);

export function filterTasksByNavigation(tasks, { filter, userID, projectID, activityLogs = [] }) {
  const items = (Array.isArray(tasks) ? tasks : []).filter(task => Number(task.project_id) === Number(projectID));
  if (!['responsible', 'following', 'created', 'assigned', 'all'].includes(filter)) return items;
  const account = Number(userID);
  if (!Number.isSafeInteger(account) || account <= 0) return [];
  // Project access is enforced by the API; all includes records without a list.
  if (filter === 'all') return items;
  const assignments = new Set();
  if (filter === 'assigned') {
    for (const log of activityLogs) {
      if (Number(log.project_id) !== Number(projectID) || log.target_type !== 'task' || log.action !== 'assignee_changed') continue;
      if (String(log.old_value || '') === String(log.new_value || '')) continue;
      if (Number(log.actor_id) === account && Number(log.new_value) > 0) assignments.add(Number(log.target_id));
    }
  }
  return items.filter(task => {
    const assignees = ids(task.assignee_ids ?? task.assignee_id);
    if (filter === 'responsible') return assignees.includes(account);
    if (filter === 'following') return ids(task.follower_ids).includes(account);
    if (filter === 'created') return Number(task.created_by) === account;
    // Assignment history remains relevant after a later reassignment.
    if (assignments.has(Number(task.id))) return true;
    // Never infer the assigning person from creator, reporter or last editor.
    return assignees.length > 0 && Number(task.distributor_id || task.assigned_by) === account;
  });
}
