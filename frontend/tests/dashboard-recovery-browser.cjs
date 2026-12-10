const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage({viewport:{width:1600,height:1000}});
 const user={id:1,username:'alice',display_name:'测试账号',company_role:'admin',status:'active'};
 let failures=1,bugReads=0;const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeView','dashboard');localStorage.setItem('activeProjectId','1');},user);
 await page.route('http://recovery.test/**',async route=>{
  const pathname=new URL(route.request().url()).pathname;
  if(pathname.startsWith('/api/')){
   if(pathname.endsWith('/dashboard-layout'))return route.fulfill({json:{version:0,cards:null,can_edit:true}});
   if(pathname==='/api/v1/projects/1/bugs'){bugReads++;if(failures-->0)return route.fulfill({status:503,json:{error:'用户信息暂时无法读取，请稍后重试'}});}
   return route.fulfill({json:{user,users:[user],token:'fixture',projects:[{id:1,name:'测试项目',owner_id:1}],members:[{user_id:1}],tasks:[{id:1,title:'待办任务',project_id:1,assignee_id:1,created_by:1,status:'new'}],bugs:[],test_cases:[],activity_logs:[],task_lists:[],modules:[],versions:[],jobs:[],test_runs:[],notifications:[],field_configurations:[]}});
  }
  const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
  return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
 });
 await page.goto('http://recovery.test/');await page.waitForLoadState('networkidle');
 await page.locator('.instrument-metrics').first().waitFor();assert(bugReads>=2,'initial transient error retried');
 const openTasks=page.locator('[data-card-type="open-tasks"] .instrument-metric-card strong');
 assert.equal(await openTasks.innerText(),'1');
 failures=100;const before=bugReads;await page.locator('[data-dashboard-widget-tab="instrument"]').click();
 await page.locator('[data-refresh-error]').waitFor();assert.equal(bugReads-before,3,'bounded retry');
 assert.equal(await openTasks.innerText(),'1','keep previously loaded content');
 const retry=page.locator('[data-instrument-retry]');
 assert.equal(await retry.isEnabled(),true);
 failures=0;await retry.click();await page.waitForLoadState('networkidle');
 assert.equal(await page.locator('[data-refresh-error]').count(),0);
 assert.equal(await openTasks.innerText(),'1');
 assert.deepEqual(errors,[]);
 console.log('PASS: initial temporary failure recovers automatically; persistent failure retains dashboard; refresh recovers.');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
