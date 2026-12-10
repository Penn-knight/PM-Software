import { activityItemsForScope } from './activity-feed.js?v=6';

// IDs are the feed's append-only cursor. Persist only the read cursor, never content.
export function createActivityUnreadTracker(getStorage) {
  const cursors = new Map();
  return function unread({ kind, projectID, userID, logs, opened = false, loaded = false }) {
    if (!['task', 'bug'].includes(kind) || !(Number(projectID) > 0) || !(Number(userID) > 0)) return 0;
    const key = `activity-read:v1:${Number(userID)}:${Number(projectID)}:${kind}`;
    if (!cursors.has(key)) {
      try {
        const stored = getStorage().getItem(key);
        const value = Number(stored);
        if (stored !== null && Number.isSafeInteger(value) && value >= 0) cursors.set(key, value);
      } catch { /* Storage may be unavailable; keep session read state in memory. */ }
    }
    const ids = new Set(activityItemsForScope(logs, kind, projectID)
      .map(log => Number(log.id)).filter(id => Number.isSafeInteger(id) && id > 0));
    let latest = cursors.get(key) ?? 0;
    for (const id of ids) latest = Math.max(latest, id);
    // Wait for an actual response before baselining: empty startup state is not a feed.
    if (opened && (loaded || ids.size > 0) || !cursors.has(key) && loaded) {
      if (cursors.get(key) !== latest) {
        cursors.set(key, latest);
        try { getStorage().setItem(key, String(latest)); } catch { /* Retain the in-memory cursor. */ }
      }
    }
    if (!cursors.has(key) || opened) return 0;
    let count = 0;
    for (const id of ids) if (id > cursors.get(key)) count++;
    return count;
  };
}
