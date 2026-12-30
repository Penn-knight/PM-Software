const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

// Keep the API read pending so assertions measure navigation independently of response speed.
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const origin = 'http://settings-navigation.test';
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    let viewer = user, token = 'fixture';
    const projects = [1, 2].map(id => ({ id, name: '项目' + id, owner_id: user.id }));
    let projectMembers = [], pendingPermissionWrite;
    const permissionData = { permissions: [{ code: 'task:create', name: '创建任务', module: 'task' }],
      editable_roles: ['member'], matrix: { version: 1, grants: { member: { 'task:create': false } } } };
    const pending = [];
    const requests = [];
    const server = Object.fromEntries(projects.map(({ id, name }) => [id, {
      ai_name: name, fields: { ai_name: name }, configured: { ai_key: true },
      options: { task_list_id: [{ id, name }] },
    }]));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'settings');
      localStorage.setItem('activeTab_settingsView', 'notification-message-settings');
    }, user);
    await page.route(origin + '/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/api/v1/auth/login') {
        viewer = { ...user, id: 2, username: 'second' };
        token = 'second-fixture';
        return route.fulfill({ json: { user: viewer, token } });
      }
      const match = pathname.match(/^\/api\/v1\/projects\/(\d+)\/api-settings$/);
      if (match) {
        const request = { id: Number(match[1]), method: route.request().method(), route };
        requests.push(request);
        pending.push(request);
        return;
      }
      if (pathname.endsWith('/permissions') && pathname.includes('/projects/')) {
        if (route.request().method() === 'PATCH') { pendingPermissionWrite = route; return; }
        return route.fulfill({ json: permissionData });
      }
      if (pathname === '/api/v1/projects/1/members') return route.fulfill({ json: { members: projectMembers, users: [viewer] } });
      if (pathname.startsWith('/api/')) {
        return route.fulfill({ json: { user: viewer, token, users: [viewer], projects, members: [], permissions: [],
          tasks: [], bugs: [], task_lists: [], bug_lists: [], modules: [], versions: [], field_configurations: [],
          notifications: [], test_cases: [], activity_logs: [] } });
      }
      return route.fulfill({ path: path.join(__dirname, '..', pathname === '/' ? 'index.html' : pathname) });
    });
    async function nextRequest(id = 1, method = 'GET') {
      const limit = Date.now() + 6000;
      while (!pending.length && Date.now() < limit) await new Promise(resolve => setTimeout(resolve, 10));
      const request = pending.shift();
      assert.ok(request, 'expected an API settings request');
      assert.equal(request.id, id);
      assert.equal(request.method, method);
      return request.route;
    }
    const form = page.locator('#projectAPISettings');
    const name = form.locator('[name=ai_name]');
    const key = form.locator('[name=ai_key]');
    const keyAction = form.locator('[name=ai_key] + button');
    const aiSave = page.locator('#saveAIServiceSettings');
    async function assertMasked(input) {
      assert.equal(await input.inputValue(), '', 'the mask must not be a credential value');
      assert.equal(await input.isEditable(), false);
      assert.equal(await input.getAttribute('placeholder'), '************');
    }
    const status = page.locator('#apiSettingsStatus');
    const open = tab => page.locator('[data-tab="' + tab + '"]').click();
    const apiTab = () => open('api-settings');
    const messageTab = () => open('notification-message-settings');
    async function emptyStructure() {
      assert(await form.isVisible(), 'field labels are visible during the initial read');
      assert.equal(await form.getAttribute('data-awaiting-settings'), '');
      assert.deepEqual(await form.locator('input:visible, select:visible, button:visible').evaluateAll(items => items.map(item => item.outerHTML)), []);
      assert.equal(await name.inputValue(), '');
    }
    const ready = () => page.waitForFunction(() => {
      const form = document.querySelector('#projectAPISettings');
      return !form.hidden && !form.querySelector('fieldset').disabled;
    });
    const switchProject = async id => {
      await page.locator('#globalProjectSwitcher').click();
      await page.locator('[data-switch-project="' + id + '"]').click();
    };

    await page.goto(origin);
    await page.locator('#desktopNotificationEnabled').waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(requests.length, 0);
    await apiTab();
    const initial = await nextRequest();
    const cold = await page.evaluate(() => {
      const panel = document.querySelector('[data-tab-panel="api-settings"]');
      const form = document.querySelector('#projectAPISettings');
      return { visibleLabels: [...panel.querySelectorAll('.api-setting-row > :first-child')].filter(el => el.getClientRects().length).length,
        textOnly: /正在读取/.test(panel.innerText) && !form.getClientRects().length };
    });
    console.log(JSON.stringify({browser: browser.version(), firstVisitWhileReading: cold}));
    assert(cold.visibleLabels > 0 && !cold.textOnly);
    await emptyStructure();
    await page.evaluate(() => {
      const api = document.querySelector('[data-tab="api-settings"]');
      const messages = document.querySelector('[data-tab="notification-message-settings"]');
      for (let i = 0; i < 10; i++) { messages.click(); api.click(); }
    });
    assert.match(await status.innerText(), /正在读取/);
    await initial.fulfill({ json: server[1] });
    await ready();
    assert.equal(requests.length, 1, 'ten switches reuse one outstanding settings read');

    // Keyboard navigation can complete the permission-checked read before activation.
    await messageTab();
    const countBeforeFocus = requests.length;
    const tab = page.locator('[data-tab="api-settings"]');
    await tab.focus();
    await (await nextRequest()).fulfill({ json: server[1] });
    await page.waitForLoadState('networkidle');
    assert(await form.isHidden(), 'focus does not change the visible tab');
    await tab.press('Enter');
    await ready();
    assert.equal(requests.length, countBeforeFocus + 1, 'activation consumes the prepared response');

    await assertMasked(key);
    assert.equal(await keyAction.innerText(), '清除');
    await keyAction.click();
    assert(await key.isEditable());
    assert.equal(await keyAction.innerText(), '撤销');
    await key.fill('unsaved');
    await keyAction.click();
    await assertMasked(key);
    assert(await aiSave.isDisabled());
    await keyAction.click();
    await key.fill('unsaved');
    await name.fill('  unsaved name  ');
    await messageTab();
    assert.equal(await key.inputValue(), '');
    const warm = await page.evaluate(() => {
      const option = document.querySelector('#projectAPISettings [name=task_list_id] option[value="1"]');
      window.originalSettingsOption = option;
      const start = performance.now();
      document.querySelector('[data-tab="api-settings"]').click();
      const form = document.querySelector('#projectAPISettings');
      return { ms: performance.now() - start, visible: !form.hidden, locked: form.elements.ai_name.matches(':disabled'),
        value: form.elements.ai_name.value, status: document.querySelector('#apiSettingsStatus').textContent };
    });
    assert.deepEqual([warm.visible, warm.locked, warm.value, warm.status], [true, true, '项目1', '']);
    await (await nextRequest()).fulfill({ json: server[1] });
    await ready();
    assert.equal(await page.evaluate(() => window.originalSettingsOption.isConnected), true, 'unchanged options keep their DOM');
    await messageTab();
    await apiTab();
    server[1].fields.ai_name = server[1].ai_name = '其他管理员的更新';
    await (await nextRequest()).fulfill({ json: server[1] });
    await ready();
    assert.equal(await name.inputValue(), server[1].ai_name);

    await assertMasked(key);
    // A browser extension filling a locked field must not change a stored key.
    await key.evaluate(input => { input.value = 'autofilled'; input.dispatchEvent(new Event('input', { bubbles:true })); });
    assert(await aiSave.isDisabled());
    await name.fill('已修改');
    await page.locator('#saveAIServiceSettings').click();
    const saving = await nextRequest(1, 'PATCH');
    assert.deepEqual(saving.request().postDataJSON(), { ai_name: '已修改' });
    await messageTab();
    await apiTab();
    assert.equal(await name.isDisabled(), true);
    server[1].fields.ai_name = server[1].ai_name = '已修改';
    await saving.fulfill({ json: server[1] });
    await ready();
    assert.equal(await name.inputValue(), '已修改');
    assert.equal(pending.length, 0, 'the PATCH response supplies the authoritative form');

    // Clearing unlocks a draft. Replacement and explicit removal each use a single PATCH.
    await assertMasked(key);
    await keyAction.click();
    await key.fill('fixture-replacement');
    assert.equal(pending.length, 0);
    await aiSave.click();
    const replacement = await nextRequest(1, 'PATCH');
    assert.deepEqual(replacement.request().postDataJSON(), {ai_key: 'fixture-replacement'});
    await replacement.fulfill({json:server[1]});
    await ready();
    await assertMasked(key);
    assert(await aiSave.isDisabled());
    await keyAction.click();
    await aiSave.click();
    const clearKey = await nextRequest(1, 'PATCH');
    assert.deepEqual(clearKey.request().postDataJSON(), {ai_key: ''});
    delete server[1].configured.ai_key;
    await clearKey.fulfill({json:server[1]});
    await ready();
    assert(await keyAction.isHidden());
    assert(await key.isEditable());
    assert.equal(await key.getAttribute('placeholder'), '输入 API Key');
    await key.fill('fixture-new');
    await aiSave.click();
    const newKey = await nextRequest(1, 'PATCH');
    assert.deepEqual(newKey.request().postDataJSON(), {ai_key:'fixture-new'});
    server[1].configured.ai_key = true;
    await newKey.fulfill({json:server[1]});
    await ready();
    await assertMasked(key);

    await messageTab();
    await apiTab();
    const stale = await nextRequest(1);
    await switchProject(2);
    const second = await nextRequest(2);
    await emptyStructure();
    await switchProject(1);
    await (await nextRequest(1)).fulfill({ status: 403, json: { error: '项目权限已更改' } });
    await status.getByText('项目权限已更改').waitFor();
    await stale.fulfill({ json: server[1] });
    await second.fulfill({ json: server[2] });
    assert.equal(await form.isHidden(), true);
    assert.equal(await name.inputValue(), '');
    await messageTab();
    await apiTab();
    assert.equal(await form.isHidden(), true, 'a failed authorization clears the previous snapshot');
    await (await nextRequest()).fulfill({ json: server[1] });
    await ready();

    // The signed-in account and project remain the same while membership data changes.
    await messageTab();
    projectMembers = [{ id: 42, project_id: 1, user_id: 1, role: 'developer' }];
    await page.evaluate(() => document.getElementById('loadMembersButton').click());
    await page.waitForFunction(() => document.querySelector('[data-member-role="42"]')?.value === 'developer');
    await apiTab();
    await emptyStructure();
    await (await nextRequest()).fulfill({ json: server[1] });
    await ready();
    assert.equal(await name.inputValue(), server[1].ai_name, 'the server determines current access');

    await open('permission-manage');
    await page.locator('[data-permission-role=member][data-permission-code="task:create"]').check();
    const writing = page.waitForRequest(req => req.method() === 'PATCH' && req.url().endsWith('/permissions'));
    await page.locator('[data-permission-save]').click();
    await writing;
    await apiTab();
    assert.equal(await form.isHidden(), true, 'a pending permission save invalidates the last confirmed form');
    assert.equal(pending.length, 0, 'revalidation starts after the permission save completes');
    await pendingPermissionWrite.fulfill({ json: permissionData });
    await (await nextRequest()).fulfill({ json: server[1] });
    await ready();

    // The three application bots share project choices, but have independent credentials and policies.
    const field = key => form.locator('[name="' + key + '"]');
    await field('intake_channel').selectOption('wecom_bot');
    await form.getByText('飞书群机器人', {exact:true}).click();
    await form.getByText('钉钉群机器人', {exact:true}).click();
    await field('fs_enabled').selectOption('1');
    await field('dt_enabled').selectOption('1');
    await field('fs_wake_mode').selectOption('keyword');
    await field('fs_wake_word').fill('项目助手');
    assert.equal(await field('dt_wake_word').isVisible(), false);
    await field('fs_app_secret').fill('fixture-feishu-secret');
    await field('fs_task_list_id').selectOption({label:'群内选择清单'});
    await field('fs_bug_list_id').selectOption({label:'群内选择清单'});
    await field('dt_task_list_id').selectOption('1');
    const callback = provider => origin + '/api/v1/group-bot/1/' + provider;
    assert.equal(await form.locator('#fsCallbackAddress').inputValue(), callback('feishu'));
    assert.equal(await form.locator('#dtCallbackAddress').inputValue(), callback('dingtalk'));
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable:true, value:{writeText:async value => { window.copiedBotAddress = value; }},
    }));
    await form.getByRole('button', {name:'复制钉钉回调地址'}).click();
    assert.equal(await page.evaluate(() => window.copiedBotAddress), callback('dingtalk'));
    await form.getByText('查看群指令示例').click();
    assert.equal(await form.getByText(/^新建缺陷 登录后白屏/).isVisible(),true);
    await page.locator('#saveProjectAPISettings').click();
    const bots = await nextRequest(1,'PATCH');
    const changed = bots.request().postDataJSON();
    assert.deepEqual(changed,{intake_channel:'wecom_bot',fs_enabled:'1',dt_enabled:'1',
      fs_wake_mode:'keyword',fs_wake_word:'项目助手',fs_app_secret:'fixture-feishu-secret',
      fs_task_list_id:'choose',fs_bug_list_id:'choose',dt_task_list_id:'1'});
    delete changed.fs_app_secret;
    Object.assign(server[1].fields,changed);
    server[1].configured.fs_app_secret = true;
    await bots.fulfill({json:server[1]});
    await ready();
    await assertMasked(field('fs_app_secret'));
    await form.locator('[name=fs_app_secret] + button').click();
    await field('fs_app_secret').fill('fixture-replacement-secret');
    await assertMasked(key);
    await page.locator('#saveProjectAPISettings').click();
    const replaceSecret = await nextRequest(1, 'PATCH');
    assert.deepEqual(replaceSecret.request().postDataJSON(), {fs_app_secret:'fixture-replacement-secret'});
    await replaceSecret.fulfill({json:server[1]});
    await ready();
    await assertMasked(field('fs_app_secret'));
    assert.equal(await field('fs_task_list_id').locator('option:checked').textContent(),'群内选择清单');
    assert.equal(await field('fs_bug_list_id').locator('option:checked').textContent(),'群内选择清单');
    // Existing projects default to webhooks. Switching modes must preserve stored callback credentials.
    const transport = field('fs_transport');
    const verification = field('fs_verification_token');
    assert.equal(await transport.inputValue(), 'webhook');
    assert(await verification.isVisible());
    await verification.fill('unsaved-webhook-token');
    await transport.selectOption('long_connection');
    assert(await verification.isHidden());
    assert(await field('fs_encrypt_key').isHidden());
    assert(await form.locator('#fsCallbackAddress').isHidden());
    assert(await field('fs_app_secret').isVisible());
    await page.locator('#saveProjectAPISettings').click();
    const longConnection = await nextRequest(1, 'PATCH');
    assert.deepEqual(longConnection.request().postDataJSON(), {fs_transport: 'long_connection'});
    server[1].fields.fs_transport = 'long_connection';
    await longConnection.fulfill({json: server[1]});
    await ready();
    assert.equal(await transport.inputValue(), 'long_connection');
    assert(await verification.isHidden());
    await transport.selectOption('webhook');
    assert(await form.locator('#fsCallbackAddress').isVisible());
    assert.equal(await verification.inputValue(), '');
    await field('intake_channel').selectOption('wechat_gateway');
    assert.equal(await form.locator('#gatewayCallbackAddress').inputValue(),callback('messages'));
    assert.equal(await field('dt_enabled').inputValue(),'1');

    // Access may be revoked after an authorized user has unlocked a credential.
    await keyAction.click();
    await key.fill('fixture-expired-access');
    await aiSave.click();
    const deniedWrite = await nextRequest(1, 'PATCH');
    await deniedWrite.fulfill({status:403, json:{error:'设置权限已收回'}});
    await status.getByText('设置权限已收回').waitFor();
    assert(await form.isHidden());
    assert.equal(await key.inputValue(), '');
    assert.equal(await key.getAttribute('placeholder'), '输入 API Key');
    assert(await keyAction.evaluate(button => button.hidden));
    assert(await aiSave.isDisabled());

    await messageTab();
    await apiTab();
    const firstAccount = await nextRequest();
    await page.locator('#userAvatarButton').click();
    await page.locator('#logoutButton').click();
    await page.locator('#halo-username').fill('second');
    await page.locator('#halo-password').fill('fixture-password');
    await page.locator('#halo-submit').click();
    await page.locator('#dashboardView.active').waitFor();
    await page.locator('.rail-item[data-view="settings"]').click();
    await apiTab();
    const secondAccount = await nextRequest();
    assert.equal(secondAccount.request().headers().authorization, 'Bearer second-fixture');
    await emptyStructure();
    await firstAccount.fulfill({ json: server[1] });
    await secondAccount.fulfill({ status: 403, json: { error: '没有访问权限' } });
    await status.getByText('没有访问权限').waitFor();
    assert.equal(await name.inputValue(), '');
    assert.equal(await form.locator('#dtCallbackAddress').inputValue(),'');
    assert.equal(await form.isHidden(), true);
    assert.deepEqual(errors, []);
    console.log('PASS API settings coalesced 10 rapid round trips into 1 GET. Warm form visible in ' +
      warm.ms.toFixed(1) + 'ms before the response. Save, external updates, project/account isolation and 403 recovery passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
