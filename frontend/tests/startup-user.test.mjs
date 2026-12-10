import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { readStoredUser, readStoredValue } from '../startup-cache.js';
import { sharedWorkItemPath, shareRegistrationPath } from '../share-auth.js';

test('invalid or unavailable user cache falls back to no cached user', () => {
  for (const raw of ['{broken', 'null', '[]', 'true', '42', '"user"', '']) {
    assert.equal(readStoredUser({getItem: () => raw}), null);
  }
  assert.equal(readStoredUser({getItem() { throw new Error('storage denied'); }}), null);
  assert.deepEqual(readStoredUser({getItem: () => '{"id":2,"username":"alice"}'}), {id: 2, username: 'alice'});
});

test('storage reads catch failures of the browser storage getter as well as getItem', () => {
  const denied = {};
  Object.defineProperty(denied, 'localStorage', {get() { throw new Error('storage getter denied'); }});
  assert.equal(readStoredValue(() => denied.localStorage, 'token'), null);
  assert.equal(readStoredUser(() => denied.localStorage), null);
  const entries = new Map([['token', 'session-token'], ['activeProjectId', '3']]);
  const storage = {getItem: key => entries.get(key) ?? null};
  assert.equal(readStoredValue(() => storage, 'token'), 'session-token');
  assert.equal(readStoredValue(storage, 'activeProjectId'), '3');
  assert.equal(readStoredValue(storage, 'missing'), null);
});

const appSource = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function sourceFunction(start, end) {
  const startIndex = appSource.indexOf(start);
  const endIndex = appSource.indexOf(end, startIndex);
  assert.ok(startIndex >= 0 && endIndex > startIndex, `Missing application function: ${start}`);
  return appSource.slice(startIndex, endIndex);
}

for (const failure of ['getter', 'getItem', 'setItem']) {
  test(`unauthenticated init and navigation display login when storage ${failure} throws`, async () => {
    const classes = new Set();
    const classList = {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
    };
    const loginPanel = {classList};
    const body = {dataset: {}, classList};
    const logs = [];
    let presented = false;
    const registerLink = {};
    const sandbox = {
      readStoredValue, readStoredUser,
      sharedWorkItemPath, shareRegistrationPath,
      location: {href: 'http://app.test/?task=41'},
      document: {body, getElementById: id => id === 'shareRegisterLink' ? registerLink : null},
      $: selector => selector === '#loginView' ? loginPanel : null,
      $$: selector => selector === '.view' ? [loginPanel] : [],
      elements: {pageTitle: {}, pageDescription: {}},
      pageMeta: {login: ['登录', '登录项目']},
      loginPresentation: {sync: show => { presented = show; }},
      writeLog: message => logs.push(message),
      api: () => assert.fail('No API request should run without a token'),
    };
    for (const name of [
      'syncBugColumnMenuFromHeaders', 'renderUser', 'loadNotificationSettings',
      'bindNotificationSettings', 'loadAdvancedNotificationSettings',
      'bindAdvancedNotificationSettings', 'bindProjectPickers', 'bindAIGenerationContextFields',
      'invalidateTaskDetailRequest', 'closeTaskDetailDrawer', 'invalidateBugAIStepsRequest',
      'resetBugListAttachmentPreviews', 'renderTaskCenterNavigation', 'renderBugCenterNavigation',
      'syncTestcaseReviewNavigation', 'initializeGlobalColumnResizers',
    ]) sandbox[name] = () => {};
    const storage = {
      getItem() { if (failure === 'getItem') throw new Error('read denied'); return null; },
      setItem() { throw new Error('write denied'); },
    };
    Object.defineProperty(sandbox, 'localStorage', {
      get() { if (failure === 'getter') throw new Error('storage getter denied'); return storage; },
    });
    vm.createContext(sandbox);
    // Execute the production state initializers and init/setView functions; UI
    // rendering dependencies are isolated so this check opens no service ports.
    const initializers = ['token', 'user', '_activeProjectId'].map(key => {
      const match = appSource.match(new RegExp(`^  ${key}: .+,$`, 'm'));
      assert.ok(match, `Missing state initializer: ${key}`);
      return match[0];
    });
    vm.runInContext(`const state = {${initializers.join('\n')}};\n`
      + sourceFunction('async function init() {', '\nfunction bindProjectPickers()')
      + sourceFunction('function setView(view) {', '\nfunction syncTestcaseReviewNavigation()'), sandbox);
    await vm.runInContext('init()', sandbox);
    assert.equal(vm.runInContext('state.token', sandbox), '');
    assert.equal(vm.runInContext('state.user', sandbox), null);
    assert.equal(vm.runInContext('state._activeProjectId', sandbox), 1);
    assert.equal(body.dataset.activeView, 'login');
    assert.equal(presented, true);
    assert.equal(classes.has('active'), true);
    assert.equal(classes.has('is-login'), true);
    assert.deepEqual(logs, ['请先登录']);
    assert.equal(registerLink.hidden, false);
    assert.equal(registerLink.href, '/join-enterprise.html?task=41');
  });
}
