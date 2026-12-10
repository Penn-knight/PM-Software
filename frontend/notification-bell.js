export function classifyBellNotification(item) {
  const title = String(item?.title || '');
  const targetType = String(item?.target_type || '');
  if (title === '评论提到了你' || title.includes('提到')) return 'mention';
  if (targetType === 'task' && title === '任务指派') return 'task_assigned';
  if (targetType === 'bug' && (title === 'BUG 指派' || title === '缺陷指派')) return 'bug_assigned';
  if (targetType === 'test_case' && title === '用例指派') return 'case_assigned';
  return 'other';
}

export function isBellCountableNotification(item) {
  return classifyBellNotification(item) !== 'other';
}

const CASE_BATCH_WINDOW_MS = 5 * 60 * 1000;

function extractFallbackCaseLabel(content) {
  return String(content || '').replace(/^你被分配测试用例[：:]\s*/, '').trim();
}

export function collapseBellNotifications(notifications = [], resolveCaseFeature = null) {
  const list = Array.isArray(notifications) ? notifications : [];
  const result = [];
  const activeBatches = new Map(); // key -> { entry, minTimeMs, maxTimeMs }

  for (const item of list) {
    if (!item) continue;
    if (classifyBellNotification(item) !== 'case_assigned') {
      result.push(item);
      continue;
    }
    const resolved = typeof resolveCaseFeature === 'function' ? String(resolveCaseFeature(item) || '').trim() : '';
    const feature = resolved || extractFallbackCaseLabel(item.content) || '测试用例';
    const actorID = Number(item.actor_id || item.actor?.id || 0);
    const timeMs = item.created_at ? Date.parse(item.created_at) : NaN;
    const key = `${actorID}:${feature}`;
    const existing = activeBatches.get(key);
    const withinWindow = existing && (
      !Number.isFinite(timeMs)
      || !Number.isFinite(existing.minTimeMs)
      || (Math.abs(existing.minTimeMs - timeMs) <= CASE_BATCH_WINDOW_MS && Math.abs(existing.maxTimeMs - timeMs) <= CASE_BATCH_WINDOW_MS)
    );

    if (withinWindow) {
      const entry = existing.entry;
      entry._bellGroupedIDs.push(Number(item.id || 0));
      entry._bellCount += 1;
      if (!item.read_at) entry.read_at = null;
      if (Number(item.id || 0) > Number(entry.id || 0)) {
        entry.id = Number(item.id);
        if (item.created_at) entry.created_at = item.created_at;
      }
      entry.content = `你被分配测试用例：${feature}（共 ${entry._bellCount} 条）`;
      if (Number.isFinite(timeMs)) {
        existing.minTimeMs = Math.min(existing.minTimeMs, timeMs);
        existing.maxTimeMs = Math.max(existing.maxTimeMs, timeMs);
      }
      continue;
    }

    const entry = {
      ...item,
      content: `你被分配测试用例：${feature}`,
      _bellFeature: feature,
      _bellCount: 1,
      _bellGroupedIDs: [Number(item.id || 0)],
    };
    result.push(entry);
    activeBatches.set(key, { entry, minTimeMs: timeMs, maxTimeMs: timeMs });
  }

  return result;
}

export function computeBellUnreadCount(notifications = [], seenMaxID = 0, resolveCaseFeature = null) {
  const threshold = Number(seenMaxID || 0);
  const collapsed = collapseBellNotifications(notifications, resolveCaseFeature);
  let count = 0;
  for (const item of collapsed) {
    if (!item || item.read_at) continue;
    if (!isBellCountableNotification(item)) continue;
    const ids = Array.isArray(item._bellGroupedIDs) ? item._bellGroupedIDs : [Number(item.id || 0)];
    if (!ids.some(id => id > threshold)) continue;
    count += 1;
  }
  return count;
}

export function formatBellBadge(count) {
  const n = Number(count || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  return n > 99 ? '99+' : String(Math.floor(n));
}

export function filterBellNotifications(notifications = [], tab = 'all', resolveCaseFeature = null) {
  const list = collapseBellNotifications(notifications, resolveCaseFeature);
  if (tab === 'mentions') {
    return list.filter(item => classifyBellNotification(item) === 'mention');
  }
  if (tab === 'assigned') {
    return list.filter(item => {
      const kind = classifyBellNotification(item);
      return kind === 'task_assigned' || kind === 'bug_assigned' || kind === 'case_assigned';
    });
  }
  return list.filter(isBellCountableNotification);
}

export function bellNotificationKindMeta(item) {
  const kind = classifyBellNotification(item);
  if (kind === 'mention') return { label: '@我', tone: 'blue' };
  if (kind === 'task_assigned') return { label: '任务', tone: 'lime' };
  if (kind === 'bug_assigned') return { label: '缺陷', tone: 'red' };
  if (kind === 'case_assigned') return { label: '用例', tone: 'amber' };
  return { label: '通知', tone: 'gray' };
}
