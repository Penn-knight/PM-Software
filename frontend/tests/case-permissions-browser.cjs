const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch({channel:'msedge',headless:true});
 try {
  const page = await browser.newPage({viewport:{width:1500,height:900}});
  const user = {id:3,username:'member',company_role:'member',status:'active'};
  page.setDefaultTimeout(8000);page.setDefaultNavigationTimeout(8000);
  let allowed=false, fail=false, writes=0;
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{
   localStorage.setItem('token','fixture'); localStorage.setItem('user',JSON.stringify(user));
   localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','testcases');
  },user);
  await page.route('https://**',r=>r.abort());
  await page.route('http://case-permissions.test/**',async route=>{
   const req=route.request(),p=new URL(req.url()).pathname;
   if(p.startsWith('/api/')) {
    if(req.method()==='POST' && /\/(assign|complete)$/.test(p))writes++;
    if(p.endsWith('/permissions')) {
     if(fail)return route.fulfill({status:503,json:{error:'暂时不可用'}});
     return route.fulfill({json:{permissions:[],matrix:{grants:{member:{'testcase:assign':allowed}}},editable_roles:[],effective_permissions:{'testcase:assign':allowed,'testcase:execute':allowed}}});
    }
    return route.fulfill({json:{token:'fixture',user,projects:[{id:1,name:'项目'}],users:[user],members:[{user_id:3}],modules:[{id:1,name:'季度'}],versions:[],tasks:[],bugs:[],jobs:[],task_lists:[],test_cases:[{id:1,project_id:1,module_id:1,title:'原始用例',status:'in_library'},{id:2,project_id:1,module_id:1,title:'执行副本',source_case_id:1,assignee_id:3,status:'execution_pending'}],steps_by_test_case:{},activity_logs:[]}});
   }
   return route.fulfill({path:path.join(process.cwd(),'frontend',p==='/'?'index.html':p)});
  });
  const enter=async()=>{await page.locator('.rail-item[data-view="testcases"]').click();await page.waitForLoadState('networkidle');};
  await page.goto('http://case-permissions.test/'); await enter();
  assert.equal(await page.locator('#assignLibraryCases').isVisible(),false);
  assert.equal(await page.locator('#caseLibraryRows [data-case-select]').count(),0);
  allowed=true; await enter();
  await page.locator('#assignLibraryCases').waitFor({state:'visible'});
  assert.equal(await page.locator('#assignLibraryCases').isVisible(),true);
  assert.equal(await page.locator('#caseLibraryRows [data-case-select]').count(),1);
  allowed=false; await enter();
  await page.locator('#assignLibraryCases').waitFor({state:'hidden'});
  assert.equal(await page.locator('#assignLibraryCases').isVisible(),false);
  await page.locator('[data-testcase-center-filter="responsible"]').click();
  await page.locator('#caseLibraryModules-responsible button').first().click();
  assert.equal(await page.locator('#completeLibraryCases').isVisible(),false);
  assert.equal(await page.locator('[data-case-execution-status]').isDisabled(),true);
  allowed=true; await enter();
  await page.locator('#completeLibraryCases').waitFor({state:'visible'});
  assert.equal(await page.locator('#completeLibraryCases').isVisible(),true);
  fail=true; await enter();
  await page.locator('#completeLibraryCases').waitFor({state:'hidden'});
  assert.equal(await page.locator('#completeLibraryCases').isVisible(),false,'permission read failures fail closed');
  assert.equal(writes,0); assert.deepEqual(errors,[]);
  console.log('PASS: saved permissions hide assignment/execution buttons, selection and status edits; grants, revocation and failed reads refresh correctly');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
