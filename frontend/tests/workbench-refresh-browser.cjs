const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const page = await browser.newPage();
    await page.clock.install();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const user = {id:1, username:'tester', company_role:'admin', status:'active'};
    let tasks = [1,2].map(id => ({id, project_id:1, title:`实时任务${id}`, status:'new', priority:'P2', assignee_id:1, created_by:1}));
    let bugs = [{id:3, project_id:1, title:'实时缺陷', status:'new', priority:'P1', assignee_id:1, created_by:1}];
    let taskGroups = [
      {id:11,project_id:1,task_list_id:1,name:'待开始'},
      {id:12,project_id:1,task_list_id:1,name:'进行中'},
    ];
    Object.assign(tasks[0],{status:'in_progress',task_list_id:1,task_group_id:12});
    Object.assign(tasks[1],{priority:'P0',due_date:'2020-02-01',task_list_id:1,task_group_id:11});
    Object.assign(bugs[0],{priority:'P0',due_date:'2020-02-02',bug_list_id:1,bug_group_id:11});
    const counts = {};
    const activity = (id, projectID, title) => ({
      id, project_id:projectID, target_type:'task', target_id:id, target_title:title, action:'created',
      actor:{id:9,display_name:'其他项目成员'}, created_at:'2026-11-04',
    });
    const projectActivities = [activity(31,1,'另一位成员创建的任务'),activity(41,2,'第二个项目的动态')];
    let delayedProject = null, blockedTodo = null, denied = '';
    let verifyBugs = [], fieldVersion = 1;
    const fields = () => ['task','bug'].map(target => ({
      project_id:1, target, field_key:'status', version:fieldVersion,
      options:[
        {id:'new',label:fieldVersion === 2 ? '等待接单' : '新建',position:0,active:true},
        {id:'fixed',label:'已修复',position:1,active:true},
        {id:'in_progress',label:'进行中',position:2,active:true},
      ],
    }));
    const bugGroups = [{id:11,project_id:1,bug_list_id:1,name:'待开始'}];
    const messages = [
      {id:21,project_id:1,target_type:'task',title:'任务指派',content:'已读的任务指派',read_at:'2026-11-01',created_at:'2026-11-01'},
      {id:22,project_id:1,target_type:'test_case',title:'用例指派',content:'未读的用例指派',created_at:'2026-11-02'},
      {id:23,project_id:1,title:'评论提到了你',target_type:'task',target_id:5,target_title:'回归任务',comment_content:'第一次提及',read_at:'2026-11-03',created_at:'2026-11-03'},
      {id:25,project_id:2,title:'评论提到了你',target_type:'bug',target_id:6,target_title:'回归缺陷',comment_content:'第二个项目的提及',created_at:'2026-11-03'},
    ];
    await page.addInitScript(user => {
      localStorage.setItem('token','fixture'); localStorage.setItem('user',JSON.stringify(user));
      localStorage.setItem('activeProjectId','1'); localStorage.setItem('activeView','dashboard');
    }, user);
    await page.route('http://workbench.test/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname.endsWith('/dashboard-layout')) return route.fulfill({json:{version:0,cards:null,can_edit:true}});
        counts[url.pathname] = (counts[url.pathname] || 0) + 1;
        if (denied && url.pathname.endsWith(denied)) return route.fulfill({status:403,json:{message:'权限已变更'}});
        const isTodo = url.pathname.endsWith('/my-work');
        if (isTodo) {
          assert.equal(url.searchParams.get('view'),'todo');
          if (url.searchParams.get('project_id') === '2') {
            return route.fulfill({json:{tasks:[],bugs:[],verify_bugs:[],test_cases:[],task_groups:[],bug_groups:[]}});
          }
        }
        const currentTasks = isTodo ? tasks.filter(t => t.status !== 'done') : tasks;
        const currentBugs = isTodo ? bugs.filter(b => b.status !== 'closed') : bugs;
        const distribution = rows => rows.reduce((all,row) => {all[row.status]=(all[row.status]||0)+1; return all;},{});
        if (url.pathname === '/api/v1/notifications' || url.pathname === '/api/v1/dashboard/activity') {
          const projectID = Number(url.searchParams.get('project_id'));
          assert([1,2].includes(projectID), 'message center requests must specify the active project');
          const isHistory = url.pathname === '/api/v1/dashboard/activity';
          const json = isHistory
            ? {activity_logs:projectActivities.filter(item => item.project_id === projectID),has_more:false}
            : {notifications:messages.filter(item => item.project_id === projectID)};
          const delay = projectID === 1 && delayedProject?.[isHistory ? 'history' : 'personal'];
          if (delay) {
            await delayedProject.release.promise;
          }
          try {
            await route.fulfill({json});
          } finally {
            if (delay) delay.resolve();
          }
          return;
        }
        if (url.pathname.startsWith('/api/v1/projects/2/')) {
          return route.fulfill({json:{tasks:[],bugs:[],test_cases:[],activity_logs:[]}});
        }
        const data = {user, token:'fixture', projects:[{id:1,name:'实时项目',owner_id:1},{id:2,name:'空项目',owner_id:1}], users:[user], members:[],
          tasks:currentTasks, bugs:currentBugs, verify_bugs:isTodo ? verifyBugs : [], test_cases:[], task_lists:[], permissions:[],
          task_groups:taskGroups, bug_groups:bugGroups,
          modules:[], versions:[], test_runs:[], activity_logs:[], notifications:[], field_configurations:fields(),
          report:{project_id:1,total_work_items:tasks.length+bugs.length,open_work_items:currentTasks.length+currentBugs.length,
            summary:{tasks_total:tasks.length,bugs_total:bugs.length,task_status_distribution:distribution(tasks),bug_status_distribution:distribution(bugs)},
            sections:[['task_status',tasks],['bug_status',bugs]].map(([key,rows]) => ({key,title:key,items:Object.entries(distribution(rows)).map(([key,count]) => ({key,count,label:({new:'新建',done:'已完成',closed:'已关闭',in_progress:'进行中'})[key],percent:100}))}))}};
        const body = JSON.stringify(data);
        if (isTodo && blockedTodo) {
          const pending = blockedTodo;
          blockedTodo = null;
          pending.received.resolve();
          await pending.release.promise;
          await route.fulfill({contentType:'application/json',body});
          pending.sent.resolve();
          return;
        }
        return route.fulfill({contentType:'application/json',body});
      }
      const file = path.join(process.cwd(),'frontend',url.pathname === '/' ? 'index.html' : url.pathname);
      return route.fulfill({contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});
    });
    const tab = name => page.locator(`[data-dashboard-widget-tab="${name}"]`);
    const todoCount = n => page.waitForFunction(n => document.querySelector('.todo-stats strong')?.textContent === String(n),n);
    const blockTodo = () => blockedTodo = {received:Promise.withResolvers(),release:Promise.withResolvers(),sent:Promise.withResolvers()};
    const first = blockTodo();
    await page.goto('http://workbench.test/');
    await first.received.promise;
    await tab('work').click();
    await tab('reports').click();
    await tab('work').click();
    await page.clock.runFor(200);
    assert.equal(counts['/api/v1/dashboard/my-work'], 1, 'rapid navigation joins the initial read');
    assert.equal(await page.locator('#dashboardTodo .todo-empty').count(), 0);
    assert.doesNotMatch(await page.locator('#dashboardWorkSummary').innerText(), /0 项/);
    assert.deepEqual(await page.locator('#dashboardTodo .todo-stats strong').allTextContents(), Array(5).fill('—'));
    first.release.resolve();
    await todoCount(3);
    // Even after a reload, a click paints the confirmed rows synchronously.
    await page.waitForLoadState('networkidle');
    const restored = blockTodo();
    await page.reload({waitUntil:'domcontentloaded'});
    await restored.received.promise;
    const immediate = await tab('work').evaluate(button => {
      button.click();
      return [document.getElementById('dashboardWorkSummary').innerText,
        document.querySelectorAll('#dashboardTodo tbody tr').length];
    });
    assert.deepEqual(immediate, ['3 项待办',3]);
    restored.release.resolve();
    await restored.sent.promise;
    await tab('instrument').click();
    const riskCard = page.locator('[data-card-type="risk"] .instrument-metric-card');
    await page.locator('#projectInstrument:not([aria-busy]) [data-card-type="risk-table"] tbody tr').first().waitFor();
    const columns = page.locator('.instrument-column-label');
    assert.deepEqual(await columns.allTextContents(),['待开始','进行中']);
    assert.deepEqual(await page.locator('.instrument-table-wrap tbody tr td:nth-child(3)').allTextContents(),['待开始','待开始']);
    assert.equal(await page.locator('.instrument-metric-card').first().innerText(),await riskCard.innerText());
    assert.equal(await riskCard.locator('strong').innerText(),'2');
    const detail = page.locator('dialog[data-instrument-drilldown][open]');
    await page.locator('[data-card-type="open-tasks"] .instrument-metric-card').click();
    assert.equal(await detail.count(),0);
    tasks[0].due_date = '2020-02-03';
    await tab('instrument').click();
    await page.waitForFunction(() => document.querySelector('[data-card-type="risk"] strong')?.textContent === '3');
    assert.equal(await page.locator('[data-card-type="risk-table"] tbody tr').count(),3);
    delete tasks[0].due_date;
    taskGroups=[taskGroups[1],{...taskGroups[0],name:'等待排期'}];
    await tab('instrument').click();
    await page.locator('.instrument-columns').getByRole('button',{name:'等待排期：1项'}).click();
    assert.deepEqual(await columns.allTextContents(),['进行中','等待排期']);
    assert.equal(await detail.locator('tbody tr td:nth-child(3)').innerText(),'等待排期');
    await detail.locator('[data-drilldown-close]').click();
    verifyBugs = [{...bugs[0]}, {id:4, project_id:1, title:'验收登录修复', status:'fixed', priority:'P1'}];
    await tab('work').click(); await todoCount(4);
    const rowHeight = async locator => {
      // A status config arriving during navigation can replace the measured row.
      const row = locator.first();
      await row.waitFor({state:'visible'});
      return row.evaluate(el => el.getBoundingClientRect().height);
    };
    const todoTable = page.locator('#dashboardTodo .todo-table');
    const todoStatus = item => todoTable.locator(`[data-todo-open="${item}"]`).locator('../..').locator('td').nth(3);
    await todoStatus('bug:4').waitFor();
    assert.equal(await todoStatus('bug:3').innerText(),'待开始');
    assert.equal(await todoStatus('bug:4').innerText(),'已解决');
    assert.equal(await todoStatus('task:2').innerText(),'等待排期');
    assert.doesNotMatch(await todoTable.innerText(),/待我验证|已修复|新建/);
    assert.equal(await page.locator('#dashboardWorkSummary').innerText(),'4 项待办');
    assert.equal(await page.locator('[data-todo-bucket="in_progress"] strong').innerText(),'1');
    const todoHeaderHeight = await rowHeight(todoTable.locator('thead tr'));
    const todoRowHeights = await Promise.all(['任务','缺陷'].map(kind =>
      rowHeight(todoTable.locator('tbody tr').filter({has:page.getByRole('cell',{name:kind,exact:true})}))
    ));
    // A delayed old copy must not replace a more recent response after focus.
    await tab('reports').click();
    const pending = blockTodo();
    await tab('work').click();
    await pending.received.promise;
    assert.equal(await todoTable.locator('tbody tr').count(),4,'the prior list is available before revalidation');
    assert.equal(await page.locator('#dashboardWorkSummary').innerText(),'4 项待办');
    bugGroups[0].name = '已解决';
    verifyBugs = [];
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await todoCount(3);
    pending.release.resolve();
    await pending.sent.promise;
    await page.clock.runFor(100);
    assert.equal(await todoStatus('bug:3').innerText(),'已解决');
    assert.equal(await todoTable.locator('tbody tr').count(),3);
    denied = '/my-work';
    await tab('work').click();
    await page.locator('[data-todo-retry]').waitFor();
    assert.equal(await todoTable.count(),0);
    assert.equal(await page.locator('#dashboardTodo .todo-empty').count(),0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('project-dashboard-snapshot:1:1:v1:todo')),null);
    denied = '';
    await page.locator('[data-todo-retry]').click();
    await todoCount(3);
    await page.locator('.rail-item[data-view="tasks"]').click();
    const [taskHeaderHeight,taskRowHeight] = await (await page.waitForFunction(() => {
      const heights = ['#taskTable thead tr','#taskRows tr[data-task-id]'].map(selector =>
        Array.from(document.querySelectorAll(selector), el => el.getBoundingClientRect().height).find(h => h > 0));
      return heights.every(Boolean) && heights;
    })).jsonValue();
    assert.deepEqual([todoHeaderHeight,...todoRowHeights],[taskHeaderHeight,taskRowHeight,taskRowHeight]);
    console.log(`Task Center and My To-do: header ${taskHeaderHeight}px, task and defect rows ${taskRowHeight}px`);
    await page.locator('.rail-item[data-view="dashboard"]').click();
    await tab('reports').click(); await page.locator('#dashboardProjectReportSections .report-section').first().waitFor();
    const report = page.locator('#dashboardProjectReportSections');
    assert.match(await report.innerText(),/待开始/);
    assert.doesNotMatch(await report.innerText(),/新建/);
    denied = '/report';
    await tab('reports').click();
    await report.locator('.report-section').first().waitFor({state:'detached'});
    assert.equal(await page.locator('[data-export-dashboard-report]').isDisabled(), true);
    denied = '';
    // Another client deletes a task and completes the remaining task/bug.
    taskGroups = [{id:13,project_id:1,task_list_id:1,name:'已完成'}];
    bugGroups[0].name = '已关闭';
    tasks = [{...tasks[1],task_group_id:13,status:'done'}];
    bugs = [{...bugs[0],status:'closed'}];
    await tab('work').click(); await todoCount(0);
    assert.equal(await page.locator('#dashboardTodo .todo-table tbody tr').count(),0);
    assert.match(await page.locator('#dashboardTodo .todo-empty').innerText(), /暂无待办/);
    await tab('instrument').click();
    await page.waitForFunction(() => document.querySelector('[data-card-type="risk"] strong')?.textContent === '0');
    assert.doesNotMatch(await page.locator('#projectInstrument').innerText(),/实时任务1/);
    await tab('reports').click();
    await page.waitForFunction(() => document.querySelector('#dashboardProjectReportSections')?.textContent.includes('已完成'));
    assert.match(await page.locator('#dashboardProjectReportSections').innerText(),/已关闭/);
    // Returning to the app refreshes the visible report without changing tabs.
    const before = counts['/api/v1/projects/1/report'];
    tasks = []; bugs = [];
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(() => !document.querySelector('#dashboardProjectReportSections')?.textContent.includes('已完成'));
    assert(counts['/api/v1/projects/1/report'] > before);
    // Revisiting dashboard on a selected report tab also reloads that report.
    await page.locator('[data-view="tasks"]').first().click();
    tasks = [{id:4,project_id:1,title:'新增任务',status:'in_progress',assignee_id:1}];
    await page.locator('[data-view="dashboard"]').first().click();
    await page.waitForFunction(() => document.querySelector('#dashboardProjectReportSections')?.textContent.includes('进行中'));
    const afterEmpty = blockTodo();
    await tab('work').click();
    await afterEmpty.received.promise;
    assert.equal(await page.locator('#dashboardTodo .todo-empty').count(),0,'a previously empty list needs revalidation');
    afterEmpty.release.resolve();
    await todoCount(1);
    tasks = [];
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await todoCount(0);
    tasks = [{id:5,project_id:1,title:'其他成员新增',due_date:'2020-02-01',status:'new',assignee_id:1}];
    await page.clock.fastForward(31000);
    await todoCount(1);
    assert.equal(await todoStatus('task:5').innerText(),'待开始');
    fieldVersion = 2;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await todoStatus('task:5').getByText('等待接单').waitFor();
    fieldVersion = 3;
    await tab('notifications').click();
    const history = page.locator('#instrumentActivity');
    await history.locator('[data-message-id="31"]').waitFor();
    projectActivities.unshift(
      {...activity(33,1,'新建功能的验收'),target_type:'bug',action:'status_changed',
        old_value:'new',old_value_label:'新建',new_value:'fixed',new_value_label:'已修复'},
      {...activity(32,1,'其他成员更新状态'),action:'status_changed',old_value:'new',new_value:'fixed'});
    const beforeBugReads = counts['/api/v1/projects/1/bugs'];
    messages.push({id:24,project_id:1,title:'评论提到了你',target_type:'task',target_id:5,target_title:'回归任务',comment_content:'刚刚收到的提及',created_at:'2026-11-04'});
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const change = history.locator('.task-activity-item').filter({has:page.locator('[data-message-id="32"]')});
    await change.waitFor();
    assert.match(await change.innerText(),/待开始.*已解决/s);
    const named = history.locator('.task-activity-item').filter({hasText:'新建功能的验收'});
    assert.match(await named.innerText(),/待开始.*已解决/s);
    assert.equal(counts['/api/v1/projects/1/bugs'],beforeBugReads,'a named event needs no full bug list');
    await page.waitForFunction(() => document.querySelector('#notificationBellBadge').textContent.trim() === '2');
    delayedProject = {personal:Promise.withResolvers(),history:Promise.withResolvers(),release:Promise.withResolvers()};
    const firstProjectRequest = pathname => page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === pathname && url.searchParams.get('project_id') === '1';
    });
    await Promise.all([firstProjectRequest('/api/v1/notifications'),firstProjectRequest('/api/v1/dashboard/activity'),
      page.evaluate(() => window.dispatchEvent(new Event('focus')))]);
    await page.locator('[aria-controls="globalProjectMenu"]').click();
    await page.locator('[data-switch-project="2"]').click();
    await tab('notifications').click();
    await history.locator('[data-message-id="41"]').waitFor();
    delayedProject.release.resolve();
    await Promise.all([delayedProject.history.promise,delayedProject.personal.promise]);
    await page.clock.runFor(100);
    assert.deepEqual(await history.locator('[data-message-id]').evaluateAll(items => items.map(item => item.dataset.messageId)),['41']);
    assert.equal(await page.locator('#notificationBellBadge').textContent(),'1');
    await tab('instrument').click();
    await page.waitForFunction(() => document.querySelector('[data-card-type="risk"] strong')?.textContent === '0',null,{timeout:5000});
    await tab('work').click();
    await todoCount(0);
    assert.doesNotMatch(await page.locator('#dashboardTodo').innerText(),/其他成员新增/);
    assert.deepEqual(errors,[]);
    console.log('PASS workbench tabs, group and verification statuses, delayed reads, access loss, report revisit, scoped notifications and activity');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
