const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  let releaseAuth = () => {};
  try {
    const page = await browser.newPage({viewport:{width:1600,height:1000}}), errors = [];
    const user = {id:1,username:'admin',display_name:'测试成员',company_role:'admin',status:'active'};
    const grants = {'bug:create':true,'bug:group_create':true,'field:update':true};
    let lists = [{id:10,project_id:1,name:'2026年',parent_id:0,created_by:1},{id:11,project_id:1,name:'1.7.2.0版本',parent_id:10,created_by:1}];
    let groups = ['待开始','进行中','已解决','延期中','已关闭'].map((name,i)=>({id:101+i,project_id:1,bug_list_id:11,name,sort_order:i+1}));
    let holdAuth = false, authGate, authHeld = false;
    const delayAuth = () => {holdAuth=true;authHeld=false;authGate=new Promise(resolve=>releaseAuth=resolve);};
    const resumeAuth = () => {holdAuth=false;authHeld=false;releaseAuth();};
    const cacheKey = 'workspace-bootstrap:1:1:v3';
    await page.addInitScript(user=>{
      if(!localStorage.getItem('token')) {
        localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
        localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','bugs');
      }
    },user);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://**',route=>route.abort());
    await page.route('http://bug-startup.test/**',async route=>{
      const p = new URL(route.request().url()).pathname;
      if(p.startsWith('/api/')) {
        if(p==='/api/v1/auth/refresh'&&holdAuth){authHeld=true;await authGate;}
        return route.fulfill({json:{user,token:'fixture',users:[user],projects:[{id:1,name:'测试项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],
          members:[{user_id:1}],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,
          bug_lists:lists,bug_groups:groups,tasks:[],bugs:[],task_lists:[],task_groups:[],task_custom_fields:[],field_configurations:[],
          versions:[],modules:[],notifications:[],activity_logs:[],comments:[],attachments:[],test_cases:[],test_runs:[]}});
      }
      const file = path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
      return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
    });
    await page.goto('http://bug-startup.test/');
    await page.waitForFunction(key=>{
      const s=JSON.parse(localStorage.getItem(key)||'{}');return s.bugLists?.length===2&&s.bugGroups?.length===5;
    },cacheKey);
    await page.waitForLoadState('networkidle');
    delayAuth();
    lists[1].name='1.7.3.0版本';groups[1].name='联调中';
    const start=Date.now();
    await page.reload({waitUntil:'domcontentloaded'});
    const child=page.locator('[data-bug-list-id="11"]');
    await child.getByText('1.7.2.0版本',{exact:true}).waitFor({timeout:1500});
    const visibleMs=Date.now()-start;
    assert(authHeld,'cached tree must be visible before authentication and list APIs return');
    await page.locator('[data-bug-list-id="10"]').getByText('2026年',{exact:true}).waitFor();
    await child.click();
    assert.equal(await page.locator('[data-bug-group-heading]').count(),5,'cached groups must be available with the tree');
    await page.locator('[data-bug-group-heading="102"]').getByText('进行中',{exact:true}).waitFor();
    resumeAuth();
    await child.getByText('1.7.3.0版本',{exact:true}).waitFor();
    await page.locator('[data-bug-group-heading="102"]').getByText('联调中',{exact:true}).waitFor();
    await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)||'{}').bugLists?.[1]?.name==='1.7.3.0版本',cacheKey);
    await page.waitForLoadState('networkidle');

    // A confirmed empty result replaces the snapshot instead of resurrecting deleted lists.
    lists=[];groups=[];
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(key=>{
      const s=JSON.parse(localStorage.getItem(key)||'{}');return Array.isArray(s.bugLists)&&s.bugLists.length===0&&s.bugGroups.length===0;
    },cacheKey);
    assert.equal(await page.locator('[data-bug-list-id]').count(),0);
    await page.waitForLoadState('networkidle');
    delayAuth();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.body.dataset.activeView==='bugs');
    assert.equal(await page.locator('[data-bug-list-id]').count(),0);
    resumeAuth();await page.waitForLoadState('networkidle');

    // Populate only another account/project's snapshot and hold all authoritative startup reads.
    await page.evaluate(key=>{
      const s=JSON.parse(localStorage.getItem(key));
      s.bugLists=[{id:10,project_id:1,parent_id:0,name:'其他账号的清单'}];localStorage.setItem(key,JSON.stringify(s));
      localStorage.setItem('user',JSON.stringify({id:2,username:'member',company_role:'member',status:'active'}));
      localStorage.setItem('token','account-2');
    },cacheKey);
    delayAuth();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.body.dataset.activeView==='bugs');
    assert.equal(await page.locator('[data-bug-list-id]').count(),0,'another account cannot restore this tree');
    // Changing project also must not restore project one's snapshot.
    await page.evaluate(user=>{localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','2');},user);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.body.dataset.activeView==='bugs');
    assert.equal(await page.locator('[data-bug-list-id]').count(),0,'another project cannot restore this tree');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({cachedTreeVisibleMs:visibleMs,beforeNetwork:true,groupsRestored:true,serverRefresh:true,deletedListsStayDeleted:true,accountAndProjectIsolation:true}));
  } finally {releaseAuth();await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
