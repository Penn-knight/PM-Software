const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

(async () => {
  const root = path.resolve(__dirname, '..');
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1257, height: 900 } });
    await page.route('http://scroll.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
      const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
      try { await route.fulfill({contentType:types[path.extname(file)] || 'application/octet-stream',body:fs.readFileSync(file)}); }
      catch { await route.fulfill({status:404,body:''}); }
    });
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
    await page.goto('http://scroll.test/');
    await page.waitForTimeout(700);


    const wrapper=page.locator('#taskTable').locator('..');
    await page.locator('#taskTable .global-column-resize-handle').first().focus();
    for (let i=0;i<45;i++) await page.keyboard.press('Shift+ArrowRight');
    for (const field of ['status','priority']) {
      const trigger=page.locator(`[data-task-inline-field="${field}"]`).first();
      await trigger.evaluate(el=>{const wrap=el.closest('.table-wrap');wrap.scrollLeft += el.getBoundingClientRect().left-wrap.getBoundingClientRect().left-250;});
      const before=await wrapper.evaluate(el=>el.scrollLeft);
      assert(before>0, 'fixture must be horizontally scrolled');
      await trigger.click();
      await page.waitForTimeout(100);
      assert(Math.abs(await wrapper.evaluate(el=>el.scrollLeft)-before)<=1,field+' opening preserves scroll');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      assert(Math.abs(await wrapper.evaluate(el=>el.scrollLeft)-before)<=1,field+' closing preserves scroll');
    }
    const trigger=page.locator('[data-task-inline-field="priority"]').first();
    await trigger.evaluate(el=>{const wrap=el.closest('.table-wrap');wrap.scrollLeft += el.getBoundingClientRect().left-wrap.getBoundingClientRect().left-250;});
    const before=await wrapper.evaluate(el=>el.scrollLeft);
    await trigger.click();
    await page.locator('[data-task-priority-value="P1"]').click();
    await page.waitForTimeout(200);
    assert(Math.abs(await wrapper.evaluate(el=>el.scrollLeft)-before)<=1,'saving preserves scroll');
    const list=page.locator('[data-task-inline-field="task-list"]').first();
    await list.evaluate(el=>{const wrap=el.closest('.table-wrap');wrap.scrollLeft += el.getBoundingClientRect().left-wrap.getBoundingClientRect().left-250;});
    const listBefore=await wrapper.evaluate(el=>el.scrollLeft);
    await list.click();await page.waitForTimeout(100);
    assert(Math.abs(await wrapper.evaluate(el=>el.scrollLeft)-listBefore)<=1,'list opening preserves scroll');
    await page.keyboard.press('Escape');await page.waitForTimeout(100);
    assert(Math.abs(await wrapper.evaluate(el=>el.scrollLeft)-listBefore)<=1,'list closing preserves scroll');
    console.log('PASS narrow-window status/priority/list open, Escape and priority save preserve horizontal scroll');
  } finally {await browser?.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
