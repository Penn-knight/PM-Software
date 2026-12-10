const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    let tasks = [100031, 100034, 100037].map((id, i) => ({
      id, title: '111', project_id: 1, task_list_id: 8, task_group_id: 0,
      parent_task_id: 0, created_by: 1, status: i ? 'done' : 'new', priority: 'P2',
    }));
    const errors = [], deleted = [], confirmations = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async dialog => { confirmations.push(dialog.message()); await dialog.accept(); });
    await page.addInitScript(u => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(u));
      localStorage.setItem('activeView', 'tasks'); localStorage.setItem('activeProjectId', '1');
    }, user);
    await page.route('http://delete-navigation.test/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname;
      if (pathname.startsWith('/api/')) {
        if (request.method() === 'DELETE') {
          const id = Number(pathname.split('/').pop()); deleted.push(id);
          tasks = tasks.filter(task => task.id !== id);
          return route.fulfill({ json: { deleted: true } });
        }
        return route.fulfill({ json: {
          user, token: 'fixture', projects: [{ id: 1, name: 'Project', owner_id: 1 }],
          users: [user], members: [{ user_id: 1, project_id: 1 }], tasks,
          task_lists: [{ id: 7, name: 'QA', project_id: 1, created_by: 1 },
            { id: 8, name: '任务计划', parent_id: 7, project_id: 1, created_by: 1 }],
          task_groups: [], bugs: [], modules: [], versions: [], activity_logs: [],
          notifications: [], field_configurations: [], test_cases: [], test_runs: [],
        } });
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: fs.readFileSync(file), contentType: ({
        '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
      })[path.extname(file)] || 'text/plain' });
    });
    const row = id => page.locator(`#taskRows tr[data-task-id="${id}"]`);
    const scope = async value => {
      await page.locator('#taskStatusMenuButton').click();
      await page.locator(`#taskStatusMenu [data-task-status-scope="${value}"]`).click();
      await page.waitForLoadState('networkidle');
    };
    const remove = async id => {
      await row(id).locator('[data-task-detail-trigger]').first().dispatchEvent('contextmenu', { clientX: 600, clientY: 250 });
      await page.locator('[data-task-context-action="delete"]').click();
      await page.waitForLoadState('networkidle');
      assert.match(confirmations.at(-1), new RegExp(`#${id}「111」`));
      assert.equal(await row(id).count(), 0);
      assert.ok((await page.locator('[data-app-toast]').allTextContents()).some(text => text.includes(`#${id} 已删除`)));
    };
    await page.goto('http://delete-navigation.test/'); await page.waitForLoadState('networkidle');
    await page.locator('button.task-tree-item[data-task-list-id="8"]').click();
    await page.waitForLoadState('networkidle');
    await remove(100031);
    await page.locator('[data-task-center-filter="all"]').click();
    await scope('all');
    assert.equal(await row(100031).count(), 0);
    assert.equal(await row(100034).count(), 1);
    assert.equal(await row(100037).count(), 1);
    // Delete a completed ungrouped task, not a different task with the same title.
    await page.locator('button.task-tree-item[data-task-list-id="8"]').click();
    await scope('completed');
    await remove(100034);
    await page.locator('[data-task-center-filter="all"]').click(); await scope('all');
    assert.equal(await row(100034).count(), 0);
    assert.equal(await row(100037).count(), 1);
    await page.reload(); await page.waitForLoadState('networkidle');
    await page.locator('[data-task-center-filter="all"]').click(); await scope('all');
    assert.equal(await row(100031).count(), 0);
    assert.equal(await row(100034).count(), 0);
    assert.equal(await row(100037).count(), 1);
    assert.deepEqual(deleted, [100031, 100034]); assert.deepEqual(errors, []);
    console.log('PASS: ungrouped task deletion by ID, duplicate titles, completed tasks, all-task navigation and reload.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
