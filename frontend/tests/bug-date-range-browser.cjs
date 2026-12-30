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
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
    page.setDefaultTimeout(8000);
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
    const dateWrites=[];
    const dateSettings={start_date:{entity_type:'bug',entity_id:201,field_key:'start_date',start_at:null,end_at:null,version:0},due_date:{entity_type:'bug',entity_id:201,field_key:'due_date',start_at:null,end_at:'2026-09-30T00:00:00+08:00',version:1}};
    bugs[0].start_date='';bugs[0].due_date='2026-09-30';
    await page.route(/\/api\/v1\/date-settings\/(?:bug\/201|task\/101)\//,async route=>{
      const key=new URL(route.request().url()).pathname.split('/').pop();
      if(route.request().method()==='PUT'){const body=route.request().postDataJSON();dateWrites.push(body);dateSettings[key]={...dateSettings[key],...body,version:dateSettings[key].version+1};}
      await route.fulfill({contentType:'application/json',body:JSON.stringify({date_setting:dateSettings[key]})});
    });

    const startInput=page.locator('[data-global-date-field="startDate"]');
    const endInput=page.locator('[data-global-date-field="endDate"]');
    for (const scenario of [
      {kind:'task',field:'start_date',start:'2026-09-02',end:'2026-09-10',editAfter:true},
      {kind:'task',field:'start_date',start:'2026-09-02',end:''},
      {kind:'task',field:'due_date',start:'2026-09-02',end:'2026-09-10'},
      {field:'start_date',start:'',end:''},
      {field:'start_date',start:'',end:'',timeFirst:true},
      {field:'due_date',start:'',end:'',editAfter:true},
      {field:'start_date',start:'',end:'2026-09-30'},
      {field:'due_date',start:'2026-10-25',end:''},
    ]) {
      const kind=scenario.kind || 'bug';
      const item=kind==='task'?tasks[0]:bugs[0];
      const selectingRange=scenario.field==='start_date';
      const deadline=selectingRange ? (scenario.editAfter?'2026-10-22':'2026-10-19') : '2026-10-20';
      dateWrites.length=0;
      for (const setting of Object.values(dateSettings)) {
        setting.entity_type=kind;
        setting.entity_id=item.id;
        setting.remind_at=null;
      }
      dateSettings.start_date.start_at=scenario.start ? scenario.start+'T00:00:00+08:00' : null;
      dateSettings.start_date.end_at=null;
      dateSettings.due_date.start_at=null;
      dateSettings.due_date.end_at=scenario.end ? scenario.end+'T00:00:00+08:00' : null;
      item.start_date=scenario.start;item.due_date=scenario.end;
      await page.goto('http://127.0.0.1:'+server.address().port+'/');
      await page.locator(`.rail-item[data-view="${kind}s"]`).click();
      await page.locator(`[data-date-scope="${kind}-table"][data-date-entity-id="${item.id}"][data-date-field-key="${scenario.field}"]`).first().click();
      await startInput.waitFor();
      assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-global-date-field')),scenario.field==='start_date'?'startDate':'endDate');
      if(scenario.timeFirst){
        await page.locator('.global-date-panel-specific-time-input').check();
        await page.locator('[data-global-date-field="startTime"]').fill('18:00');
        await page.locator('[data-global-date-field="endTime"]').fill('09:00');
        assert.equal(await page.getByText('设置开始时间前请先选择开始日期',{exact:true}).count(),0);
        await startInput.focus();
      }
      await page.locator('.global-date-panel-month').selectOption('2026-10');
      await page.locator('.global-date-panel [data-date="2026-10-20"]').click();
      if(selectingRange){
        assert.equal(dateWrites.length,0);
        assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-global-date-field')),'endDate');
        assert.equal(await endInput.inputValue(),scenario.end.replaceAll('-','/'));
        await page.locator(`.global-date-panel [data-date="${deadline}"]`).click();
      }
      assert(await endInput.isVisible());
      assert.equal(dateWrites.length,0);
      if(scenario.editAfter){
        await page.locator('.global-date-panel-specific-time-input').check();
        if(selectingRange)await page.locator('[data-global-date-field="startTime"]').fill('08:30');
        await page.locator('[data-global-date-field="endTime"]').fill('17:45');
        await page.locator('.global-date-panel-reminder-action').click();
        await page.getByRole('option',{name:'截止前 1 天 09:00',exact:true}).click();
        assert(await endInput.isVisible());
        assert.equal(dateWrites.length,0);
      }
      await page.locator('body').click({position:{x:500,y:900}});
      await startInput.waitFor({state:'hidden'});
      assert(dateWrites.length>0);
      assert.equal(dateSettings.start_date.start_at?.slice(0,10)||'',scenario.field==='start_date'?'2026-10-20':scenario.start);
      assert.equal(dateSettings.due_date.end_at?.slice(0,10)||'',deadline);
      if(scenario.editAfter){
        if(selectingRange)assert.equal(dateSettings.start_date.start_at,'2026-10-20T08:30:00+08:00');
        assert.equal(dateSettings.due_date.end_at,deadline+'T17:45:00+08:00');
        assert.equal(dateSettings[scenario.field].remind_at,(selectingRange?'2026-10-21':'2026-10-19')+'T09:00:00+08:00');
      }
      if(scenario.timeFirst){
        assert(dateSettings.start_date.start_at.includes('T18:00:00'));
        assert(dateSettings.due_date.end_at.includes('T09:00:00'));
      }
      console.log('PASS selection flow '+JSON.stringify(scenario));
    }
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
