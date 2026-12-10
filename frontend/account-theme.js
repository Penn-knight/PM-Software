const appearance = window.appAppearance;

export function restoreAccountTheme(userId) {
  appearance?.restore(userId);
}

export function openAccountTheme(userId) {
  restoreAccountTheme(userId);
}
