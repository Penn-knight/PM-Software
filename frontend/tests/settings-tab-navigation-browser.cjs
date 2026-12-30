const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

// An optional copy of the previous frontend lets the same fixture measure the baseline.
const baseline = process.env.PM_NAVIGATION_BASELINE;
const frontend = path.resolve(__dirname, '..');
const user = {id: 1, username: 'tester', company_role: 'admin', status: 'active'};
const fixture = {
  user, token: 'fixture', projects: [{id: 1, name: '导航测试', owner_id: 1}],
  users: [user], members: [{user_id: 1, role: 'owner'}],
  tasks: Array.from({length: 200}, (_, i) => ({id: i + 1, project_id: 1, title: '任务' + i, status: 'new', priority: 'P2'})),
  bugs: [], activity_logs: [], notifications: [], modules: [], versions: [], test_cases: [], test_runs: [],
  field_configurations: [], permissions: [], matrix: {version: 1, grants: {}}, effective_permissions: {'field:update': true},
  workflow: {version: 1, blocked: []}, can_manage: true,
  ai_name: '接口测试', fields: {}, configured: {}, options: {},
};
for (const kind of ['task', 'bug']) {
  fixture[kind + '_lists'] = [{id: 9, project_id: 1, name: kind + ' 测试清单'}];
  fixture[kind + '_groups'] = [{id: 1, project_id: 1, [kind + '_list_id']: 9, name: '待开始'}];
}

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    const page = await browser.newPage();
    const errors = [];
    const requests = [];
    const delayMs = 300;
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'projects');
      localStorage.setItem('activeTab_settingsView', 'workflow-manage');
    }, user);
    await page.route('http://tab-navigation.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.startsWith('/api/')) {
        requests.push(pathname);
        if (/\/(group-workflow\/\w+|api-settings)$/.test(pathname)) {
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
        await route.fulfill({json: fixture});
        return;
      }
      const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
      const previous = baseline && path.join(baseline, relative);
      const filename = previous && fs.existsSync(previous) ? previous : path.join(frontend, relative);
      const mime = {'.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml'};
      await route.fulfill({contentType: mime[path.extname(filename)] || 'application/octet-stream', path: filename});
    });
    await page.goto('http://tab-navigation.test/');
    await page.waitForFunction(() => localStorage.getItem('workspace-bootstrap:1:1:v3'));
    await page.waitForLoadState('networkidle');
    const hiddenWorkflowReads = requests.filter(p => p.includes('/group-workflow/')).length;
    if (!baseline) assert.equal(hiddenWorkflowReads, 0, 'a restored settings subtab waits until settings opens');

    const openTab = name => page.locator('[data-tab-target="settingsView"][data-tab="' + name + '"]').click();
    const showView = name => page.locator('.rail-item[data-view="' + name + '"]').click();
    await showView('settings');
    await page.getByRole('table', {name: 'task 测试清单流转矩阵'}).waitFor();
    await openTab('bug-workflow-manage');
    await page.getByRole('table', {name: 'bug 测试清单流转矩阵'}).waitFor();
    await openTab('api-settings');
    await page.locator('#projectAPISettings').waitFor();
    await openTab('notification-message-settings');
    await showView('dashboard');
    await page.locator('#projectInstrument .instrument-metrics').first().waitFor();
    await showView('settings');

    const firstFrame = [];
    const requestsStart = requests.length;
    for (let round = 0; round < 3; round++) {
      for (const [tab, selector] of [
        ['workflow-manage', '[aria-label="task 测试清单流转矩阵"]'],
        ['bug-workflow-manage', '[aria-label="bug 测试清单流转矩阵"]'],
        ['api-settings', '#projectAPISettings:not([hidden])'],
      ]) {
        const timing = await page.evaluate(async ({tab, selector}) => {
          const start = performance.now();
          document.querySelector('[data-tab-target="settingsView"][data-tab="' + tab + '"]').click();
          await new Promise(requestAnimationFrame);
          const present = () => !!document.querySelector(selector)?.getClientRects().length;
          const immediate = present();
          while (!present() && performance.now() - start < 5000) await new Promise(requestAnimationFrame);
          return {tab, immediate, displayed: present(), ms: Math.round(performance.now() - start)};
        }, {tab, selector});
        assert.ok(timing.displayed, tab);
        firstFrame.push(timing);
      }
      await openTab('notification-message-settings');
    }
    const warmWorkflowReads = requests.slice(requestsStart).filter(p => p.includes('/group-workflow/')).length;
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({chrome: browser.version(), hiddenWorkflowReads, warmWorkflowReads, delayMs, firstFrame}));
    if (!baseline) {
      assert.equal(warmWorkflowReads, 0, 'rapid visits share the recently loaded workflow rules');
      assert.ok(firstFrame.every(result => result.immediate), 'warm tabs should have real content by the next frame');
      await showView('tasks');
      const selection = page.locator('#taskTable tbody .mac-bulk-check').first();
      await selection.check();
      assert.equal(await page.locator('[data-bulk-bar="task"] .mac-bulk-count strong').textContent(), '1');
      await showView('settings');
      assert.equal(await page.locator('#taskTable input.mac-bulk-check:checked').count(), 0);
      assert.equal(await page.locator('[data-bulk-bar="task"]').isVisible(), false);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
