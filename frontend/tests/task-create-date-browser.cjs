const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 2200, height: 1100 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-10-01T09:00:00+08:00'));
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    const grants = { 'task:create': true, 'task:update': true, 'task:assign': true, 'field:update': true };
    const lists = [{ id: 7, name: 'QA', project_id: 1, created_by: 1 },
      { id: 8, name: '任务计划', parent_id: 7, project_id: 1, created_by: 1 }];
    const tasks = [{ id: 101, title: '父任务', project_id: 1, task_list_id: 8, status: 'new', created_by: 1, assignee_id: 1 }];
    const errors = [];
    const writes = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
      localStorage.setItem('task-center-custom-field-preferences:1:1', JSON.stringify({ release: { taskCenterAttached: true } }));
      const keys = ['task-id', 'title', 'custom:release', 'status', 'start-at', 'due-at'];
      localStorage.setItem('task-center-field-configuration:1', JSON.stringify({ version: 3, order: keys, visibleKeys: keys }));
    }, user);
    await page.route('**/*', async route => {
      const req = route.request();
      const { origin, pathname } = new URL(req.url());
      if (origin !== 'http://task-dates.test') return route.abort();
      if (pathname.startsWith('/api/')) {
        if (req.method() === 'POST' && pathname === '/api/v1/projects/1/tasks') {
          const body = req.postDataJSON();
          writes.push(body);
          return route.fulfill({ json: { task: { ...body, id: 102, project_id: 1, created_by: 1 } } });
        }
        return route.fulfill({ json: {
          user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1, permission_actor_id: 1, effective_permissions: grants }],
          effective_permissions: grants, users: [user], members: [{ user_id: 1, project_id: 1, role: 'owner' }], tasks,
          bugs: [], task_lists: lists, versions: [], modules: [], permissions: [], matrix: { version: 1, grants: {} }, field_configurations: [],
          task_custom_fields: [{ field_id: 'release', title: '发布日期', field_type: 'date' }],
          activity_logs: [], notifications: [], test_cases: [], test_runs: [],
        } });
      }
      const file = path.join(__dirname, '..', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: fs.readFileSync(file), contentType: ({
        '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css',
      })[path.extname(file)] || 'application/octet-stream' });
    });
    await page.goto('http://task-dates.test/', { waitUntil: 'networkidle' });
    await page.locator('button.task-tree-item[data-task-list-id="8"]').click();
    await page.locator('[data-open-task-create]').waitFor();
    const panel = page.locator('.global-date-panel');
    const day = date => panel.locator('[data-date="' + date + '"]');
    const time = name => panel.locator('[data-global-date-field="' + name + '"]');
    const reminder = panel.locator('.global-date-panel-reminder-action');

    async function checkDraft(scope, clickOutside) {
      const start = page.locator('[data-date-scope="' + scope + '"][data-date-field-key="start_date"]');
      const due = page.locator('[data-date-scope="' + scope + '"][data-date-field-key="due_date"]');
      const before = [await start.innerText(), await due.innerText()];
      await start.click();
      await day('2026-10-20').click();
      assert.ok(await panel.isVisible(), scope + ' 选择开始日期后保持打开');
      await day('2026-10-23').click();
      assert.ok(await panel.isVisible(), scope + ' 选择截止日期后保持打开');
      await panel.locator('.global-date-panel-specific-time-input').check();
      await time('startTime').fill('08:30:23');
      await time('endTime').fill('17:45:36');
      await reminder.click();
      await panel.getByRole('option', { name: '截止前 1 天 09:00' }).click();
      assert.ok(await panel.isVisible(), scope + ' 选择提醒后保持打开');
      assert.deepEqual([await start.innerText(), await due.innerText()], before);
      await clickOutside();
      await panel.waitFor({ state: 'detached' });
      assert.equal(writes.length, 0, scope + ' 日期面板外点仅回填草稿');
      assert.ok(await start.isVisible(), scope + ' 外点后仍在新建任务');
      assert.equal(await start.innerText(), '2026-10-20');
      assert.equal(await due.innerText(), '2026-10-23');
      await start.click();
      assert.equal(await time('startTime').inputValue(), '08:30:23');
      assert.equal(await time('endTime').inputValue(), '17:45:36');
      assert.equal(await reminder.innerText(), '截止前 1 天 09:00');
      await day('2026-10-21').click();
      await panel.getByRole('button', { name: '取消日期修改' }).click();
      await panel.waitFor({ state: 'detached' });
      assert.equal(await start.innerText(), '2026-10-20');
      assert.equal(await due.innerText(), '2026-10-23');
      assert.equal(writes.length, 0);
    }

    // The normal create button opens an inline row. Exercise the separately mounted form as well.
    await page.locator('#taskCreateModal').evaluate(modal => { modal.hidden = false; });
    await checkDraft('task-form', () => page.locator('#taskCreateModal').click({ position: { x: 100, y: 100 } }));
    await page.locator('[data-modal-close="taskCreateModal"]').click();
    await page.locator('[data-open-task-create]').click();
    const title = page.locator('#taskQuickCreateTitle');
    const start = page.locator('[data-date-scope="quick-create"][data-date-field-key="start_date"]');
    const due = page.locator('[data-date-scope="quick-create"][data-date-field-key="due_date"]');
    const blank = () => page.mouse.click(500, 900);
    const custom = page.locator('[data-date-scope="quick-create"][data-date-field-key="custom:release"]');
    await custom.click();
    await day('2026-10-16').click();
    assert.ok(await panel.isVisible(), '自定义日期也必须等待外点');
    await blank();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await custom.innerText(), '2026-10-16');
    // The initial deadline is Oct 8. A later start moves the untouched default and its relative reminder.
    await start.click();
    await day('2026-10-20').click();
    await reminder.click();
    await panel.getByRole('option', { name: '截止前 1 天 09:00' }).click();
    await blank();
    await panel.waitFor({ state: 'detached' });
    assert.ok(await title.isVisible(), '尚未填写标题时，外点不应关闭新建行');
    assert.equal(await due.innerText(), '2026-10-20', '未手动指定的默认截止日期不能早于开始日期');
    await start.click();
    assert.equal(await reminder.locator('.global-date-panel-reminder-icon').getAttribute('data-remind-at'), '2026-10-19T09:00:00+08:00');
    await panel.getByRole('button', { name: '取消日期修改' }).click();
    await due.click();
    await day('2026-10-27').click();
    assert.ok(await panel.isVisible(), '从截止时间打开后选中日期时仍可继续编辑');
    await blank();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await due.innerText(), '2026-10-27');
    await title.fill('测试日期');
    await checkDraft('quick-create', blank);
    assert.equal(await title.inputValue(), '测试日期');
    await title.press('Enter');
    await title.waitFor({ state: 'detached' });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].date_settings.start_date.start_at, '2026-10-20T08:30:23+08:00');
    assert.equal(writes[0].date_settings.due_date.end_at, '2026-10-23T17:45:36+08:00');
    assert.equal(writes[0].date_settings.start_date.remind_at, '2026-10-22T09:00:00+08:00');
    assert.equal(writes[0].date_settings['custom:release'].end_at, '2026-10-16T00:00:00+08:00');
    assert.deepEqual(errors, []);
    console.log('Task creation date drafts passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
