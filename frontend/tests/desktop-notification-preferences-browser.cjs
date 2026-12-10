const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'http://notifications.test';
const projectID = 14;
const accounts = ['alice', 'bob'].map((username, i) => ({
  id: i + 1, username, name: username, company_role: 'admin', status: 'active',
}));

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    let viewer, token, session = 0;
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/api/v1/auth/login') {
        viewer = accounts.find(user => user.username === request.postDataJSON().username);
        assert.ok(viewer);
        const now = Math.floor(Date.now() / 1000);
        token = Buffer.from(JSON.stringify({
          user_id: viewer.id, session_id: 'auth-' + ++session, expires_at: now + 1800, absolute_expiry: now + 28800,
        })).toString('base64url') + '.fixture';
        return route.fulfill({ json: { user: viewer, token } });
      }
      if (url.pathname === '/api/v1/task-desktop-reminders/claim') {
        return route.fulfill({ json: { reminder: null } });
      }
      if (url.pathname.startsWith('/api/')) {
        return route.fulfill({ json: {
          user: viewer, token, users: accounts, projects: [{ id: projectID, name: '通知测试', owner_id: 1 }],
          members: accounts.map(user => ({ user_id: user.id, project_id: projectID })),
          tasks: [], bugs: [], task_lists: [], bug_lists: [], modules: [], versions: [], field_configurations: [],
          activity_logs: [], notifications: [], test_cases: [], permissions: [],
        } });
      }
      return route.fulfill({ path: path.join(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname) });
    });
    await page.goto(origin);

    const toggle = page.locator('#desktopNotificationEnabled');
    async function login(account) {
      await page.locator('#halo-username').fill(account.username);
      await page.locator('#halo-password').fill('fixture-password');
      await page.locator('#halo-submit').click();
      await page.locator('#dashboardView.active').waitFor();
    }
    async function openSettings() {
      await page.locator('.rail-item[data-view="settings"]').click();
      await page.locator('[data-tab="notification-message-settings"]').click();
      await page.getByText('桌面通知', { exact: true }).waitFor();
    }
    async function logout() {
      await page.locator('#userAvatarButton').click();
      await page.locator('#logoutButton').click();
      await page.locator('#halo-username').waitFor();
    }
    async function expectClaim(action, exclusions) {
      const [request] = await Promise.all([
        page.waitForRequest(req => new URL(req.url()).pathname === '/api/v1/task-desktop-reminders/claim'),
        action(),
      ]);
      assert.equal(request.headers().authorization, 'Bearer ' + token);
      assert.deepEqual(request.postDataJSON().exclude_projects, exclusions);
    }

    await expectClaim(() => login(accounts[0]), []);
    await openSettings();
    assert.equal(await toggle.isChecked(), true, 'A new account starts with desktop notifications enabled');
    await expectClaim(() => page.locator('label[for="desktopNotificationEnabled"]').click(), [projectID]);
    assert.equal(await toggle.isChecked(), false);
    await expectClaim(() => page.reload(), [projectID]);
    await openSettings();
    assert.equal(await toggle.isChecked(), false, 'Refresh preserves the explicit opt-out');

    await logout();
    await expectClaim(() => login(accounts[1]), []);
    await openSettings();
    assert.equal(await toggle.isChecked(), true, 'A second account on the same project keeps its own default');
    await logout();
    await expectClaim(() => login(accounts[0]), [projectID]);
    await openSettings();
    assert.equal(await toggle.isChecked(), false, 'Signing in again restores the first account preference');
    console.log('PASS desktop notification defaults, explicit opt-out and same-browser account isolation in settings and reminder claims.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
