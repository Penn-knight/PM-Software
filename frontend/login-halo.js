import { createDarkGoldHalo } from './dark-gold-halo.js?v=20261021-v1';

// Presentation only: app.js retains the existing authentication/session flow.
export function createLoginPresentation(screen) {
  const form = screen.querySelector('#loginForm');
  const username = form.elements.namedItem('username');
  const password = form.elements.namedItem('password');
  const remember = screen.querySelector('#halo-remember');
  const toggle = screen.querySelector('#halo-password-toggle');
  const notice = screen.querySelector('#halo-login-notice');
  const submit = screen.querySelector('#halo-submit');
  const motion = screen.querySelector('#halo-motion');
  const rememberKey = 'qforge-login-username';
  let halo = null;
  let active = false;
  let busy = false;
  let motionChoice = null;

  try {
    const saved = localStorage.getItem(rememberKey);
    if (saved) { username.value = saved; remember.checked = true; }
  } catch { /* Login remains available when browser storage is restricted. */ }

  function showNotice(message, kind = 'error') {
    notice.textContent = message;
    notice.dataset.kind = kind;
    notice.hidden = false;
  }
  function resetPassword() {
    password.value = '';
    password.type = 'password';
    toggle.setAttribute('aria-pressed', 'false');
    toggle.setAttribute('aria-label', '显示密码');
  }
  toggle.addEventListener('click', () => {
    const reveal = password.type === 'password';
    password.type = reveal ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(reveal));
    toggle.setAttribute('aria-label', reveal ? '隐藏密码' : '显示密码');
  });
  form.addEventListener('input', () => { notice.hidden = true; });
  remember.addEventListener('change', () => {
    if (!remember.checked) {
      try { localStorage.removeItem(rememberKey); } catch { /* Optional preference. */ }
    }
  });
  screen.querySelector('#halo-forgot').addEventListener('click', () => {
    showNotice('请联系企业管理员重置密码，然后使用新密码登录。', 'info');
  });
  function updateMotion({ playing, fallback }) {
    const label = fallback ? '静态背景' : playing ? '暂停背景动效' : '播放背景动效';
    motion.disabled = fallback;
    motion.setAttribute('aria-pressed', String(playing));
    motion.setAttribute('aria-label', label);
    motion.title = label;
  }
  screen.addEventListener('darkgoldhalochange', event => updateMotion(event.detail));
  motion.addEventListener('click', () => {
    if (!halo) return;
    motionChoice = !halo.playing;
    if (motionChoice) halo.play(); else halo.pause();
  });
  function destroyBackground() {
    halo?.destroy();
    halo = null;
  }
  function sync(show) {
    active = show;
    if (!show) { destroyBackground(); resetPassword(); return; }
    if (halo) return;
    halo = createDarkGoldHalo(screen, {
      autoplay: motionChoice !== false,
      fallbackImage: new URL('./assets/dark-gold-halo-1080.webp', import.meta.url).href,
    });
    if (motionChoice === true) halo.play();
    updateMotion({ playing: halo.playing, fallback: halo.fallback });
  }
  window.addEventListener('pagehide', destroyBackground);
  window.addEventListener('pageshow', () => { if (active) sync(true); });

  return {
    sync,
    get busy() { return busy; },
    setBusy(value) {
      busy = value;
      form.setAttribute('aria-busy', String(value));
      form.querySelectorAll('input,button').forEach(control => { control.disabled = value; });
      submit.querySelector('.halo-submit-text').textContent = value ? '正在登录' : '登录';
      submit.querySelector('.halo-spinner').hidden = !value;
      submit.querySelector('.halo-submit-arrow').hidden = value;
      if (value) notice.hidden = true;
    },
    showError: showNotice,
    signedIn() {
      try {
        if (remember.checked) localStorage.setItem(rememberKey, username.value.trim());
        else localStorage.removeItem(rememberKey);
      } catch { /* Optional username preference must never block sign-in. */ }
      resetPassword();
      notice.hidden = true;
    },
  };
}
