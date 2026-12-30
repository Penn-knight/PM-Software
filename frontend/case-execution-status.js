const storageKey = (userID, projectID) => `case-execution-status:${Number(userID)}:${Number(projectID)}`;
export const isExecutionResult = value => value === 'passed' || value === 'failed';

export function readExecutionStatuses(userID, projectID) {
  try {
    const values = JSON.parse(localStorage.getItem(storageKey(userID, projectID)) || '{}');
    if (values && typeof values === 'object' && !Array.isArray(values)) {
      return Object.fromEntries(Object.entries(values).filter(([id, value]) => /^\d+$/.test(id) && isExecutionResult(value)));
    }
  } catch { /* New accounts and unavailable storage start with no result. */ }
  return {};
}

export function writeExecutionStatus(userID, projectID, id, value) {
  const values = readExecutionStatuses(userID, projectID);
  if (isExecutionResult(value)) values[id] = value;
  else delete values[id];
  localStorage.setItem(storageKey(userID, projectID), JSON.stringify(values));
}

export function clearExecutionStatuses(userID, projectID, ids) {
  const values = readExecutionStatuses(userID, projectID);
  for (const id of ids) delete values[id];
  localStorage.setItem(storageKey(userID, projectID), JSON.stringify(values));
}
