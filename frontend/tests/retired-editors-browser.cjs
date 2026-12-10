// Intercepted HTTP fixtures only: this test never starts an application server.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1600, height: 1000}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const user = {id: 2, username: 'owner', company_role: 'admin', status: 'active'};
    const task = {id: 41, project_id: 1, title: 'Task fixture', status: 'new', priority: 'P2', created_by: 2, assignee_id: 2};
    const subtask = {...task, id: 42, parent_task_id: 41, title: 'Subtask fixture'};
    const bug = {id: 51, project_id: 1, title: 'Bug fixture', status: 'new', priority: 'P2', severity: 'normal', created_by: 2, assignee_id: 2};
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
      localStorage.setItem('activeTab_tasksView', 'task-edit');
      localStorage.setItem('activeTab_bugsView', 'bug-edit');
    }, user);
    await page.route('https://**', route => route.abort());
    await page.route('http://editors.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith('/activity-changes')) return route.abort();
      if (pathname.startsWith('/api/')) {
        if (/\/(tasks|bugs)(\/\d+)?$/.test(pathname)) assert.equal(route.request().method(), 'GET', 'viewing menus and details must not mutate work items');
        let data = {user, token: 'fixture', projects: [{id: 1, name: 'Fixture', owner_id: 2}], users: [user], members: [user], tasks: [task, subtask], bugs: [bug], task_lists: [], bug_lists: [], task_groups: [], bug_groups: [], versions: [], modules: [], permissions: [], notifications: [], activity_logs: [], comments: [], attachments: [], test_cases: [], task_custom_fields: [], field_configurations: []};
        if (pathname === '/api/v1/tasks/41') data = {task, subtasks: [subtask], comments: [], attachments: []};
        if (pathname === '/api/v1/bugs/51') data = {bug, comments: [], attachments: []};
        return route.fulfill({contentType: 'application/json', body: JSON.stringify(data)});
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({body: fs.readFileSync(file), contentType: ({'.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml'})[path.extname(file)] || 'application/octet-stream'});
    });
    const checkMenu = async kind => {
      const menu = page.locator(`#${kind}ContextMenu`);
      await menu.waitFor({state: 'visible'});
      assert.deepEqual(await menu.locator(`[data-${kind}-context-action]`).evaluateAll((items, kind) => items.map(item => item.getAttribute(`data-${kind}-context-action`)), kind), ['share', 'delete']);
      await page.keyboard.press('Escape');
      await menu.waitFor({state: 'hidden'});
    };
    await page.goto('http://editors.test/');
    await page.locator('[data-view="tasks"]').first().click();
    const taskTitle = page.locator('#taskRows [data-task-detail-trigger][data-task-id="41"]').first();
    await taskTitle.click({button: 'right', position: {x: 4, y: 4}});
    await checkMenu('task');
    await taskTitle.press('Enter');
    await page.locator('#taskDetailDrawer.is-open').waitFor();
    await page.locator('[data-task-detail-subtask-row]').first().click({button: 'right'});
    await checkMenu('task');
    if (await page.locator('[data-task-detail-close]').isVisible()) await page.locator('[data-task-detail-close]').click();
    await page.locator('[data-view="bugs"]').first().click();
    const bugTitle = page.locator('#bugRows [data-bug-detail-trigger][data-bug-id="51"]').first();
    await bugTitle.click({button: 'right', position: {x: 4, y: 4}});
    await checkMenu('bug');
    await bugTitle.press('Enter');
    await page.locator('#bugDetailDrawer.is-open').waitFor();
    await page.locator('[data-bug-detail-close]').click();
    assert.equal(await page.locator('#taskEditForm, #bugEditForm, [data-tab-panel="task-edit"], [data-tab-panel="bug-edit"], [data-board-edit-task]').count(), 0);
    await page.goto('http://editors.test/?bug=51');
    await page.locator('#bugDetailDrawer.is-open').waitFor();
    assert.equal(await page.locator('#bugDetailDrawerTitle').textContent(), 'Bug fixture');
    assert.deepEqual(errors, []);
    console.log('PASS task/bug title menus, subtask menu, detail drawers, retired-tab restoration and bug share link.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
