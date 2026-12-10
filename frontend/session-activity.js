// The browser uses these claims to schedule its UI. The server verifies expiry
// and signs every renewal.
const payloads = new Map();
export function sessionClaims(token) {
  if (!token) return null;
  if (!payloads.has(token)) {
    let claims = null;
    try {
      const payload = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
      claims = JSON.parse(atob(payload));
    } catch { /* The authentication endpoint also handles legacy credentials. */ }
    if (payloads.size >= 4) payloads.clear();
    payloads.set(token, claims);
  }
  return payloads.get(token);
}

export function sameSession(first, second) {
  if (first === second) return true;
  const id = sessionClaims(first)?.session_id;
  return Boolean(id && id === sessionClaims(second)?.session_id);
}

export function sessionExpired(token, now = Date.now()) {
  const expiry = sessionClaims(token)?.expires_at;
  return Number.isFinite(expiry) && now >= expiry * 1000;
}

export function mergeSessionRefresh(original, stored, renewed) {
  if (!stored || !renewed || !sameSession(original, stored) || !sameSession(original, renewed)) return '';
  const current = sessionClaims(stored);
  const next = sessionClaims(renewed);
  if (current?.username !== next?.username) {
    // A renewal requested before an account rename must not restore the old name.
    if (current?.username !== sessionClaims(original)?.username) return '';
  } else if (current?.expires_at > next?.expires_at) return stored;
  return renewed;
}

const renewalWindow = 30 * 60 * 1000;

export function mountSessionActivity({session, bearer, isRejected = () => false, renew, onExpiredInteraction, notice}) {
  let deadlineTimer;
  let renewing;

  function expired(token) {
    return !token || isRejected(token) || sessionExpired(token);
  }

  function sync() {
    clearTimeout(deadlineTimer);
    const token = bearer();
    const needsLogin = Boolean(session()) && expired(token);
    notice.hidden = !needsLogin;
    if (needsLogin) {
      notice.showPopover?.();
    } else {
      notice.hidePopover?.();
      const expiry = sessionClaims(token)?.expires_at;
      if (session() && Number.isFinite(expiry)) {
        deadlineTimer = setTimeout(sync, Math.max(0, expiry * 1000 - Date.now()));
      }
    }
  }

  async function interact(event) {
    if (!event.isTrusted || !session()) return;
    const token = bearer();
    if (expired(token)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      onExpiredInteraction(token);
      return;
    }
    const claims = sessionClaims(token);
    if (!claims?.session_id || renewing === token) return;
    // Older credentials migrate on their first activity while still valid.
    if (!claims.absolute_expiry && claims.expires_at * 1000 - Date.now() > renewalWindow) return;
    renewing = token;
    try {
      await renew(token);
    } finally {
      if (renewing === token) renewing = null;
      sync();
    }
  }

  for (const type of ['pointerdown', 'keydown', 'click', 'input', 'submit', 'wheel']) {
    window.addEventListener(type, interact, {capture: true, passive: false});
  }
  window.addEventListener('storage', event => {
    if (event.key === 'token' || event.key === null) sync();
  });
  window.addEventListener('pageshow', sync);
  window.addEventListener('focus', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
  return sync;
}
