const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const baseline = process.argv.includes('--baseline');
(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:1000}});
    const user = {id:1,username:'admin',display_name:'测试管理员',company_role:'admin',status:'active'};
    let slow = false, external = 0, failure = '';
    let scriptGate;
    let authGate;
    let directoryGate;
    const prematureRequests = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      if (!localStorage.getItem('token')) {
        localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
        localStorage.setItem('activeProjectId:1','1');localStorage.setItem('activeView','dashboard');
      }
    },user);
    await page.route('https://**',async route=>{external++;if(slow)await new Promise(r=>setTimeout(r,2200));await route.abort();});
    await page.route('http://startup.test/**',async route=>{
      const {pathname,searchParams}=new URL(route.request().url());
      if (route.request().isNavigationRequest() && pathname === '/') prematureRequests.length = 0;
      if (pathname === '/app.js' && scriptGate) await scriptGate;
      if(pathname.startsWith('/api/')) {
        const directory = pathname === '/api/v1/projects';
        const auth = pathname === '/api/v1/auth/refresh';
        if (directoryGate && directory) await directoryGate.promise;
        if ((directoryGate || authGate) && (/^\/api\/v1\/(projects|tasks|bugs)\/\d+/.test(pathname) || searchParams.has('project_id'))) {
          prematureRequests.push(route.request().url());
        }
        if(auth && authGate) await authGate;
        if(auth && failure==='offline')return route.abort();
        if(auth && failure==='unauthorized')return route.fulfill({status:401,contentType:'application/json',body:'{"error":"expired"}'});
        if(directory && failure==='secondary')return route.fulfill({status:503,contentType:'application/json',body:'{"error":"temporarily unavailable"}'});
        // Session and directory checks must complete before cached content can be shown.
        if(slow && !auth && !directory)await new Promise(r=>setTimeout(r,1800));
        const data={user,token:'fixture',projects:[{id:1,name:'启动性能项目',owner_id:1}],users:[user],members:[{user_id:1}],tasks:[{id:1,title:'刷新验证任务',project_id:1,status:'new',priority:'P2',created_by:1,assignee_id:1}],bugs:[{id:2,title:'刷新验证缺陷',project_id:1,status:'new',priority:'P2',severity:'major',created_by:1,assignee_id:1}],task_lists:[],permissions:[],modules:[],versions:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[],field_configurations:[]};
        if (directory) data.permission_actor_id = user.id;
        return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
      }
      const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
      return route.fulfill({contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain',body:fs.readFileSync(file)});
    });
    await page.goto('http://startup.test/');
    await page.locator('.instrument-metrics').waitFor();
    await page.waitForFunction(()=>localStorage.getItem('workspace-bootstrap:1:1:v3'));
    await page.waitForTimeout(150);
    slow=true;external=0;
    const start=Date.now();
    await page.reload({waitUntil:'commit'});
    await page.locator('.instrument-metrics').waitFor();
    const visibleMs=Date.now()-start;
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({baseline,slowBusinessAPI:1800,slowCDN:2200,refreshContentMs:visibleMs,externalRequests:external}));
    if(!baseline){assert.equal(external,0);assert(visibleMs<1800,'cached dashboard must display before slow API returns');}
    await page.waitForTimeout(2200);
    assert(await page.locator('.instrument-metrics').isVisible());
    if(!baseline){
      const timings=[];
      for(const [view,selector,title] of [['tasks','#taskRows','刷新验证任务'],['bugs','#bugRows','刷新验证缺陷'],['projects','#projectRows','启动性能项目']]){
        await page.locator(`.rail-item[data-view="${view}"]`).click();
        const sidebarWidth = await page.locator('.side-panel').evaluate(el => el.getBoundingClientRect().width);
        let releaseScript;
        scriptGate = new Promise(resolve => { releaseScript = resolve; });
        const started=Date.now();
        await page.reload({waitUntil:'commit'});
        try {
          await page.locator('#globalProjectSwitcher').waitFor({state:'attached'});
          assert.equal(await page.evaluate(()=>document.body.dataset.activeView),view);
          assert.equal(await page.locator('#globalProjectSwitcher').isVisible(),false);
          assert.equal(await page.locator('#pageTitle').isVisible(),false);
          assert.equal(await page.locator('.project-scope-section p').isVisible(),false);
          assert.equal(await page.locator('.side-panel').evaluate(el => el.getBoundingClientRect().width),sidebarWidth);
        } finally { releaseScript(); scriptGate = null; }
        await page.locator(`${selector} tr`).filter({hasText:title}).first().waitFor({timeout:5000});
        assert.equal(await page.locator('#globalProjectSwitcher').isVisible(),true);
        assert.equal(await page.locator('.rail-brand-name').textContent(),'启动性能项目');
        assert.equal(await page.locator('.side-panel').evaluate(el => el.getBoundingClientRect().width),sidebarWidth);
        const ms=Date.now()-started;
        assert(ms<1800,`${view} must display before slow API returns`);
        timings.push({view,refreshContentMs:ms});
      }
      console.log(JSON.stringify({cachedLists:timings}));
      // Even a fresh legacy directory and warm row snapshots cannot grant access.
      await page.locator('.rail-item[data-view="tasks"]').click();
      await page.evaluate(() => {
        localStorage.setItem('activeProjectId','1');
        localStorage.setItem('project-directory:1:all:v1',JSON.stringify({
          savedAt:Date.now(), data:[{id:1,name:'启动性能项目',owner_id:1}],
        }));
      });
      directoryGate = Promise.withResolvers();
      try {
        await Promise.all([
          page.waitForRequest('http://startup.test/api/v1/projects'),
          // refreshAll starts health after auth, while the directory is still pending.
          page.waitForRequest('http://startup.test/api/v1/health'),
          page.reload({waitUntil:'domcontentloaded'}),
        ]);
        assert.equal(await page.locator('#globalProjectSwitcher').isVisible(),false);
        assert.equal(await page.locator('.instrument-metrics').count(),0);
        for (const [selector,title] of [['.rail-brand-name','启动性能项目'],['#projectRows','启动性能项目'],['#taskRows','刷新验证任务'],['#bugRows','刷新验证缺陷']]) {
          assert.equal((await page.locator(selector).textContent()).includes(title),false,`unexpected cached content in ${selector}`);
        }
        assert.deepEqual(prematureRequests,[]);
      } finally { directoryGate.resolve(); directoryGate = null; }
      await page.locator('#taskRows tr').filter({hasText:'刷新验证任务'}).first().waitFor({timeout:5000});
      assert.equal(await page.locator('.rail-brand-name').textContent(),'启动性能项目');
      assert.equal(await page.evaluate(()=>document.body.dataset.activeView),'tasks');
      slow=false;
      // pagehide can persist a final snapshot. Remove it in the next document
      // before application scripts run to simulate a first visit on this device.
      await page.addInitScript(() => {
        for (const key of Object.keys(localStorage)) {
          if (/^(workspace-bootstrap|task-center-bootstrap|project-directory):/.test(key)) localStorage.removeItem(key);
        }
      });
      let releaseAuth;
      authGate = new Promise(resolve => { releaseAuth = resolve; });
      try {
        // The directory must run in parallel, but its result cannot precede authentication.
        await Promise.all([
          page.waitForResponse('http://startup.test/api/v1/projects'),
          page.waitForRequest('http://startup.test/api/v1/auth/refresh'),
          page.reload({waitUntil:'domcontentloaded'}),
        ]);
        await page.waitForFunction(() => !document.body.classList.contains('restoring-navigation'));
        assert.equal(await page.locator('#pageTitle').textContent(),'任务管理');
        assert.equal(await page.locator('#globalProjectSwitcher').isVisible(),false);
        await page.locator('.rail-item[data-view="bugs"]').click();
        assert.deepEqual(prematureRequests,[]);
      } finally { releaseAuth(); authGate = null; }
      await page.locator('#globalProjectSwitcher').waitFor();
      assert.equal(await page.locator('.rail-brand-name').textContent(),'启动性能项目');
      assert.equal(await page.evaluate(()=>document.body.dataset.activeView),'bugs');
      await page.locator('.rail-item[data-view="tasks"]').click();
      for(const mode of ['offline','secondary']){
        failure=mode;
        await page.reload();
        await page.waitForTimeout(150);
        assert.equal(await page.evaluate(()=>localStorage.getItem('token')),'fixture',`${mode} must not sign out the user`);
        assert.equal(await page.evaluate(()=>document.body.dataset.activeView),'tasks');
      }
      failure='unauthorized';
      await page.reload();
      await page.waitForFunction(()=>document.body.dataset.activeView==='login');
      assert.equal(await page.evaluate(()=>localStorage.getItem('token')),null);
      assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('project-dashboard-snapshot:'))),false);
      console.log('PASS: interrupted reloads, navigation during auth, transient failures and rejected sessions');
      assert.deepEqual(errors,[]);
    }
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
