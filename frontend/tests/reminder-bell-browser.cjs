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
    await page.clock.install({time:new Date('2026-10-20T17:55:00+08:00')});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const detail = page.locator('[data-task-detail-trigger][data-task-id="101"]').first();
    await detail.waitFor();
    await page.clock.pauseAt(new Date('2026-10-20T17:59:58+08:00'));
    tasks.forEach(task => task.due_date = '2026-10-20');
    await page.route('**/api/v1/date-settings/task/**', route => route.fulfill({contentType:'application/json',body:JSON.stringify({date_setting:{remind_at:'2026-10-20T18:00:00+08:00',end_at:'2026-10-20T18:00:00+08:00',version:1}})}));
    await detail.click();
    const bell=page.locator('[data-reminder-task-id]').first();
    await bell.waitFor();
    await page.clock.runFor(64);
    await page.waitForFunction(()=>document.querySelector('[data-reminder-task-id]')?.dataset.reminderState==='before');
    const green=await bell.evaluate(e=>getComputedStyle(e).color);
    await page.clock.fastForward(3000);
    // Reminder DOM updates are coalesced into the next animation frame.
    await page.clock.runFor(32);
    assert.equal(await bell.getAttribute('data-reminder-state'),'due');
    const blue=await bell.evaluate(e=>getComputedStyle(e).color);
    await page.clock.fastForward(60000);
    await page.clock.runFor(32);
    assert.equal(await bell.getAttribute('data-reminder-state'),'overdue');
    const red=await bell.evaluate(e=>getComputedStyle(e).color);
    assert.notEqual(green,blue);assert.notEqual(blue,red);assert.notEqual(red,green);
    await page.evaluate(async()=>{
      const {createGlobalDatePanel}=await import('/global-date-panel.js?v=20261020-reminder-state-v31');
      window.testPanel=createGlobalDatePanel();
      window.testPanel.open({anchor:document.querySelector('[data-reminder-task-id]'),value:{end_at:'2026-10-20T18:00:00+08:00',remind_at:'2026-10-20T18:00:00+08:00'},onSave:()=>{}});
    });
    const panelBell=page.locator('.global-date-panel-reminder-action .global-date-panel-reminder-icon');
    assert.equal(await panelBell.getAttribute('data-reminder-state'),'overdue');
    assert.equal(await panelBell.evaluate(e=>getComputedStyle(e).maskImage),await bell.evaluate(e=>getComputedStyle(e).maskImage));
    assert.equal(await panelBell.evaluate(e=>getComputedStyle(e).color),red);
    await page.screenshot({path:'.cache/reminder-bell-states.png'});
    console.log('PASS reminder colors automatically change green/blue/red and panel/list use identical bell masks');
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
