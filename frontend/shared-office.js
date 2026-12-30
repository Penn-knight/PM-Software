import {dismissDocumentOffice, openDocumentOffice} from './document-office.js?v=68';
import {installDateInputPanels} from './global-date-panel.js?v=20261230-perf-v39';
import {mergeSessionRefresh, mountSessionActivity, sameSession, sessionExpired} from './session-activity.js?v=2';

installDateInputPanels();
const token = location.hash.slice(1);
const target = new URLSearchParams(location.search);
const message = document.querySelector('[role=status]');
const form = document.querySelector('form');
const field = form.elements.password;
let password = '';
const session = localStorage.getItem('token');
let rejectedBearer;

function currentBearer() {
  const stored = localStorage.getItem('token');
  return sameSession(session, stored) ? stored : '';
}

function expiredSessionError() {
  return Object.assign(new Error('登录已过期，请重新登录。'), {status:401, code:'session_expired'});
}

function canUseSession(bearer) {
  return !session || Boolean(bearer && bearer !== rejectedBearer && !sessionExpired(bearer));
}

function requestBearer() {
  const bearer = currentBearer();
  if (!canUseSession(bearer)) throw expiredSessionError();
  return bearer;
}

function rejectSession(bearer) {
  if (bearer && bearer === currentBearer()) {
    rejectedBearer = bearer;
    syncSession();
  }
}

async function renewSession(original) {
  try {
    const response = await fetch('/api/v1/auth/refresh', {
      method:'POST', cache:'no-store', headers:{Authorization:'Bearer ' + original, 'X-Session-Activity':'1'}
    });
    if (response.status === 401) return rejectSession(original);
    if (!response.ok) return;
    const {token:renewed} = await response.json();
    const stored = currentBearer();
    const next = mergeSessionRefresh(original, stored, renewed);
    if (next && next !== stored) localStorage.setItem('token', next);
  } catch {
    // A temporary connection failure can be retried by the next interaction.
  }
}

function signInAfterExpiry() {
  dismissDocumentOffice({clearDrafts:true});
  const bearer = currentBearer();
  if (bearer && (sessionExpired(bearer) || bearer === rejectedBearer)) {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('userAvatarDataURL');
  }
  signIn(true);
}

const syncSession = mountSessionActivity({
  session:() => session, bearer:currentBearer, isRejected:bearer => bearer === rejectedBearer,
  renew:renewSession, onExpiredInteraction:signInAfterExpiry, notice:document.getElementById('sessionExpiredNotice')
});

function workspaceURL() {
  const url = new URL('/', location.origin);
  for (const key of ['block', 'sheet', 'range']) {
    if (target.has(key)) url.searchParams.set(key, target.get(key));
  }
  return url;
}

function signIn(editing = false) {
  const url = workspaceURL();
  url.hash = (editing ? 'document-link-edit=' : 'document-link=') + token;
  location.replace(url.href);
}

async function sharedRequest(route, options = {}, blob = false) {
  const headers = {'X-Document-Link':token};
  const bearer = requestBearer();
  if (bearer) headers.Authorization = 'Bearer ' + bearer;
  if (password) headers['X-Document-Password'] = btoa(String.fromCharCode(...new TextEncoder().encode(password)));
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/v1/shared-sheets/' + route, {
    ...options, cache:'no-store', headers,
    body:options.body ? JSON.stringify(options.body) : undefined
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 && bearer && body.code !== 'invitation_required') {
      const stored = currentBearer();
      if (stored && stored !== bearer && (!options.method || options.method === 'GET')) return sharedRequest(route, options, blob);
      rejectSession(bearer);
      throw expiredSessionError();
    }
    throw Object.assign(new Error(body.error || '无法读取分享链接'), {status:response.status, code:body.code});
  }
  if (blob) return response.blob();
  const body = await response.json();
  body.loginToEdit = response.headers.get('X-Document-Login-To-Edit') === 'true';
  return body;
}

function download(blob, name) {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

function setStatus(text, error = false) {
  message.toggleAttribute('data-error', error);
  message.textContent = text;
}

function promptForPassword() {
  setStatus(password ? '分享密码不正确，请重试。' : '请输入分享密码以打开文件。', Boolean(password));
  form.hidden = false;
  field.focus();
  field.select();
}

async function openInvitedLink() {
  const bearer = requestBearer();
  if (!bearer) return signIn();
  const result = await fetch('/api/v1/shared-sheets/resolve', {
    method:'POST', cache:'no-store',
    headers:{'Content-Type':'application/json', Authorization:'Bearer ' + bearer},
    body:JSON.stringify({token, password})
  });
  if (result.status === 401) {
    rejectSession(bearer);
    throw expiredSessionError();
  }
  const body = await result.json();
  if (body.code === 'link_password_required') return promptForPassword();
  if (!result.ok) throw new Error(body.error || '文件不存在或无访问权限');
  const url = workspaceURL();
  url.searchParams.set('documentProject', String(body.project_id));
  url.searchParams.set('document', String(body.document_id));
  url.searchParams.set('openFile', '1');
  location.replace(url.href);
}

function showLoginToEdit() {
  const actions = document.querySelector('#documentOfficeEditor .office-actions');
  if (!actions || actions.querySelector('[data-login-to-edit]')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'primary-button';
  button.dataset.loginToEdit = '';
  button.textContent = '登录后编辑';
  button.onclick = () => signIn(true);
  actions.prepend(button);
}

async function open() {
  form.hidden = true;
  try {
    let first;
    try {
      first = await sharedRequest('editor');
    } catch (error) {
      if (error.code === 'session_expired') return;
      if (error.code === 'link_password_required') return promptForPassword();
      if (error.status === 401 || error.status === 404) return await openInvitedLink();
      throw error;
    }
    const file = first.attachment;
    const loginToEdit = first.loginToEdit;
    const endpoint = '/api/v1/projects/' + file.project_id + '/documents/' + file.id + '/editor';
    const request = (path, options = {}) => {
      const url = new URL(path, location.origin);
      if (url.origin !== location.origin || url.pathname !== endpoint) throw new Error('此操作需要文件协作者权限');
      if (first && !url.search && (!options.method || options.method === 'GET')) {
        const initial = first;
        first = null;
        return Promise.resolve(initial);
      }
      return sharedRequest('editor' + url.search, options);
    };
    let user;
    try { user = session && JSON.parse(localStorage.getItem('user')); } catch {}
    setStatus(file.file_name);
    document.title = file.file_name;
    await openDocumentOffice({
      attachment:file, projectID:file.project_id, accountID:user?.id || 0, author:user?.display_name || '链接访客', guest:true,
      current:() => canUseSession(currentBearer()), request, readFile:() => sharedRequest('file', {}, true),
      refresh:() => {}, preview:() => location.reload(), shareURL:location.href, download,
      initialSelection:{block:target.get('block'), sheetId:target.get('sheet'), range:target.get('range')}
    });
    if (loginToEdit) showLoginToEdit();
  } catch (error) {
    if (error.code !== 'session_expired') setStatus(error.message || '无法打开分享文件', true);
  }
}

form.onsubmit = event => {
  event.preventDefault();
  password = field.value;
  void open();
};
if (session && sessionExpired(currentBearer())) signInAfterExpiry();
else if (/^[a-f0-9]{64}$/.test(token)) void open();
else setStatus('分享链接无效', true);
