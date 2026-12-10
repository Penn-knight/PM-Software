const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const users = [
      { id: 1, username: 'root', display_name: '超级管理员', company_role: 'super_admin', status: 'active' },
      { id: 2, username: 'admin', display_name: '企业管理员', company_role: 'admin', status: 'active' },
      { id: 3, username: 'member', display_name: '项目成员', company_role: 'member', status: 'active' },
    ];
    let user = users[2];
    const task = { id: 101, title: 'Assignee regression', project_id: 1, status: 'new', priority: 'P2', created_by: 3, assignee_id: 3 };
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
    });
    await page.route('http://assignee-options.test/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname;
      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/v1/tasks/101/assignee' && request.method() === 'PATCH') {
          task.assignee_id = request.postDataJSON().assignee_id;
          return route.fulfill({ json: { task } });
        }
        const grants = { 'field:manage': true, 'field:reorder': true, 'field:update': true, 'task:create': true, 'task:assign': true };
        return route.fulfill({ json: {
          user, token: 'fixture', users, members: users.map(item => ({ project_id: 1, user_id: item.id })),
          projects: [{ id: 1, name: 'Project', owner_id: 3, permission_actor_id: user.id, effective_permissions: grants }],
          tasks: [task], task, bugs: [], task_lists: [], modules: [], versions: [], permissions: [],
          matrix: { version: 1, grants: {} }, effective_permissions: grants, activity_logs: [], notifications: [], field_configurations: [], task_custom_fields: [],
        } });
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: fs.readFileSync(file), contentType: ({ '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' })[path.extname(file)] || 'text/plain' });
    });
    await page.goto('http://assignee-options.test/');
    for (const actor of [users[2]]) {
      user = actor;
      await page.evaluate(actor => localStorage.setItem('user', JSON.stringify(actor)), actor);
      await page.reload();
      await page.waitForLoadState('networkidle');
      await page.locator('[data-task-center-filter="all"]').click();
      await page.waitForLoadState('networkidle');
      const trigger = page.locator('[data-assignee-scope="task-list"][data-assignee-entity-id="101"]').first();
      await trigger.click();
      const picker = page.locator('#globalAssigneePicker');
      assert.deepEqual(await picker.locator('[data-assignee-id]').evaluateAll(items => items.map(item => item.dataset.assigneeId)), ['0', '2', '3']);
      await picker.locator('[data-assignee-id="0"]').click();
      await page.waitForFunction(() => document.querySelector('[data-assignee-scope="task-list"][data-assignee-entity-id="101"]')?.textContent.trim() === '-空-');
      await page.reload();
      await page.waitForLoadState('networkidle');
      await page.locator('[data-task-center-filter="all"]').click();
      await page.waitForLoadState('networkidle');
      assert.equal((await trigger.textContent()).trim(), '-空-');
    }
    assert.deepEqual(errors, []);
    console.log('PASS: Chrome clears and reloads -空-; candidates exclude super administrator and retain enterprise admin/member.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
