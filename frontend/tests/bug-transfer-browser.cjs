const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

(async () => {
  const root = path.resolve(__dirname, '..');
  const server = http.createServer((req, res) => {
    const file = path.join(root, new URL(req.url, 'http://localhost').pathname === '/' ? 'index.html' : new URL(req.url, 'http://localhost').pathname);
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs':'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)];
    try { res.setHeader('Content-Type', type || 'application/octet-stream'); res.end(fs.readFileSync(file)); }
    catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
    const user = { id: 1, username: 'alice', display_name: '测试用户', company_role: 'admin' };
    const grants = {'task:create':true,'bug:create':true,'field:update':true};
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
      let data = { user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1, permission_actor_id:1, effective_permissions:grants }], effective_permissions:grants, matrix:{version:1,grants:{}}, users: [user], members: [user], tasks, bugs, task_lists: [{ id: 7, name: 'QA', project_id: 1 }], versions: [], modules: [], permissions: [], comments: [], attachments: [] };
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

    let imports=0;const exports=[];
    await page.route('**/api/v1/projects/1/bugs/import.csv',async route=>{imports++;await route.fulfill({contentType:'application/json',body:JSON.stringify({imported_count:1,failed_count:1,errors:[{row:3,title:'坏行',message:'缺陷名称不能为空'}],bugs:[]})});});
    await page.route('**/api/v1/projects/1/bugs/export.csv?**',async route=>{exports.push(route.request().url());await route.fulfill({contentType:'text/csv',body:'缺陷名称\r\n测试缺陷\r\n'});});
    await page.locator('.rail-item[data-view="bugs"]').click();
    await page.locator('#bugCreateMenuButton').click();await page.locator('[data-bug-menu-action="import"]').click();
    const dialog=page.locator('.bug-transfer-dialog');await dialog.waitFor();
    assert(await dialog.evaluate(e=>Math.abs(e.getBoundingClientRect().left-(window.innerWidth-e.getBoundingClientRect().width)/2)<2),'dialog centered');
    assert.equal(await dialog.locator('header .modal-close').evaluate(e=>getComputedStyle(e).borderStyle),'none');
    await page.screenshot({path:'.cache/bug-import-dialog-refined.png'});
    const templateDownload=page.waitForEvent('download');await dialog.locator('[data-template]').click();await templateDownload;
    assert(exports[0].includes('template=1'));
    await dialog.locator('input[type=file]').setInputFiles({name:'bugs.csv',mimeType:'text/csv',buffer:Buffer.from('缺陷名称\n测试\n')});
    await dialog.locator('[type=submit]').click();
    await dialog.getByText('第 3 行（坏行）：缺陷名称不能为空',{exact:true}).waitFor();
    assert.equal(imports,1);assert(await dialog.locator('[type=submit]').isDisabled());
    await page.screenshot({path:'.cache/bug-import-result.png'});
    await dialog.locator('[data-close]').last().click();
    await page.locator('#bugCreateMenuButton').click();await page.locator('[data-bug-menu-action="export"]').click();
    await page.screenshot({path:'.cache/bug-export-dialog-refined.png'});
    const option=await dialog.locator('.bug-transfer-option').first().evaluate(e=>{const input=e.querySelector('input').getBoundingClientRect(),label=e.querySelector('span').getBoundingClientRect();return {size:input.width,gap:label.left-input.right};});
    assert.equal(option.size,16);assert.equal(option.gap,12);
    let download=page.waitForEvent('download');await dialog.locator('[type=submit]').click();await download;
    assert(exports.at(-1).includes('ids=201'));
    await dialog.locator('input[value=all]').check();
    download=page.waitForEvent('download');await dialog.locator('[type=submit]').click();await download;
    assert(!exports.at(-1).includes('ids='));
    await page.setViewportSize({width:390,height:844});
    assert(await dialog.evaluate(e=>e.getBoundingClientRect().width<=window.innerWidth));
    await page.keyboard.press('Escape');assert.equal(await dialog.count(),0);
    console.log('PASS template download, CSV import result, duplicate-submit protection, current/all export, mobile dialog and Escape');
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
