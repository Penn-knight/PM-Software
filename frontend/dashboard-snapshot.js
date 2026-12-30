const prefix = 'project-dashboard-snapshot:';
const fields = ['tasks', 'bugs', 'test_cases', 'activity_logs', 'task_groups', 'bug_groups'];
const todoFields = ['tasks', 'bugs', 'verify_bugs', 'test_cases', 'task_groups', 'bug_groups'];
const key = (userID, projectID) => Number(userID) > 0 && Number(projectID) > 0 ? `${prefix}${Number(userID)}:${Number(projectID)}:v1` : '';

export function readDashboardSnapshot(storage, userID, projectID, now = Date.now()) {
  return readSnapshot(storage, key(userID, projectID), userID, projectID, fields, now);
}

function readSnapshot(storage, storageKey, userID, projectID, requiredFields, now) {
  if (!storageKey) return null;
  try {
    const snapshot = JSON.parse(storage.getItem(storageKey) || 'null');
    if (snapshot?.caseVisibilityVersion !== 1 || snapshot.userID !== Number(userID) || snapshot.projectID !== Number(projectID)
      || !Number.isFinite(snapshot.savedAt) || now < snapshot.savedAt || now - snapshot.savedAt > 5 * 60 * 1000
      || !requiredFields.every(field => Array.isArray(snapshot.data?.[field]))) return null;
    return snapshot.data;
  } catch { return null; }
}

export function saveDashboardSnapshot(storage, userID, projectID, data, now = Date.now()) {
  saveSnapshot(storage, key(userID, projectID), userID, projectID, data, fields, now);
}

function saveSnapshot(storage, storageKey, userID, projectID, data, selectedFields, now) {
  if (!storageKey) return;
  writeSnapshot(storage, storageKey, userID, projectID,
    Object.fromEntries(selectedFields.map(field => [field, Array.isArray(data[field]) ? data[field] : []])), now);
}

function writeSnapshot(storage, storageKey, userID, projectID, data, now) {
  if (!storageKey) return;
  try {
    if (!data) storage.removeItem(storageKey);
    else storage.setItem(storageKey, JSON.stringify({caseVisibilityVersion:1, userID:Number(userID), projectID:Number(projectID), savedAt:now, data}));
  } catch { /* Rendering and network refresh do not depend on storage availability. */ }
}

export function hasReportData(report) {
  const summary = report?.summary || {};
  return [report?.total_work_items, report?.open_work_items, summary.tasks_total, summary.bugs_total,
    summary.test_cases_total, summary.work_log_minutes_total].some(value => Number(value) > 0)
    || Boolean(report?.sections?.some(section => section.items?.some(item => Number(item.count) > 0)));
}

export function readReportSnapshot(storage, userID, projectID, now = Date.now()) {
  const base = key(userID, projectID);
  const data = readSnapshot(storage, base && base + ':report', userID, projectID, ['sections'], now);
  return data && Number(data.project_id) === Number(projectID) ? data : null;
}

export function saveReportSnapshot(storage, userID, projectID, report, now = Date.now()) {
  const base = key(userID, projectID);
  if (!base) return;
  const data = Number(report?.project_id) === Number(projectID) && hasReportData(report) ? {
    project_id: report.project_id, resolved_fields: report.resolved_fields,
    total_work_items: report.total_work_items, open_work_items: report.open_work_items,
    pass_rate: report.pass_rate, summary: report.summary, sections: report.sections || [],
  } : null;
  writeSnapshot(storage, base + ':report', userID, projectID, data, now);
}

// Keep personal results separate from project totals. The same invalidation
// prefix clears both on writes, logout and revoked project access.
function todoKey(userID, projectID) {
  const base = key(userID, projectID);
  return base && base + ':todo';
}

export function readTodoSnapshot(storage, userID, projectID, now = Date.now()) {
  return readSnapshot(storage, todoKey(userID, projectID), userID, projectID, todoFields, now);
}

export function hasTodoRows(work) {
  return Boolean(work && [work.tasks, work.bugs, work.verify_bugs, work.test_cases].some(rows => rows?.length));
}

export function saveTodoSnapshot(storage, userID, projectID, work, now = Date.now()) {
  const storageKey = todoKey(userID, projectID);
  if (!storageKey) return;
  // An empty list is only shown after the server has confirmed it for this visit.
  if (!hasTodoRows(work)) {
    try { storage.removeItem(storageKey); } catch { /* Optional storage. */ }
    return;
  }
  // Older servers can return entire work items including rich text and files.
  const rows = {};
  for (const field of todoFields) {
    rows[field] = (work[field] || []).map(({id, project_id, title, status, priority, due_date, bug_code, case_code,
      task_list_id, task_group_id, bug_list_id, bug_group_id, name}) => ({
      id, project_id, title, status, priority, due_date, bug_code, case_code,
      task_list_id, task_group_id, bug_list_id, bug_group_id, name,
    }));
  }
  saveSnapshot(storage, storageKey, userID, projectID, rows, todoFields, now);
}

export function clearDashboardSnapshots(storage) {
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const name = storage.key(i);
      if (name?.startsWith(prefix)) storage.removeItem(name);
    }
  } catch { /* Storage can be disabled by the browser. */ }
}
