// One cancellable long poll for the selected project. The server holds idle reads
// and answers after a write; no periodic full-history downloads are needed.
export function createActivityChangeMonitor({ read, refresh, onError = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let active = null;
  function stop() {
    if (!active) return;
    active.controller.abort();
    clearTimer(active.timer);
    active = null;
  }
  async function run(session) {
    try {
      while (active === session) {
        const result = await read(session.context, session.cursor, session.controller.signal);
        if (active !== session) return;
        if (!Number.isSafeInteger(result.latest_id) || result.latest_id < 0) throw new Error('无效的动态更新位置');
        if (session.cursor !== result.latest_id) {
          await refresh(session.context);
          if (active !== session) return;
        }
        session.cursor = result.latest_id;
        session.failures = 0;
      }
    } catch (error) {
      if (active !== session || session.controller.signal.aborted) return;
      onError(error, session.context);
      // Denied accounts must not keep reconnecting. A new login/project starts a new session.
      if ([401, 403].includes(error.status)) return;
      const delay = Math.min(15000, 1000 * 2 ** Math.min(session.failures++, 4));
      session.timer = setTimer(() => { if (active === session) void run(session); }, delay);
    }
  }
  return {
    sync(context) {
      if (active?.context.key === context?.key) return;
      stop();
      if (!context) return;
      const session = { context, controller: new AbortController(), cursor: null, failures: 0, timer: null };
      active = session;
      void run(session);
    },
    stop,
  };
}

// An idle HTTP/1.1 request occupies a connection for up to 25 seconds. Bound
// long polls across tabs so permission checks and writes always have room.
// A read without after_id returns the current cursor and checks access immediately.
export async function readActivityChanges(context, cursor, signal, locks = globalThis.navigator?.locks) {
  if (cursor === null) return fetchActivityCursor(context, null, signal);
  const hidden = globalThis.document?.hidden;
  if (locks?.request) {
    const slots = hidden ? ['background'] : ['foreground-1', 'foreground-2'];
    for (const slot of slots) {
      signal.throwIfAborted();
      const result = await locks.request('pm-activity-' + slot, {ifAvailable: true},
        lock => lock ? fetchActivityCursor(context, cursor, signal) : null);
      if (result !== null) return result;
    }
  } else if (!hidden) {
    return fetchActivityCursor(context, cursor, signal);
  }
  // Never queue behind another tab. A project switch must cancel this wait, too.
  signal.throwIfAborted();
  await new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, hidden ? 10000 : 3000);
    signal.addEventListener('abort', cancel, {once: true});
  });
  return fetchActivityCursor(context, null, signal);
}

async function fetchActivityCursor(context, cursor, signal) {
  const query = new URLSearchParams({ kind: context.kind });
  if (cursor !== null) query.set('after_id', String(cursor));
  const response = await fetch(`/api/v1/projects/${context.projectID}/activity-changes?${query}`, {
    headers: { Authorization: `Bearer ${context.token}` }, signal, cache: 'no-store',
  });
  if (!response.ok) {
    const error = new Error(`动态更新连接失败（${response.status}）`);
    error.status = response.status;
    if (response.status === 403) {
      try {
        if ((await response.json())?.error === 'project membership required') error.projectAccessLost = true;
      } catch { /* Keep non-membership errors on the normal error path. */ }
    }
    throw error;
  }
  return response.json();
}
