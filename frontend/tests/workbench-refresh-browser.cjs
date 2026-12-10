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
    let delayedProject = null;
    const messages = [
      {id:21,project_id:1,title:'任务指派',content:'已读的任务指派',read_at:'2026-11-01',created_at:'2026-11-01'},
      {id:22,project_id:1,title:'用例指派',content:'未读的用例指派',created_at:'2026-11-02'},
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
        const isTodo = url.pathname.endsWith('/my-work');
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
          tasks:currentTasks, bugs:currentBugs, verify_bugs:[], test_cases:[], task_lists:[], permissions:[],
          task_groups:taskGroups, bug_groups:[{id:11,project_id:1,bug_list_id:1,name:'待开始'}],
          modules:[], versions:[], test_runs:[], activity_logs:[], notifications:[], field_configurations:[],
          report:{project_id:1,total_work_items:tasks.length+bugs.length,open_work_items:currentTasks.length+currentBugs.length,
            summary:{tasks_total:tasks.length,bugs_total:bugs.length,task_status_distribution:distribution(tasks),bug_status_distribution:distribution(bugs)},
            sections:[['task_status',tasks],['bug_status',bugs]].map(([key,rows]) => ({key,title:key,items:Object.entries(distribution(rows)).map(([key,count]) => ({key,count,label:({new:'新建',done:'已完成',closed:'已关闭',in_progress:'进行中'})[key],percent:100}))}))}};
        return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
      }
      const file = path.join(process.cwd(),'frontend',url.pathname === '/' ? 'index.html' : url.pathname);
      return route.fulfill({contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});
    });
    const tab = name => page.locator(`[data-dashboard-widget-tab="${name}"]`);
    const todoCount = n => page.waitForFunction(n => document.querySelector('.todo-stats strong')?.textContent === String(n),n);
    await page.goto('http://workbench.test/');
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
    await tab('work').click(); await todoCount(3);
    const rowHeight = locator => locator.first().evaluate(el => el.getBoundingClientRect().height);
    const todoTable = page.locator('#dashboardTodo .todo-table');
    const todoHeaderHeight = await rowHeight(todoTable.locator('thead tr'));
    const todoRowHeights = await Promise.all(['任务','缺陷'].map(kind =>
      rowHeight(todoTable.locator('tbody tr').filter({has:page.getByRole('cell',{name:kind,exact:true})}))
    ));
    await page.locator('.rail-item[data-view="tasks"]').click();
    const taskHeaderHeight = await rowHeight(page.locator('#taskTable thead tr:visible'));
    const taskRowHeight = await rowHeight(page.locator('#taskRows tr[data-task-id]:visible'));
    assert(taskRowHeight > 0 && taskHeaderHeight > 0);
    assert.deepEqual([todoHeaderHeight,...todoRowHeights],[taskHeaderHeight,taskRowHeight,taskRowHeight]);
    console.log(`Task Center and My To-do: header ${taskHeaderHeight}px, task and defect rows ${taskRowHeight}px`);
    await page.locator('.rail-item[data-view="dashboard"]').click();
    await tab('reports').click(); await page.locator('#dashboardProjectReportSections .report-section').first().waitFor();
    // Another client deletes a task and completes the remaining task/bug.
    tasks = [{...tasks[1],status:'done'}]; bugs = [{...bugs[0],status:'closed'}];
    await tab('work').click(); await todoCount(0);
    assert.equal(await page.locator('#dashboardTodo .todo-table tbody tr').count(),0);
    await tab('instrument').click();
    await page.waitForFunction(() => document.querySelector('.instrument-metrics strong')?.textContent === '0');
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
    await tab('work').click(); await todoCount(1);
    tasks = [];
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await todoCount(0);
    tasks = [{id:5,project_id:1,title:'其他成员新增',due_date:'2020-02-01',status:'new',assignee_id:1}];
    await page.clock.fastForward(31000);
    await todoCount(1);
    await tab('notifications').click();
    const inboxTabs = page.locator('.message-tabs');
    const inbox = page.locator('#dashboardNotificationList');
    const history = page.locator('#instrumentActivity');
    const allTab = inboxTabs.getByRole('button',{name:'全部通知'});
    const unreadTab = inboxTabs.getByRole('button',{name:/^未读/});
    const mentionsTab = inboxTabs.getByRole('button',{name:/^@我的/});
    const visibleMessageIDs = () => inbox.locator('[data-notification-open]').evaluateAll(buttons =>
      buttons.map(button => Number(button.dataset.notificationOpen)).sort((a,b) => a-b));
    await history.locator('[data-message-id="31"]').waitFor();
    assert.equal(await allTab.getAttribute('aria-pressed'),'true');
    assert.equal(await inbox.isVisible(),false);
    projectActivities.unshift(activity(32,1,'重新聚焦后新增的任务'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await history.locator('[data-message-id="32"]').waitFor();
    await unreadTab.click();
    await inbox.getByText('未读的用例指派').waitFor();
    assert.equal(await history.isVisible(),false);
    assert.deepEqual(await visibleMessageIDs(),[22]);
    messages.push({id:24,project_id:1,title:'评论提到了你',target_type:'task',target_id:5,target_title:'回归任务',comment_content:'刚刚收到的提及',created_at:'2026-11-04'});
    await mentionsTab.click();
    await inbox.getByText('刚刚收到的提及').waitFor();
    assert.deepEqual(await visibleMessageIDs(),[23,24]);
    messages.push({id:26,project_id:1,title:'评论提到了你',target_type:'task',target_id:5,target_title:'回归任务',comment_content:'停留在页签时收到的提及',created_at:'2026-11-05'});
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await inbox.getByText('停留在页签时收到的提及').waitFor();
    assert.equal(await mentionsTab.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await visibleMessageIDs(),[23,24,26]);
    delayedProject = {personal:Promise.withResolvers(),history:Promise.withResolvers(),release:Promise.withResolvers()};
    const firstProjectRequest = pathname => page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === pathname && url.searchParams.get('project_id') === '1';
    });
    await Promise.all([firstProjectRequest('/api/v1/notifications'),page.evaluate(() => window.dispatchEvent(new Event('focus')))]);
    await Promise.all([firstProjectRequest('/api/v1/dashboard/activity'),allTab.click()]);
    await page.locator('[aria-controls="globalProjectMenu"]').click();
    await page.locator('[data-switch-project="2"]').click();
    await tab('notifications').click();
    await allTab.click();
    await history.locator('[data-message-id="41"]').waitFor();
    delayedProject.release.resolve();
    await Promise.all([delayedProject.history.promise,delayedProject.personal.promise]);
    await page.clock.runFor(100);
    assert.deepEqual(await history.locator('[data-message-id]').evaluateAll(items => items.map(item => item.dataset.messageId)),['41']);
    await mentionsTab.click();
    await inbox.getByText('第二个项目的提及').waitFor();
    assert.deepEqual(await visibleMessageIDs(),[25]);
    await tab('instrument').click();
    await page.waitForFunction(() => document.querySelector('.instrument-metrics strong')?.textContent === '0',null,{timeout:5000});
    assert.deepEqual(errors,[]);
    console.log('PASS workbench tabs, deletion/status refresh, report revisit, scoped notifications and mention refresh');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
