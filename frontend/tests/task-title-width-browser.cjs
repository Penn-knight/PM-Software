const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 2560, height: 1000 } });
    const user = { id: 1, username: 'tester', company_role: 'admin', status: 'active' };
    const grants = {'field:update':true,'task:create':true};
    const tasks = [
      { id: 101, title: '父任务', project_id: 1, parent_task_id: 0, status: 'new', created_by: 1, assignee_id: 1 },
      { id: 102, title: '子任务', project_id: 1, parent_task_id: 101, status: 'new', created_by: 1, assignee_id: 1 },
    ];
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error('PAGE ERROR', e.message); });
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture'); localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1'); localStorage.setItem('activeView', 'tasks');
      const widthKey='global-table-column-widths:1:tasks';
      if (!localStorage.getItem(widthKey)) localStorage.setItem(widthKey,JSON.stringify({'column-0':1100}));
    }, user);
    await page.route('http://task-title.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.startsWith('/api/')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
        user, token: 'fixture', projects: [{ id: 1, name: '测试项目', owner_id: 1, permission_actor_id:1, effective_permissions:grants }], users: [user], members: [user], tasks,
        effective_permissions:grants, matrix:{version:1,grants:{}},
        bugs: [], task_lists: [], versions: [], modules: [], permissions: [], field_configurations: [],
        activity_logs: [], notifications: [], test_cases: [], test_runs: [],
      }) });
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: fs.readFileSync(file), contentType: ({ '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css' })[path.extname(file)] || 'application/octet-stream' });
    });
    await page.goto('http://task-title.test/');
    const toggle = page.locator('[data-task-tree-toggle][data-task-id="101"]');
    await toggle.waitFor();
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    for (const task of tasks) {
      const row = page.locator('#taskRows tr[data-task-id="' + task.id + '"]');
      await row.locator('[data-task-title-inline-edit]').click();
      const title = row.getByRole('textbox',{name:'编辑任务标题'});
      const measure = () => title.evaluate(input => ({
        width:input.offsetWidth, clipped:input.scrollWidth > input.clientWidth + 1,
        right:input.getBoundingClientRect().right,
        cellRight:input.closest('td').getBoundingClientRect().right,
        nextLeft:input.closest('td').nextElementSibling.getBoundingClientRect().left
      }));
      const short = await measure();
      await title.fill('新手引导异常问题 Review #102');
      const mixed = await measure();
      assert.ok(mixed.width > short.width && !mixed.clipped,'mixed Chinese/Latin text fits as the user types');
      await title.fill('版本发布前的回归测试与验收'.repeat(16));
      const long = await measure();
      assert.ok(long.width > 480 && long.clipped,'long titles can use more than 480px before scrolling');
      assert.ok(long.right <= long.cellRight && long.nextLeft === short.nextLeft,'input stays within its column and neighbouring fields stay put');
      await title.fill(task.title);
      assert.equal((await measure()).width,short.width,'input shrinks again after deleting text');
      await title.fill('');
      assert.ok(await title.getAttribute('placeholder'),'empty titles still show a typing target');
      await title.press('Escape');
      assert.equal(await row.locator('[data-task-title-inline-edit]').textContent(),task.title);
      console.log('Task '+task.id+' title widths (px):',short.width,mixed.width,long.width);
    }
    await page.evaluate(()=>localStorage.setItem('global-table-column-widths:1:tasks',JSON.stringify({'column-0':148})));
    await page.reload();
    const parent=page.locator('#taskRows tr[data-task-id="101"]');
    await parent.locator('[data-task-title-inline-edit]').click();
    const narrow=parent.getByRole('textbox',{name:'编辑任务标题'});
    await narrow.fill('在窄列中输入长标题'.repeat(6));
    await parent.hover();
    const fits=await narrow.evaluate(input=>{
      const cell=input.closest('td');
      const count=cell.querySelector('.task-tree-title-meta').getBoundingClientRect();
      const add=cell.querySelector('[data-add-subtask]').getBoundingClientRect();
      return input.getBoundingClientRect().right<=count.left && count.right<=add.left && add.right<=cell.getBoundingClientRect().right;
    });
    assert.ok(fits,'the narrow title, count, and add button fit side by side');
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
