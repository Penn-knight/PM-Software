import { isProjectParticipant } from './project-switcher.js?v=5';

export function sameGrants(before, after) {
  if (before === after) return true;
  if (!before || !after) return false;
  const codes = Object.keys(before);
  return codes.length === Object.keys(after).length && codes.every(code => before[code] === after[code]);
}

// An administrator may already see a project before joining it. The switcher
// filters by actual participation, so matching visible IDs alone is insufficient.
function sameDirectory(before, after, actor) {
  return before.length === after.length && before.every((project, index) => {
    const next = after[index];
    return project.id === next.id && project.name === next.name
      && project.owner_id === next.owner_id
      && sameGrants(project.effective_permissions, next.effective_permissions)
      && isProjectParticipant(project, actor) === isProjectParticipant(next, actor);
  });
}

// Project activity only covers the selected project. Watch the authenticated
// account separately, including the period before it has any projects.
export function createProjectMembershipMonitor({ state, hasSession, isOpen, read, apply, syncAccess }) {
  let running = false;
  let timer;
  let request;
  let retryDelay = 0;
  let lastRead = 0;

  function schedule() {
    clearTimeout(timer);
    const waiting = !state.activeProjectId || isOpen();
    const interval = waiting ? 5000 : 10000;
    timer = setTimeout(check, Math.max(retryDelay, globalThis.document?.hidden ? interval * 2 : interval));
  }

  async function check() {
    if (!running || request) return;
    if (!state.user?.id || !state.token || !hasSession() || state.projectDirectoryPending
      || state.projectDirectoryLoading || Date.now() - lastRead < 1000) {
      schedule();
      return;
    }
    clearTimeout(timer);
    const { token, user, projectScope, projectContextRevision, projectDirectoryRevision, activeProjectId } = state;
    const actor = user.id;
    const permissionState = state.effectivePermissions;
    const membership = state.members;
    const controller = new AbortController();
    request = controller;
    lastRead = Date.now();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const result = await read(projectScope, controller.signal);
      if (controller.signal.aborted || controller !== request || token !== state.token || actor !== state.user?.id || !hasSession()
        || projectScope !== state.projectScope || projectDirectoryRevision !== state.projectDirectoryRevision
        || projectContextRevision !== state.projectContextRevision || activeProjectId !== state.activeProjectId
        || state.projectDirectoryPending || state.projectDirectoryLoading) return;
      if (Number(result?.permission_actor_id) !== Number(actor) || !Array.isArray(result.projects)) return;
      retryDelay = 0;
      // Only the existing access-loss handler should invalidate a live workspace.
      if (activeProjectId && !result.projects.some(project => project.id === activeProjectId)) return;
      // A newer foreground read or save owns the permissions in this case.
      if (state.effectivePermissions !== permissionState || state.members !== membership || state.permissionEditor?.busy) return;
      if (!sameDirectory(state.projects, result.projects, actor)) apply(result, projectScope);
      if (activeProjectId) syncAccess?.(result);
    } catch {
      // A network failure is not evidence of a change in access.
      if (request === controller) retryDelay = Math.min(60000, (retryDelay || 5000) * 2);
    } finally {
      clearTimeout(timeout);
      if (request === controller) {
        request = null;
        schedule();
      }
    }
  }

  function stop() {
    running = false;
    clearTimeout(timer);
    request?.abort();
    request = null;
    retryDelay = lastRead = 0;
  }

  function start() {
    stop();
    running = true;
    schedule();
  }

  return { start, stop, check };
}
