const prefix = 'project-dashboard-snapshot:';
const fields = ['tasks', 'bugs', 'test_cases', 'activity_logs', 'task_groups', 'bug_groups'];
const key = (userID, projectID) => Number(userID) > 0 && Number(projectID) > 0 ? `${prefix}${Number(userID)}:${Number(projectID)}:v1` : '';

export function readDashboardSnapshot(storage, userID, projectID, now = Date.now()) {
  try {
    const snapshot = JSON.parse(storage.getItem(key(userID, projectID)) || 'null');
    if (!snapshot || snapshot.userID !== Number(userID) || snapshot.projectID !== Number(projectID)
      || !Number.isFinite(snapshot.savedAt) || now < snapshot.savedAt || now - snapshot.savedAt > 5 * 60 * 1000
      || !fields.every(field => Array.isArray(snapshot.data?.[field]))) return null;
    return snapshot.data;
  } catch { return null; }
}

export function saveDashboardSnapshot(storage, userID, projectID, data, now = Date.now()) {
  const storageKey = key(userID, projectID);
  if (!storageKey) return;
  try {
    storage.setItem(storageKey, JSON.stringify({userID:Number(userID), projectID:Number(projectID), savedAt:now,
      data:Object.fromEntries(fields.map(field => [field, Array.isArray(data[field]) ? data[field] : []]))}));
  } catch { /* Rendering and network refresh do not depend on storage availability. */ }
}

export function clearDashboardSnapshots(storage) {
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const name = storage.key(i);
      if (name?.startsWith(prefix)) storage.removeItem(name);
    }
  } catch { /* Storage can be disabled by the browser. */ }
}
