// Shared by the workspace, invitation page and Office viewer before their first paint.
// Light-mode only: always enforces light appearance and clears any legacy dark preference.
(() => {
  let accountId;

  function storedUserId() {
    try {
      return localStorage.getItem('token') ? JSON.parse(localStorage.getItem('user'))?.id ?? null : null;
    } catch { return null; }
  }

  function clearLegacyPreference() {
    try {
      localStorage.removeItem('account-appearance:' + (accountId ?? 'guest'));
      localStorage.removeItem('account-appearance:guest');
    } catch { /* Ignore storage restrictions. */ }
  }

  function apply() {
    const root = document.documentElement;
    root.classList.remove('appearance-changing');
    root.dataset.appearance = 'light';
    root.style.colorScheme = 'light';
    if (document.body) {
      document.body.dataset.appearance = 'light';
      // Older layout selectors use the presence of this attribute on signed-in screens.
      if (accountId != null) document.body.dataset.accountTheme = 'system';
      else delete document.body.dataset.accountTheme;
    }
    window.dispatchEvent(new Event('appearancechange'));
  }

  function restore(userId) {
    const id = userId == null ? null : String(userId);
    if (id === accountId) return;
    accountId = id;
    clearLegacyPreference();
    apply();
  }

  function set() {
    clearLegacyPreference();
    apply();
  }

  window.appAppearance = { apply, restore, set, get preference() { return 'light'; } };
  restore(storedUserId());
  document.addEventListener('DOMContentLoaded', () => apply(), { once: true });
})();
