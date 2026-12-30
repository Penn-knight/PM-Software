const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const page = await browser.newPage();
    const user = {id:1, username:'admin', company_role:'admin', status:'active'};
    const tasks = [{id:17, project_id:1, title:'工作台任务', assignee_id:1, status:'new'}];
    const requests = [];
    let directoryProjectID = 1;
    let gate, taskProjectionGate, historyGate, startupGate, forbidden = false, historyDenied = false, tasksUnavailable = false, historyUnavailable = false;
    await page.addInitScript(user => {
      const otherAccount = location.search === '?other';
      localStorage.setItem('token',otherAccount ? 'fixture2' : 'fixture');
      localStorage.setItem('user',JSON.stringify(otherAccount ? {...user,id:2,username:'other'} : user));
      localStorage.setItem('activeProjectId','1');
      localStorage.setItem('activeView',location.search === '?restore' ? 'projects' : location.search ? 'dashboard' : 'settings');
      window.instrumentReads = [];
      const fetch = window.fetch;
      window.fetch = function(url, options) {
        const resource = new URL(url, location.href);
        if (options?.cache === 'no-store' && /^\/api\/v1\/projects\/1\/(tasks|bugs|test-cases|activity-logs|task-groups|bug-groups|versions)$/.test(resource.pathname)) {
          window.instrumentReads.push(resource.pathname + resource.search);
        }
        return fetch.apply(this, arguments);
      };
    }, user);
    await page.route('http://dashboard.test/**', async route => {
      const {pathname, searchParams} = new URL(route.request().url());
      if (pathname.startsWith('/api/')) {
        requests.push(pathname);
        if (pathname.endsWith('/dashboard-layout')) return route.fulfill({json:{version:0,cards:null,can_edit:true}});
        if (pathname === '/api/v1/auth/refresh' && startupGate) await startupGate.promise;
        if (pathname === '/api/v1/projects/1/tasks' && searchParams.get('view') === 'instrument') {
          if (taskProjectionGate) await taskProjectionGate.promise;
          if (tasksUnavailable) return route.fulfill({status:503, json:{error:'任务暂时不可用'}});
        }
        if (pathname === '/api/v1/projects/1/bugs') {
          if (gate) await gate.promise;
          if (forbidden) return route.fulfill({status:403, json:{error:'无权读取项目'}});
        }
        if (pathname === '/api/v1/projects/1/activity-logs' && historyGate) {
          await historyGate.promise;
          if (historyDenied) return route.fulfill({status:403,json:{error:'无权读取项目'}});
          if (historyUnavailable) return route.fulfill({status:503,json:{error:'缺陷历史暂时不可用'}});
        }
        const otherAccount = route.request().headers().authorization === 'Bearer fixture2';
        return route.fulfill({json:{
          user:otherAccount ? {...user,id:2,username:'other'} : user, token:otherAccount ? 'fixture2' : 'fixture',
          projects:[{id:directoryProjectID,name:'测试项目',owner_id:1}], users:[user], members:[],
          tasks:otherAccount ? [] : tasks, bugs:[], test_cases:[], activity_logs:pathname.endsWith('/my-work') ? [
            {id:1,target_type:'bug',target_id:1,project_id:1},
            {id:2,target_type:'ai_generation_job',target_id:2,project_id:1},
          ] : [], task_groups:[], bug_groups:[], task_lists:[],
          modules:[], versions:[], test_runs:[], notifications:[], field_configurations:[],
        }});
      }
      const file = path.join(__dirname,'..',pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({body:await fs.readFile(file),contentType:({
        '.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml',
      })[path.extname(file)] || 'application/octet-stream'});
    });
    const switchTo = view => page.locator(`.rail-item[data-view="${view}"]`).click();
    const reads = () => page.evaluate(() => window.instrumentReads.length);
    const ready = () => page.locator('#projectInstrument:not([aria-busy]) [data-card-type="risk"] .instrument-metric-card').waitFor();
    await page.goto('http://dashboard.test/');
    await page.waitForLoadState('networkidle');
    const hidden = await reads();
    gate = Promise.withResolvers();
    taskProjectionGate = Promise.withResolvers();
    historyGate = Promise.withResolvers();
    await switchTo('dashboard');
    await page.locator('#projectInstrument[aria-busy="true"]').waitFor();
    await switchTo('settings');
    await switchTo('dashboard');
    // The other view already loaded the unfiltered task and empty defect lists.
    // Their real counts must be usable while both new projections are withheld.
    const metrics = page.locator('#projectInstrument .instrument-metrics');
    const openTasks = metrics.locator('.instrument-metric-card').filter({hasText:'未完成任务'});
    const openBugs = metrics.locator('.instrument-metric-card').filter({hasText:'未关闭缺陷'});
    await openTasks.getByText('1',{exact:true}).waitFor({timeout:4000});
    assert.equal(await openBugs.locator('strong').textContent(), '0');
    taskProjectionGate.resolve();
    gate.resolve();
    await page.locator('#projectInstrument .release-health-grid').first().waitFor({timeout:4000});
    assert.equal(await metrics.locator('.instrument-metric-card').filter({hasText:'风险事项'}).isVisible(),true);
    assert.equal(await page.locator('#projectInstrument .instrument-trend').count(),0);
    assert.equal(await page.locator('#projectInstrument').getAttribute('aria-busy'),'true');
    const distribution = page.locator('#projectInstrument [data-distribution-mode="severity"]');
    await distribution.click();
    await distribution.evaluate(button => { window.activeDistribution = button; });
    const datePicker = page.locator('#projectInstrument [data-range-picker]');
    await datePicker.click();
    const start = page.locator('.global-date-panel [data-global-date-field="startDate"]');
    await start.fill('2026/11/01');
    historyGate.resolve();
    await ready();
    assert.equal(await distribution.evaluate(button => button === window.activeDistribution && button.getAttribute('aria-pressed') === 'true'),true);
    assert.equal(await datePicker.getAttribute('aria-expanded'),'true');
    assert.equal(await start.evaluate(input => input === document.activeElement && input.value === '2026/11/01'),true);
    await page.locator('.global-date-panel-cancel').click();
    const range = datePicker.locator('span');
    const originalRange = await range.innerText();
    await datePicker.click();
    const days = page.locator('.global-date-panel-day:not(.is-outside)');
    const from = await days.nth(10).getAttribute('data-date');
    const to = await days.nth(13).getAttribute('data-date');
    await days.nth(10).click();
    await days.nth(13).click();
    assert.equal(await range.innerText(), originalRange);
    assert.equal(await datePicker.getAttribute('aria-expanded'), 'true');
    await page.mouse.click(10, 5);
    await page.locator('.global-date-panel').waitFor({state:'detached'});
    assert.equal(await range.innerText(), from + ' ~ ' + to);
    const initial = (await reads()) - hidden;
    const expectedSources = ['tasks?view=instrument','bugs?view=instrument','test-cases?view=instrument','activity-logs?view=instrument','task-groups','bug-groups'];
    assert.deepEqual(await page.evaluate(() => window.instrumentReads.map(url => url.split('/').pop()).sort()), expectedSources.sort());
    await page.evaluate(() => { window.initialMetrics = document.querySelector('.instrument-metrics'); });
    await switchTo('settings');
    await switchTo('dashboard');
    await ready();
    const warm = (await reads()) - initial - hidden;
    const sameDOM = await page.evaluate(() => window.initialMetrics === document.querySelector('.instrument-metrics'));
    assert.equal(await range.innerText(), from + ' ~ ' + to, 'manual dates survive a refresh');
    // Another client completes the task. A slow trend must not block a warm refresh.
    historyGate = Promise.withResolvers();
    tasks[0].status = 'done';
    await switchTo('settings');
    await switchTo('dashboard');
    await openTasks.getByText('0',{exact:true}).waitFor({timeout:4000});
    assert.equal(await page.locator('#projectInstrument').getAttribute('aria-busy'),'true');
    await page.locator('#projectInstrument [data-drill="task-status:已完成"]').click();
    const dialog = page.locator('dialog[data-instrument-drilldown][open]');
    await dialog.getByText('工作台任务',{exact:true}).waitFor();
    tasks[0].title = '更新后的任务';
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await dialog.getByText('更新后的任务',{exact:true}).waitFor({timeout:4000});
    await dialog.locator('[data-drilldown-close]').click();
    historyGate.resolve();
    await ready();
    // History can also fail independently. Keep the newly reopened task visible.
    historyUnavailable = true;
    tasks[0].status = 'new';
    await page.locator('[data-dashboard-widget-tab="instrument"]').click();
    await page.locator('#projectInstrument [data-refresh-error]').filter({hasText:'缺陷历史读取失败'}).waitFor();
    assert.equal(await openTasks.locator('strong').innerText(),'1');
    historyUnavailable = false;
    await page.locator('#projectInstrument [data-instrument-retry]').click();
    await ready();
    forbidden = true;
    await page.locator('[data-dashboard-widget-tab="instrument"]').click();
    const retry = page.locator('#projectInstrument').getByRole('button', {name:'重试'});
    await retry.waitFor();
    assert.equal(await page.locator('#projectInstrument .instrument-metrics').count(),0);
    forbidden = false;
    await retry.click();
    await ready();
    // A transient failure can leave the previous result on screen. A later
    // denial from a sibling request must revoke that result and its snapshot.
    gate = Promise.withResolvers();
    forbidden = tasksUnavailable = true;
    await page.locator('[data-dashboard-widget-tab="instrument"]').click();
    await page.locator('#projectInstrument [data-refresh-error]').waitFor();
    assert.equal(await metrics.first().isVisible(),true);
    gate.resolve();
    await retry.waitFor();
    assert.equal(await metrics.count(),0);
    assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('project-dashboard-snapshot:')).length),0);
    forbidden = tasksUnavailable = false;
    await retry.click();
    await ready();
    const beforeTodo = requests.length;
    Object.assign(tasks[0], {title:'最新指派任务', status:'new'});
    await page.locator('[data-dashboard-widget-tab="work"]').click();
    await page.locator('#dashboardTodo').getByRole('button', {name:'最新指派任务'}).waitFor();
    const todoReads = requests.slice(beforeTodo).filter(path => /\/(my-work|bugs|ai\/jobs)$/.test(path));
    console.log(JSON.stringify({hiddenInstrumentReads:hidden, rapidEntryReads:initial, warmRevalidationReads:warm, reusedMetricDOM:sameDOM, todoReads}));
    assert.equal(hidden,0);
    assert.equal(initial,6);
    assert.equal(warm,6);
    assert.equal(sameDOM,true);
    assert.deepEqual(todoReads,['/api/v1/dashboard/my-work']);
    // Restoring a session rotates its bearer while the initial project read is in flight.
    // The renewed credential belongs to the same user and project.
    await page.evaluate(() => sessionStorage.clear());
    gate = Promise.withResolvers();
    await page.goto('http://dashboard.test/?cold');
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/api/v1/projects')));
    gate.resolve();
    await ready();
    const coldReads = await reads();
    console.log(JSON.stringify({restoredSessionInstrumentReads:coldReads}));
    assert.equal(coldReads,6);
    // The previous account has a recent snapshot for this very project.
    // The new account must see only its own confirmed values, even before history arrives.
    gate = Promise.withResolvers();
    historyGate = Promise.withResolvers();
    await page.goto('http://dashboard.test/?other');
    await openTasks.getByText('0',{exact:true}).waitFor({timeout:4000});
    assert.equal(await openBugs.locator('strong').textContent(), '—');
    assert.equal(await page.locator('#projectInstrument .release-health-grid').count(),0);
    gate.resolve();
    await page.locator('#projectInstrument .release-health-grid').first().waitFor();
    historyDenied = true;
    historyGate.resolve();
    await retry.waitFor();
    assert.equal(await metrics.count(),0);
    assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('project-dashboard-snapshot:')).length),0);
    // Chrome can still report hidden while a restored window handles navigation.
    // Keep startup authentication and history pending until the first click mounts.
    historyDenied = false;
    startupGate = Promise.withResolvers();
    historyGate = Promise.withResolvers();
    await page.goto('http://dashboard.test/?restore');
    await page.locator('#projectsView.active').waitFor();
    const initialShape = await page.evaluate(() => {
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.querySelector('.rail-item[data-view="dashboard"]').click();
      return Boolean(document.querySelector('#dashboardView.active #projectInstrument .instrument-metrics'));
    });
    assert.equal(initialShape,true,'explicit first navigation mounts even before Chrome marks the window visible');
    // The old preferred project has disappeared. The directory's replacement
    // must mount even if Chrome has not yet delivered visibilitychange.
    directoryProjectID = 2;
    startupGate.resolve();
    await page.waitForFunction(() => !!sessionStorage.getItem('project-dashboard-snapshot:1:2:v1'), undefined, {timeout:4000});
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    historyGate.resolve();
    await ready();
    await page.clock.setFixedTime(new Date('2026-12-16T15:59:00Z'));
    await page.locator('#projectInstrument [data-range="7"]').click();
    assert.equal(await range.innerText(),'2026-12-10 ~ 2026-12-16');
    await page.clock.setFixedTime(new Date('2026-12-16T16:01:00Z'));
    await page.locator('[data-dashboard-widget-tab="instrument"]').click();
    await page.locator('#projectInstrument [data-range-picker] span').filter({hasText:'2026-12-11 ~ 2026-12-17'}).waitFor({timeout:4000});
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
