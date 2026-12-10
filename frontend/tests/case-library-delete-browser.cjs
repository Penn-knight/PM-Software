const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch({channel:'msedge',headless:true});
 try {
  for (const role of ['admin','owner','tester']) {
   const page = await browser.newPage({viewport:{width:1800,height:1000}});
   const user={id:1,username:'alice',display_name:'当前用户',company_role:role==='admin'?'admin':'member',status:'active'};
   const items=[1,2].map(id=>({id,project_id:1,module_id:1,title:`用例 ${id}`,priority:'P1',case_type:'functional',status:'in_library',created_by:1}));
   const calls=[],errors=[];let failOnce=true;
   page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
   await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','ai');},user);
   await page.route('https://**',r=>r.abort());
   await page.route('http://deletion.test/**',async route=>{
    const req=route.request(),p=new URL(req.url()).pathname;
    if(p.startsWith('/api/')) {
     let data={token:'fixture',user,projects:[{id:1,name:'项目',owner_id:role==='owner'?1:2}],users:[user],members:[{user_id:1,project_id:1,role}],modules:[{id:1,name:'绩效'}],versions:[],tasks:[],bugs:[],jobs:[],permissions:[],matrix:{grants:{}},effective_permissions:{'testcase:assign':true},test_cases:items,steps_by_test_case:{},activity_logs:[]};
     if(p.endsWith('/test-cases/delete') && req.method()==='POST') {
      const ids=req.postDataJSON().ids;calls.push(ids);
      if(failOnce){failOnce=false;return route.fulfill({status:403,json:{error:'整批删除失败'}});}
      await new Promise(resolve=>setTimeout(resolve,300));
      const selected=items.filter(i=>ids.includes(i.id));
      selected.forEach(item=>{item.status='deprecated';});data={test_cases:selected};
     }
     if(req.method()==='DELETE') throw new Error('Must use one batch request');
     return route.fulfill({json:data});
    }
    const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
    await route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
   });
   await page.goto('http://deletion.test/');await page.waitForLoadState('networkidle');
   await page.locator('.rail-item[data-view="testcases"]').click();
   
   const button=page.locator('#deleteLibraryCases');
   assert.equal(await button.isVisible(),false);
   await page.locator('#caseLibraryWorkspace [data-case-select-all]').check();
   if(role==='tester'){assert.equal(await button.isVisible(),false);await page.close();continue;}
   await button.waitFor();assert.match(await button.getAttribute('title'),/2 条/);
   page.once('dialog',d=>d.dismiss());await button.click();assert.deepEqual(calls,[]);
   await page.locator('#caseLibraryWorkspace [data-case-select-all]').uncheck();assert.equal(await button.isVisible(),false);
   await page.locator('#caseLibraryWorkspace [data-case-select-all]').check();
   await button.hover();
   if(role==='admin')await page.screenshot({path:'.cache/case-library-delete.png'});
   page.once('dialog',d=>d.accept());await button.click();
   await page.waitForFunction(()=>!document.querySelector('#deleteLibraryCases').disabled);
   assert.deepEqual(calls,[[1,2]]);
   assert.equal(await page.locator('#caseLibraryRows [data-case-select]:checked').count(),2);
   await page.evaluate(()=>{
    window.caseRowCounts=[];
    new MutationObserver(()=>window.caseRowCounts.push(document.querySelectorAll('#caseLibraryRows [data-case-select]').length))
      .observe(document.querySelector('#caseLibraryRows'),{childList:true});
   });
   page.once('dialog',d=>d.accept());await button.click();
   await page.locator('#caseLibraryWorkspace').waitFor({state:'hidden'});
   assert.deepEqual(calls,[[1,2],[1,2]]);assert.equal(await button.isVisible(),false);
   assert.deepEqual(await page.evaluate(()=>window.caseRowCounts),[0]);
   assert.deepEqual(errors,[]);await page.close();
  }
  console.log('PASS: role visibility, select all, cancel, atomic batch failure, retry and single list refresh');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
