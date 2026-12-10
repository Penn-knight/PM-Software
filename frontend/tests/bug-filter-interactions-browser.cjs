const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

(async () => {
  const root = path.resolve(__dirname, '..');
  const server = http.createServer((req, res) => {
    const file = path.join(root, new URL(req.url, 'http://localhost').pathname === '/' ? 'index.html' : new URL(req.url, 'http://localhost').pathname);
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)];
    try { res.setHeader('Content-Type', type || 'application/octet-stream'); res.end(fs.readFileSync(file)); }
    catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin' };
    const tasks = [
      { id: 101, title: '父任务', parent_task_id: 0, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 7 },
      { id: 102, title: '上方子任务', parent_task_id: 101, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 7 },
      { id: 103, title: '下方子任务', parent_task_id: 101, project_id: 1, status: 'new', priority: 'P2', created_by: 1, assignee_id: 1, task_list_id: 0 },
    ];
    const patches = [];
    const colleague = { id: 2, username: "member", display_name: "项目成员" };
    let collaborators = [user];
    const bugs = [{ id: 201, project_id: 1, title: '用于核对每列表头的缺陷', status: 'new', priority: 'P2', severity: 'major', type: 'bug', is_reproducible: true, platforms: ['PC'], assignee_id: 1, created_by: 1, start_date: '2026-10-13', due_date: '2026-10-20', attachments: [] }];
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'tasks');
    }, user);
    await page.route('**/api/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      let data = { user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1 }], users: [user], members: [user], tasks, bugs, task_lists: [{ id: 7, name: 'QA', project_id: 1 }], versions: [], modules: [], permissions: [], comments: [], attachments: [] };
      if (pathname.endsWith('/task-lists/7/collaborators')) {
        if (route.request().method() === 'POST') {
          assert.deepEqual(route.request().postDataJSON(), { user_ids: [2] });
          collaborators = [user, colleague];
        }
        data = { candidates: [user, colleague], collaborators, can_edit: true };
      }
      const match = pathname.match(/\/tasks\/(\d+)(\/fields)?$/);
      if (pathname === '/api/v1/bugs/201') data = { bug: bugs[0], comments: [], attachments: [] };
      if (match) {
        const task = tasks.find(task => task.id === Number(match[1]));
        if (match[2] && route.request().method() === 'PATCH') {
          patches.push({ id: task.id, ...route.request().postDataJSON() });
          Object.assign(task, route.request().postDataJSON());
        }
        data = { task, subtasks: tasks.filter(item => item.parent_task_id === task.id), comments: [], attachments: [] };
      }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.route(/^https:\/\//, route => route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForTimeout(700);

    await page.locator('.rail-item[data-view="bugs"]').click();
    const panel = page.locator('#bugFilterPanel');
    await page.locator('#bugFilterButton').click();
    if (!await panel.locator('[data-bug-filter-dropdown="field"]').count()) await page.locator('#bugFilterAddButton').click();
    for (const kind of ['field','operator','value']) {
      await panel.locator('[data-bug-filter-dropdown="'+kind+'"]').first().click();
      assert(await panel.isVisible(), kind+' click must not close filter panel');
      await panel.locator('[data-bug-filter-option-type="'+kind+'"]').first().click();
      assert(await panel.isVisible(), kind+' selection must keep filter panel open');
    }
    await page.locator('#bugFilterAddButton').click();
    assert.equal(await panel.locator('[data-bug-filter-condition-id]').count(),2);
    await panel.locator('[data-bug-filter-remove]').last().click();
    assert(await panel.isVisible(),'removing a condition must keep panel open');
    await page.locator('#bugFilterClearButton').click();
    assert(await panel.isVisible(),'clearing must keep panel open');
    assert.equal(await panel.locator('[data-bug-filter-condition-id]').count(),0);
    await page.locator('#bugFilterAddButton').click();
    await page.keyboard.press('Escape');
    assert(await panel.isHidden(),'Escape closes filter panel');
    await page.locator('#bugFilterButton').click();
    await page.locator('.rail-logo').click();
    assert(await panel.isHidden(),'outside click closes filter panel');
    console.log('PASS bug filter dropdowns, selections, add/remove/clear, Escape and outside click');
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
