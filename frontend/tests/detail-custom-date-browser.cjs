const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1700, height: 1000 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(6000);
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    const grants = { 'field:update': true, 'task:update': true, 'bug:update': true };
    const fields = [{ field_id: 'release', title: '发布日期', field_type: 'date' }];
    const task = { id: 101, project_id: 1, title: '任务日期', status: 'new', priority: 'P2', created_by: 1, assignee_id: 1,
      custom_fields: { release: '2099-09-10', owner: 'QA' } };
    const bug = { ...task, id: 201, title: '缺陷日期', severity: 'major', custom_fields: { ...task.custom_fields } };
    const setting = { entity_type: 'task', entity_id: task.id, field_key: 'custom:release', version: 2,
      start_at: null, end_at: task.custom_fields.release + 'T18:00:00+08:00', remind_at: null };
    const errors = [], writes = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
      for (const kind of ['task', 'bug']) {
        localStorage.setItem('detail-field-layout:1:1:' + kind + ':v1', JSON.stringify(['status', 'custom:release']));
      }
    }, user);
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url()), p = decodeURIComponent(url.pathname);
      if (url.origin !== 'http://detail-dates.test') return route.abort();
      if (p === '/api/v1/date-settings/task/101/custom:release') {
        if (req.method() === 'PUT') {
          const body = req.postDataJSON();
          writes.push({ kind: 'task', body });
          Object.assign(setting, body, { version: setting.version + 1 });
          task.custom_fields.release = setting.end_at.slice(0, 10);
        }
        return route.fulfill({ json: { date_setting: setting } });
      }
      if (p === '/api/v1/bugs/201') {
        if (req.method() === 'PATCH') {
          const body = req.postDataJSON();
          writes.push({ kind: 'bug', body });
          Object.assign(bug, body);
        }
        return route.fulfill({ json: { bug, attachments: [], comments: [] } });
      }
      if (p === '/api/v1/tasks/101') {
        return route.fulfill({ json: { task, subtasks: [], attachments: [], comments: [], work_logs: [] } });
      }
      if (p.startsWith('/api/')) {
        return route.fulfill({ json: {
          user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1, permission_actor_id: 1, effective_permissions: grants }],
          effective_permissions: grants, users: [user], members: [{ user_id: 1, project_id: 1, role: 'owner' }],
          tasks: [task], bugs: [bug], task_lists: [], bug_lists: [], task_groups: [], bug_groups: [],
          permissions: [], matrix: { version: 1, grants: {} }, versions: [], modules: [], field_configurations: [],
          task_custom_fields: fields, notifications: [], activity_logs: [], test_cases: [], test_runs: [], jobs: [],
        } });
      }
      const file = path.join(__dirname, '..', p === '/' ? 'index.html' : p);
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
      return route.fulfill({ body: fs.readFileSync(file), contentType: types[path.extname(file)] || 'application/octet-stream' });
    });
    await page.goto('http://detail-dates.test/', { waitUntil: 'networkidle' });
    const panel = page.locator('.global-date-panel');
    for (const kind of ['task', 'bug']) {
      const before = writes.length;
      await page.locator('.rail-item[data-view="' + kind + 's"]').click();
      await page.locator('[data-' + kind + '-center-filter="all"]').click();
      await page.locator('#' + kind + 'Rows [data-' + kind + '-detail-trigger]').first().press('Enter');
      const drawer = page.locator('#' + kind + 'DetailDrawer');
      const field = drawer.locator('button[data-detail-custom-input="release"]');
      await field.click();
      await panel.locator('[data-date="2099-09-12"]').click();
      assert.ok(await panel.isVisible(), kind + ' 选中日期后保持打开');
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      assert.equal(await field.innerText(), '2099-09-10');
      assert.equal(writes.length, before, kind + ' Esc 放弃修改');
      await field.click();
      await panel.locator('[data-date="2099-09-15"]').click();
      assert.ok(await panel.isVisible());
      if (kind === 'task') {
        await panel.locator('.global-date-panel-reminder-action').click();
        await panel.getByRole('option', { name: '截止前 1 天 09:00' }).click();
      }
      assert.equal(await field.innerText(), '2099-09-10');
      assert.equal(writes.length, before, kind + ' 点击空白前不保存');
      await drawer.click({ position: { x: 100, y: 30 } });
      await panel.waitFor({ state: 'detached' });
      assert.ok(await drawer.isVisible());
      assert.equal(await field.innerText(), '2099-09-15');
      assert.equal(writes.length, before + 1);
      const write = writes[before];
      assert.equal(write.kind, kind);
      if (kind === 'task') {
        assert.equal(write.body.end_at, '2099-09-15T18:00:00+08:00');
        assert.equal(write.body.remind_at, '2099-09-14T09:00:00+08:00');
        assert.equal(write.body.field_key, 'custom:release');
        assert.equal(write.body.version, 2);
      } else {
        assert.deepEqual(write.body.custom_fields, { release: '2099-09-15', owner: 'QA' });
      }
      await field.click();
      await panel.locator('[data-date="2099-09-15"][aria-selected="true"]').waitFor();
      await drawer.click({ position: { x: 100, y: 30 } });
      await panel.waitFor({ state: 'detached' });
      assert.equal(writes.length, before + 1, kind + ' 未修改则不重复写入');
      await drawer.locator('[data-' + kind + '-detail-close]').click();
    }
    assert.deepEqual(errors, []);
    console.log('Task and bug detail custom date fields passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
