// A short-lived feed cache is scoped to login, visible projects and writes.
// Outdated requests never replace a newer project's activity.
export function createActivityFeedLoader({ getKey, request, accept, now = Date.now }) {
  let entry;
  return function load({ maxAgeMs = 0, force = false } = {}) {
    const key = getKey();
    if (entry?.key === key) {
      if (entry.pending) return force ? entry.pending.then(() => load()) : entry.pending;
      if (!force && maxAgeMs > 0 && now() - entry.time < maxAgeMs) return Promise.resolve();
    }
    const current = { key, time: 0, pending: null };
    entry = current;
    const publish = value => {
      if (entry !== current || getKey() !== key) return;
      accept(value);
    };
    current.pending = Promise.resolve().then(() => request(publish)).then(value => {
      publish(value);
      current.time = now();
    }).catch(error => {
      if (entry === current) entry = undefined;
      throw error;
    }).finally(() => { current.pending = null; });
    return current.pending;
  };
}

// Publish each project's result as it arrives; a slow/failed project must not
// hide successful results or temporarily remove the other projects' history.
export async function readActivityProjects(projects, read, previous, publish) {
  const byProject = new Map(projects.map(id => [id, []]));
  for (const log of previous || []) byProject.get(Number(log.project_id))?.push(log);
  const errors = [];
  let latest = previous;
  await mapActivityProjects(projects, async id => {
    try {
      const result = await read(id);
      byProject.set(id, result.activity_logs || []);
      latest = [...byProject.values()].flat();
      publish(latest);
    } catch (error) { errors.push(error); }
  });
  if (errors.length) throw errors[0];
  return projects.length ? latest : [];
}

export async function mapActivityProjects(projects, read, concurrency = 4) {
  const results = new Array(projects.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, projects.length) }, async () => {
    while (next < projects.length) {
      const index = next++;
      results[index] = await read(projects[index]);
    }
  }));
  return results;
}

export function activityItemsForScope(logs, kind, projectID = 0) {
  const taskKinds = ['task', 'task_list', 'task_group', 'task_field', 'task_view'];
  return (Array.isArray(logs) ? logs : []).filter(log => (kind === 'task' ? taskKinds.includes(log?.target_type) : (kind === 'bug' ? ['bug','bug_list','bug_group'].includes(log?.target_type) : log?.target_type === kind))
    && (!projectID || Number(log.project_id) === Number(projectID)));
}

export function sortedActivityItems(logs, kind, projectID = 0) {
  return activityItemsForScope(logs, kind, projectID)
    .map(log => ({ ...log, _activityTimestamp: Date.parse(log.created_at || '') || 0 }))
    .sort((a, b) => b._activityTimestamp - a._activityTimestamp || Number(b.id || 0) - Number(a.id || 0));
}
