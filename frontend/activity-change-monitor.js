// One cancellable long poll for the visible center. The server holds idle reads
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
      onError(error);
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

export async function readActivityChanges(context, cursor, signal) {
  const query = new URLSearchParams({ kind: context.kind });
  if (cursor !== null) query.set('after_id', String(cursor));
  const response = await fetch(`/api/v1/projects/${context.projectID}/activity-changes?${query}`, {
    headers: { Authorization: `Bearer ${context.token}` }, signal, cache: 'no-store',
  });
  if (!response.ok) {
    const error = new Error(`动态更新连接失败（${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}
