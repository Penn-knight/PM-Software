// Inline keyword search matcher & per-project Saved Filter Views (localStorage-backed)

export function matchesWorkItemKeyword(item, query, { resolveUser = () => '', displayID = row => row?.id, resolveLabel = v => v, resolveSeverity = resolveLabel } = {}) {
  const q = String(query || '').trim().toLocaleLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const haystack = [
    displayID(item),
    item?.id,
    item?.bug_code,
    item?.title,
    item?.description,
    item?.type,
    resolveLabel(item?.status),
    resolveSeverity(item?.severity),
    resolveLabel(item?.priority),
    resolveUser(item?.assignee_id),
    resolveUser(item?.created_by),
  ]
    .filter(v => v !== undefined && v !== null && v !== '')
    .join(' ')
    .toLocaleLowerCase();
  return tokens.every(token => haystack.includes(token));
}

function storageKey(scope, projectID) {
  return `qforge-saved-views:${scope}:${Number(projectID) || 0}`;
}

export function loadSavedViews(scope, projectID, storage = globalThis.localStorage) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(storageKey(scope, projectID));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(v => v && typeof v.id === 'string' && typeof v.name === 'string') : [];
  } catch {
    return [];
  }
}

export function saveSavedView(scope, projectID, view, storage = globalThis.localStorage) {
  const list = loadSavedViews(scope, projectID, storage);
  const name = String(view?.name || '').trim();
  if (!name) return list;
  const next = {
    id: view.id || `sv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    statusScope: view.statusScope || 'all',
    conditions: Array.isArray(view.conditions) ? view.conditions : [],
    sortMode: view.sortMode || 'manual',
    groupMode: view.groupMode || 'none',
    query: String(view.query || ''),
  };
  const updated = [...list.filter(item => item.id !== next.id), next].slice(-12);
  try { storage?.setItem(storageKey(scope, projectID), JSON.stringify(updated)); } catch { /* ignore quota */ }
  return updated;
}

export function deleteSavedView(scope, projectID, id, storage = globalThis.localStorage) {
  const updated = loadSavedViews(scope, projectID, storage).filter(item => item.id !== id);
  try { storage?.setItem(storageKey(scope, projectID), JSON.stringify(updated)); } catch { /* ignore quota */ }
  return updated;
}
