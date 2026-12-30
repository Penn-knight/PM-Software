const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1700, height: 1000 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(7000);
    const errors = [], updates = [], creates = [];
    page.on('pageerror', error => errors.push(error.message));
    const user = { id: 1, username: 'fixture', display_name: '管理员', status: 'active', company_role: 'admin' };
    const grants = { 'task:create': true, 'task:update': true, 'task:assign': true, 'field:update': true };
    const task = { id: 101, project_id: 1, title: '父任务', status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, start_date: '2099-09-01', due_date: '2099-09-10' };
    const child = { ...task, id: 102, title: '已保存子任务', parent_task_id: task.id, due_date: '2099-09-12' };
    let setting = { entity_type: 'task', entity_id: child.id, field_key: 'due_date', start_at: null, end_at: child.due_date + 'T00:00:00+08:00', remind_at: null, version: 1 };
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
    }, user);
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url()), p = url.pathname;
      if (url.origin !== 'http://subtask-dates.test') return route.abort();
      if (p === '/api/v1/date-settings/task/102/due_date') {
        if (req.method() === 'PUT') {
          updates.push(req.postDataJSON());
          setting = { ...setting, ...req.postDataJSON(), version: setting.version + 1 };
          child.due_date = setting.end_at.slice(0, 10);
        }
        return route.fulfill({ json: { date_setting: setting } });
      }
      if (p === '/api/v1/projects/1/tasks' && req.method() === 'POST') {
        creates.push(req.postDataJSON());
        return route.fulfill({ json: { task: { ...req.postDataJSON(), id: 103, project_id: 1 } } });
      }
      if (p === '/api/v1/tasks/101') {
        return route.fulfill({ json: { task, subtasks: [child], attachments: [], comments: [], work_logs: [] } });
      }
      if (p.startsWith('/api/')) {
        return route.fulfill({ json: {
          user, token: 'fixture', projects: [{ id: 1, name: '日期测试', owner_id: 1, permission_actor_id: 1, effective_permissions: grants }],
          effective_permissions: grants, users: [user], members: [{ user_id: 1, project_id: 1, role: 'owner' }],
          tasks: [task, child], bugs: [], task_lists: [], bug_lists: [], task_groups: [], bug_groups: [],
          permissions: [], matrix: { version: 1, grants: {} }, versions: [], modules: [], field_configurations: [],
          task_custom_fields: [], notifications: [], activity_logs: [], test_cases: [], test_runs: [], jobs: [],
        } });
      }
      const file = path.join(__dirname, '..', p === '/' ? 'index.html' : p);
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
      return route.fulfill({ body: fs.readFileSync(file), contentType: types[path.extname(file)] || 'application/octet-stream' });
    });

    await page.goto('http://subtask-dates.test/', { waitUntil: 'networkidle' });
    await page.locator('.rail-item[data-view="tasks"]').click();
    await page.locator('[data-task-center-filter="all"]').click();
    await page.locator('#taskRows [data-task-detail-trigger]').first().press('Enter');
    const drawer = page.locator('#taskDetailDrawer');
    const panel = page.locator('.global-date-panel');
    const saved = drawer.locator('[data-date-scope="task-detail-subtask-saved"][data-date-entity-id="102"]');
    const draft = drawer.locator('[data-date-scope="task-detail-subtask-new"]');
    const title = drawer.locator('[data-task-detail-subtask-form] input[name="title"]');
    const endDate = panel.locator('[data-global-date-field="endDate"]');
    const clickBlank = async () => {
      await drawer.click({ position: { x: 100, y: 30 } });
      await panel.waitFor({ state: 'detached' });
    };

    for (const trigger of [saved, draft]) {
      const isDraft = trigger === draft;
      let original = '2099/09/12';
      if (isDraft) {
        await drawer.locator('[data-task-detail-subtask-create]').click();
        // The outside click must not reset the empty composer before a title is entered.
        await draft.click();
        const initial = await endDate.inputValue();
        const pick = panel.locator(initial.endsWith('/16') ? '[data-date$="-17"]' : '[data-date$="-16"]');
        original = (await pick.getAttribute('data-date')).replaceAll('-', '/');
        await pick.click();
        await clickBlank();
        assert(await title.isVisible(), '点击日期面板外部时，未填写标题的子任务草稿应保留');
        await title.fill('草稿子任务');
      }
      const unchanged = () => {
        assert.equal(updates.length, isDraft ? 1 : 0, '子任务日期提前写入');
        assert.equal(creates.length, 0, '子任务提前创建');
      };
      for (const cancel of ['Escape', '取消日期修改']) {
        await trigger.click();
        assert.equal(await endDate.inputValue(), original);
        await panel.locator('[data-date$="-18"]').click();
        assert(await panel.isVisible());
        unchanged();
        if (cancel === 'Escape') await page.keyboard.press('Escape');
        else await panel.getByRole('button', { name: cancel }).click();
        await panel.waitFor({ state: 'detached' });
        assert(await drawer.isVisible());
        unchanged();
        if (isDraft) assert.equal(await title.inputValue(), '草稿子任务', cancel);
      }

      await trigger.click();
      assert.equal(await endDate.inputValue(), original);
      await panel.locator('[data-global-date-field="startDate"]').click();
      await panel.locator('[data-date$="-10"]:not(.is-outside)').click();
      assert(await panel.isVisible());
      unchanged();
      const day = panel.locator('[data-date$="-20"]');
      const date = await day.getAttribute('data-date');
      await day.click();
      assert(await panel.isVisible());
      unchanged();
      await panel.locator('.global-date-panel-specific-time-input').check();
      await panel.locator('[data-global-date-field="startTime"]').fill('08:30');
      await panel.locator('[data-global-date-field="endTime"]').fill('17:45');
      await panel.locator('.global-date-panel-reminder-action').click();
      await panel.getByRole('option', { name: '截止前 1 天 09:00', exact: true }).click();
      assert(await panel.isVisible());
      unchanged();
      await clickBlank();
      if (isDraft) {
        assert(await title.isVisible(), '点击日期面板外部时，已填写标题的子任务应保持草稿状态');
        unchanged();
        assert.equal(await title.inputValue(), '草稿子任务');
        const created = page.waitForResponse(res => res.url().endsWith('/projects/1/tasks') && res.request().method() === 'POST');
        await title.press('Enter');
        await created;
        assert.equal(creates.length, 1);
        assert.equal(creates[0].parent_task_id, task.id);
        assert.equal(creates[0].due_date, date);
      } else {
        assert.equal(updates.length, 1);
        assert.equal(await saved.getAttribute('data-deadline-date'), date);
      }
      const actual = isDraft ? creates[0].date_settings.due_date : updates[0];
      assert.equal(actual.start_at, date.slice(0, 8) + '10T08:30:00+08:00');
      assert.equal(actual.end_at, date + 'T17:45:00+08:00');
      assert.equal(actual.remind_at, date.slice(0, 8) + '19T09:00:00+08:00');
    }
    assert.deepEqual(errors, []);
    console.log('PASS saved and draft subtask date panels');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
