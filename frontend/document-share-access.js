import {copyShareLink} from './work-item-share.js?v=2';

const scopes = {off:'仅受邀成员可访问', public:'互联网获得链接的人'};
const roles = {reader:'可阅读', editor:'可编辑'};

function generatePassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const alphabet = letters + '23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (value, i) => {
    const chars = i === 0 ? letters : i === 1 ? '23456789' : alphabet;
    return chars[value % chars.length];
  }).join('');
}

export function documentLinkURL(shareURL, settings) {
  if (!shareURL || !settings?.token) return shareURL;
  const url = new URL(shareURL, location.href);
  const shared = new URL('/shared-office.html', url.origin);
  for (const key of ['block','sheet','range']) {
    if (url.searchParams.has(key)) shared.searchParams.set(key,url.searchParams.get(key));
  }
  shared.hash = settings.token;
  return shared.href;
}

export function mountShareAccess({dialog, link, linkPath, shareURL, request, canManage, signal, paragraph}) {
  const get = key => dialog.querySelector('[data-' + key + ']');
  const scope = get('scope'), role = get('role'), password = get('password'), secureLink = get('secure-link');
  const menu = get('access-menu'), form = get('password-form'), input = form.elements.password;
  const message = get('access-error');
  let state = {role:'off', has_password:false};
  let pending = false, ready = false, opener, passwordOpener;

  function closeMenu(restoreFocus = false) {
    if (!opener) return;
    const button = opener;
    opener = null;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (restoreFocus && !button.disabled) button.focus();
  }
  function closeForm() {
    form.hidden = true;
    input.value = '';
    form.querySelector('textarea')?.remove();
    input.setCustomValidity('');
    get('password-status').textContent = '';
    password.setAttribute('aria-expanded','false');
    secureLink.setAttribute('aria-expanded','false');
  }
  function render() {
    const isPublic = state.role in roles;
    const editable = canManage && ready && !pending;
    scope.textContent = isPublic ? scopes.public : scopes.off;
    scope.disabled = !editable;
    role.hidden = !isPublic;
    role.textContent = roles[state.role] || '';
    role.disabled = !editable;
    password.hidden = !canManage || !linkPath;
    password.disabled = !editable || !isPublic;
    password.textContent = state.has_password ? '密码设置' : '启用密码';
    get('scope-note').textContent = isPublic ? scopes.public + roles[state.role]
      : paragraph ? '链接定位到此段落，协作者权限适用于整份文档。' : '仅受邀成员可通过链接访问';
    link.value = documentLinkURL(shareURL, state);
    for (const button of dialog.querySelectorAll('.share-link-buttons button')) button.disabled = pending || (!!linkPath && !ready);
    secureLink.hidden = password.hidden;
    secureLink.disabled = password.disabled;
    for (const control of form.elements) control.disabled = pending;
  }
  async function sync(change) {
    if (pending || !linkPath || (change && (!canManage || !ready))) return;
    pending = true;
    message.textContent = '';
    get('reload-link').hidden = true;
    render();
    try {
      const options = change ? {method:'PUT', body:change} : {cache:'no-store'};
      const result = await request(linkPath, {...options,signal});
      if (signal.aborted) return;
      if (!result || !['off','reader','editor'].includes(result.role)) throw new Error('链接权限读取失败');
      state = result;
      ready = true;
      if (!state.has_password || state.role === 'off') closeForm();
      return true;
    } catch (error) {
      if (signal.aborted) return;
      message.textContent = /[\u3400-\u9fff]/.test(error?.message) ? error.message
        : change ? '链接权限未更新，请重试。' : '无法读取链接权限，请重试。';
      get('reload-link').hidden = !!change;
      if (!form.hidden) get('password-status').textContent = message.textContent;
    } finally {
      pending = false;
      if (!signal.aborted) render();
    }
  }
  function openMenu(button, choices, current, setValue) {
    const wasOpen = opener === button;
    closeMenu();
    closeForm();
    if (wasOpen) return;
    opener = button;
    button.setAttribute('aria-expanded','true');
    menu.setAttribute('aria-label',button === scope ? '链接分享范围' : '链接权限');
    menu.dataset.align = button === scope ? 'start' : 'end';
    menu.replaceChildren(...Object.entries(choices).map(([key, text]) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.setAttribute('role','menuitemradio');
      option.setAttribute('aria-checked',String(key === current));
      option.textContent = text;
      option.onclick = () => {
        closeMenu(true);
        if (key !== current) void sync({role:setValue(key)});
      };
      return option;
    }));
    menu.hidden = false;
    menu.querySelector('[aria-checked=true]')?.focus({preventScroll:true});
  }
  scope.onclick = () => openMenu(scope,scopes,state.role === 'off' ? 'off' : 'public',v => v === 'off' ? 'off' : 'reader');
  role.onclick = () => openMenu(role,roles,state.role,v => v);
  menu.onkeydown = event => {
    const buttons = [...menu.children], i = buttons.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();event.stopPropagation();closeMenu(true);
    } else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1 : (i+(event.key === 'ArrowDown' ? 1 : -1)+buttons.length)%buttons.length;
      buttons[next].focus();
    } else if (event.key === 'Tab') closeMenu(true);
  };
  dialog.addEventListener('pointerdown',event => {
    if (opener && !menu.contains(event.target) && !opener.contains(event.target)) closeMenu();
  });
  function presentPassword(editing) {
    form.querySelector('textarea')?.remove();
    form.hidden = false;
    for (const button of [password, secureLink]) button.setAttribute('aria-expanded', 'true');
    get('edit-password').hidden = editing;
    get('copy-password').hidden = editing || !state.password;
    get('generate-password').hidden = get('save-password').hidden = !editing;
    get('password-hint').hidden = !editing;
    input.readOnly = !editing;
    input.value = state.password || '';
    input.setCustomValidity('');
    get('password-status').textContent = '';
    (editing ? input : get('edit-password')).focus({preventScroll:true});
    if (editing) input.select();
  }
  async function copyPassword() {
    form.querySelector('textarea')?.remove();
    const field = document.createElement('textarea');
    field.readOnly = true;
    field.className = 'share-clipboard-input';
    field.setAttribute('aria-label', '链接与密码');
    field.value = link.value + '\n密码：' + state.password;
    form.append(field);
    try {
      await copyShareLink(field);
      get('password-status').textContent = '链接与密码已复制';
    } catch {
      get('password-status').textContent = '请手动复制下方的链接与密码。';
      field.className = ''; field.focus(); field.select();
      return;
    }
    field.remove();
  }
  function validatePassword() {
    const value = input.value;
    const categories = [/[a-z]/i, /[0-9]/, /[^a-z0-9]/i].filter(re => re.test(value)).length;
    input.setCustomValidity(/^[!-~]{8,18}$/.test(value) && categories >= 2 ? '' : get('password-hint').textContent);
  }
  async function savePassword(value) {
    if (!await sync({password:value}) || signal.aborted) return;
    if (!state.password) state.password = value;
    if (dialog.querySelector('[data-link]').hidden) return;
    presentPassword(false);
    await copyPassword();
  }
  async function openPassword(event) {
    closeMenu();
    passwordOpener = event.currentTarget;
    if (!form.hidden) {closeForm();return;}
    if (state.has_password) {
      presentPassword(!state.password);
      if (!state.password) get('password-status').textContent = '原密码无法显示。可设置新密码后复制链接与密码。';
    } else await savePassword(generatePassword());
  }
  password.onclick = secureLink.onclick = openPassword;
  input.oninput = validatePassword;
  get('edit-password').onclick = () => presentPassword(true);
  get('generate-password').onclick = () => {input.value = generatePassword();validatePassword();input.focus();input.select();};
  get('copy-password').onclick = () => void copyPassword();
  form.onsubmit = event => {
    event.preventDefault();
    if (input.readOnly) return;
    validatePassword();
    if (form.reportValidity()) void savePassword(input.value);
  };
  get('cancel-password').onclick = () => {closeForm();passwordOpener?.focus();};
  get('disable-password').onclick = () => void sync({password:''});
  get('reload-link').onclick = () => void sync();
  render();
  return {
    load: () => sync(),
    dismiss() {
      if (opener) {closeMenu(true);return true;}
      if (!form.hidden) {closeForm();passwordOpener?.focus();return true;}
      return false;
    },
    reset() {closeMenu();closeForm();}
  };
}
