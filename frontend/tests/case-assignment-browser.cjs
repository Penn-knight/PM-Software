const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch({channel:'msedge',headless:true});
 try {
  const page = await browser.newPage({viewport:{width:1800,height:1000}});
  let user = {id:1,username:'alice',display_name:'当前用户',company_role:'admin',status:'active'};
  const items = [1,2].map(id=>({id,project_id:1,module_id:1,title:`用例 ${id}`,priority:'P1',case_type:'functional',status:'in_library',created_by:1,assignee_id:0}));
  const originals=structuredClone(items),steps={1:[{action:'进入绩效页面',expected_result:'显示绩效'}],2:[{action:'计算绩效',expected_result:'显示总分'}]};
  const logs=[],calls=[],completeCalls=[],errors=[]; let failOnce=true,failCompletionOnce=true;
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');if(!localStorage.getItem('user'))localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','ai');},user);
  await page.route('https://**',r=>r.abort());
  const selectCategory=async filter=>{
   const category=page.locator('[data-testcase-center-filter="'+filter+'"]');
   if(await category.getAttribute('aria-expanded')!=='true')await category.click();
   const module=page.locator('#caseLibraryModules-'+filter+' button').first();
   if(await module.count())await module.click();
  };
  await page.route('http://assignment.test/**',async route=>{
   const req=route.request(),p=new URL(req.url()).pathname;
   if(p.startsWith('/api/')) {
    let data={token:'fixture',user,projects:[{id:1,name:'项目',owner_id:1}],users:[user,{id:2,display_name:'项目成员',status:'active'}],members:[{user_id:1},{user_id:2}],modules:[{id:1,name:'绩效'}],versions:[],tasks:[],bugs:[],jobs:[],permissions:[],matrix:{grants:{}},effective_permissions:{'testcase:assign':true,'testcase:execute':true},test_cases:items,steps_by_test_case:steps,activity_logs:logs};
    if(p.endsWith('/assign') && req.method()==='POST') {
     const id=Number(p.split('/')[4]),assignee=req.postDataJSON().assignee_id;calls.push({id,assignee});
     if(id===2 && failOnce) {failOnce=false;return route.fulfill({status:500,json:{error:'暂时失败'}});}
     const item={...items.find(item=>item.id===id),id:items.length+1,source_case_id:id,assigned_by:1,assignee_id:assignee,status:'execution_pending'};
     items.push(item);steps[item.id]=structuredClone(steps[id]);
     logs.push({target_type:'test_case',target_id:item.id,actor_id:1,action:'assignee_changed',new_value:String(assignee),project_id:1});
     data={test_case:item,steps:steps[item.id]};
    }
    if(p.endsWith('/complete') && req.method()==='POST') {
     const id=Number(p.split('/')[4]);completeCalls.push(id);
     if(id===4 && failCompletionOnce) {failCompletionOnce=false;return route.fulfill({status:500,json:{error:'暂时失败'}});}
     const item=items.find(item=>item.id===id),body=req.postDataJSON();
     Object.assign(item,{status:'execution_completed',execution_result:body.result,actual_result:body.actual_result,completed_at:'2026-10-27T08:00:00Z'});
     data={test_case:item};
    }
    return route.fulfill({json:data});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   await route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
  });
  await page.goto('http://assignment.test/');await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-view="testcases"]').click();
  const assign=page.locator('#assignLibraryCases'),dialog=page.locator('#caseAssignmentDialog');
  await assign.click();assert.equal(await dialog.count(),0);assert.equal(calls.length,0);
  await page.locator('#caseLibraryWorkspace [data-case-select-all]').check();
  await assign.click();await dialog.waitFor();
  await dialog.locator('[data-close]').click();assert.equal(calls.length,0);
  await assign.click();await dialog.waitFor();
  const picker = dialog.locator('.case-assignee-trigger');
  await picker.click();
  await dialog.locator('[data-assignee-search]').fill('项目成员');
  assert.equal(await dialog.locator('[data-member-id="1"]').count(),0);
  assert.equal(await dialog.locator('[data-member-id="2"]').count(),1);
  await dialog.locator('[data-assignee-search]').fill('');
  await dialog.locator('[data-member-id="1"]').click();
  assert.equal(await picker.getAttribute('aria-expanded'),'false');

  await picker.click();
  assert.equal(await dialog.locator('[data-member-id="1"]').getAttribute('aria-selected'),'true');
  assert.equal(await dialog.locator('[data-member-id="1"] .task-table-member-avatar').count(),1);
  await page.screenshot({path:'.cache/case-assignment-dialog.png'});
  await dialog.screenshot({path:'.cache/case-assignment-picker.png'});
  await dialog.locator('[data-member-id=""]').click();
  await dialog.locator('[type=submit]').click();
  await page.waitForFunction(()=>document.querySelector('#caseAssignmentDialog [data-result]')?.textContent.includes('请选择项目成员'));
  assert.equal(calls.length,0);
  await picker.click();
  await dialog.locator('[data-member-id="1"]').click();
  await dialog.locator('[type=submit]').click();
  await page.waitForFunction(()=>document.querySelector('#caseAssignmentDialog [data-result]')?.textContent.includes('1 条失败'));
  assert.deepEqual(items.slice(0,2),originals);assert.equal(items[2].assignee_id,1);
  await dialog.locator('[type=submit]').click();await dialog.waitFor({state:'detached'});
  assert.deepEqual(calls,[{id:1,assignee:1},{id:2,assignee:1},{id:2,assignee:1}]);
  assert.equal(await page.locator('#caseLibraryRows [data-case-select]:checked').count(),0);
  await selectCategory('responsible');
  assert.equal(await page.locator('#caseLibraryRows [data-case-select]').count(),2);
  assert.match(await page.locator('#caseLibraryRows').innerText(),/进入绩效页面/);
  assert.equal(await assign.isVisible(),false);
  for (const filter of ['created','assigned','completed']) {
   const previousTitle=await page.locator('#caseLibraryTitle').innerText();
   await selectCategory(filter);
   assert.equal(await assign.isVisible(),false);
   assert.equal(await page.locator('#caseLibraryWorkspace input[type=checkbox]').count(),0);
   const module = page.locator(`#caseLibraryModules-${filter} button`).first();
   if (await module.count()) {
    await module.click();
    assert.equal(await assign.isVisible(),false);
    assert.equal(await page.locator('#caseLibraryWorkspace input[type=checkbox]').count(),0);
    assert.equal(await page.locator('#caseLibraryRows tr').count(),2);
   } else {
    assert.equal(await page.locator('#caseLibraryTitle').innerText(),previousTitle);
   }
  }
  await selectCategory('all');
  assert.equal(await assign.isVisible(),true);
  assert.equal(await page.locator('#caseLibraryWorkspace [data-case-select-all]').count(),1);
  assert.equal(await page.locator('#caseLibraryRows [data-case-select]').count(),2);
  await page.locator('#caseLibraryModules-all button').first().click();
  assert.equal(await assign.isVisible(),true);
  await page.screenshot({path:'.cache/case-assignment-list.png'});
  await page.reload();await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-view="testcases"]').click();
  await selectCategory('assigned');
  assert.equal(await page.locator('#caseLibraryRows tr').count(),2);
  assert.equal(await page.locator('#caseLibraryWorkspace input[type=checkbox]').count(),0);
  assert.equal(await assign.isVisible(),false);
  await selectCategory('responsible');
  const complete=page.locator('#completeLibraryCases'),execution=page.locator('#caseExecutionDialog');
  assert.equal(await complete.innerText(),'完成');
  assert.deepEqual((await page.locator('#caseLibraryWorkspace thead th').allTextContents()).slice(-2),['备注','状态']);
  await complete.click();assert.equal(await execution.count(),0);
  await page.locator('#caseLibraryWorkspace [data-case-select-all]').check();
  await complete.click();assert.equal(await execution.count(),0);
  const chooseStatus=async(id,label)=>{
   await page.locator(`[data-case-execution-status="${id}"]`).locator('..').getByRole('button').click();
   await page.locator('.compact-dropdown__menu:visible').getByRole('option',{name:label,exact:true}).click();
  };
  await chooseStatus(3,'通过');
  await complete.click();assert.equal(await execution.count(),0);
  await chooseStatus(4,'失败');
  await page.reload();await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-view="testcases"]').click();
  await selectCategory('responsible');
  assert.equal(await page.locator('[data-case-execution-status="3"]').inputValue(),'passed');
  assert.equal(await page.locator('[data-case-execution-status="4"]').inputValue(),'failed');
  await page.locator('#caseLibraryWorkspace [data-case-select-all]').check();
  await complete.click();await execution.waitFor();
  await execution.locator('[data-close]').click();assert.equal(completeCalls.length,0);
  await complete.click();await execution.waitFor();
  assert.equal(await execution.locator('select[name=result]').count(),0);
  assert.match(await execution.innerText(),/通过 1 条，失败 1 条/);
  await execution.locator('textarea').fill('绩效计算结果不符合预期');
  await execution.screenshot({path:'.cache/case-execution-dialog.png'});
  await execution.locator('[type=submit]').click();
  await page.waitForFunction(()=>document.querySelector('#caseExecutionDialog [data-result]')?.textContent.includes('1 条失败'));
  await execution.locator('[type=submit]').click();await execution.waitFor({state:'detached'});
  assert.deepEqual(completeCalls,[3,4,4]);assert.deepEqual(items.slice(0,2),originals);
  assert.deepEqual(items.slice(2,4).map(item=>item.execution_result),['passed','failed']);
  assert.match(await page.locator('#caseLibraryTitle').innerText(),/已完成/);
  assert.equal(await complete.isVisible(),false);
  assert.equal(await page.locator('[data-testcase-center-filter=completed]').getAttribute('aria-current'),null);
  assert.equal(await page.locator('[data-testcase-center-filter=responsible]').getAttribute('aria-current'),null);
  assert.equal(await page.locator('#caseLibraryRows tr').count(),2);
  assert.match(await page.locator('#caseLibraryRows').innerText(),/失败.*绩效计算结果不符合预期/s);
  await page.screenshot({path:'.cache/case-execution-completed.png'});
  await page.reload();await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-view="testcases"]').click();
  await selectCategory('completed');
  assert.equal(await page.locator('#caseLibraryRows tr').count(),2);
  await selectCategory('responsible');
  assert.equal(await page.locator('#caseLibraryModules-responsible button').count(),0);
  assert.match(await page.locator('#caseLibraryTitle').innerText(),/已完成/);
  await selectCategory('assigned');
  assert.match(await page.locator('#caseLibraryTitle').innerText(),/我分配的/);
  assert.equal(await page.locator('#caseLibraryModules-assigned button small').innerText(),'2');
  assert.equal(await page.locator('[data-testcase-center-filter=assigned] .case-library-count').innerText(),'1');
  assert.deepEqual(await page.locator('#caseLibraryRows tr[data-case-id]').evaluateAll(rows=>rows.map(row=>row.dataset.caseId)),['3','4']);
  assert.equal(await page.locator('#caseLibraryRows [data-case-select]').count(),0);
  assert.equal(await complete.isVisible(),false);
  await selectCategory('all');
  assert.equal(await page.locator('#caseLibraryRows [data-case-select]').count(),2);
  await page.locator('#caseLibraryWorkspace [data-case-select-all]').check();
  await assign.click();await dialog.waitFor();
  await dialog.locator('.case-assignee-trigger').click();
  await dialog.locator('[data-member-id="1"]').click();
  await dialog.locator('[type=submit]').click();await dialog.waitFor({state:'detached'});
  await selectCategory('responsible');
  assert.equal(await page.locator('#caseLibraryRows [data-case-select]').count(),2);
  assert.deepEqual(items.slice(0,2),originals);
  // Assign to another account: the same snapshots belong to its responsible
  // view and the assigner's assigned view, grouped under the source module.
  await selectCategory('all');
  await page.locator('#caseLibraryWorkspace [data-case-select-all]').check();
  await assign.click();await dialog.waitFor();
  await dialog.locator('.case-assignee-trigger').click();
  await dialog.locator('[data-member-id="2"]').click();
  await dialog.locator('[type=submit]').click();await dialog.waitFor({state:'detached'});
  const delegated=items.slice(-2);
  assert(delegated.every(item=>item.assignee_id===2&&item.assigned_by===1&&item.module_id===1));
  const visibleIDs=()=>page.locator('#caseLibraryRows tr[data-case-id]').evaluateAll(rows=>rows.map(row=>row.dataset.caseId));
  await selectCategory('assigned');
  const assignedIDs=await visibleIDs();
  assert(delegated.every(item=>assignedIDs.includes(String(item.id))));
  assert.equal(await page.locator('[data-testcase-center-filter=assigned] .case-library-count').innerText(),'1');
  user={id:2,username:'bob',display_name:'项目成员',company_role:'admin',status:'active'};
  await page.evaluate(user=>localStorage.setItem('user',JSON.stringify(user)),user);
  await page.reload();await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-view="testcases"]').click();
  await selectCategory('responsible');
  assert.deepEqual(await visibleIDs(),delegated.map(item=>String(item.id)));
  assert.equal(await page.locator('#caseLibraryModules-responsible button small').innerText(),'2');
  assert.match(await page.locator('#caseLibraryRows').innerText(),/进入绩效页面/);
  await selectCategory('assigned');
  assert.equal(await page.locator('#caseLibraryModules-assigned button').count(),0);
  assert.match(await page.locator('#caseLibraryTitle').innerText(),/我负责的/);
  await selectCategory('all');
  assert.deepEqual(await visibleIDs(),['1','2']);
  assert.deepEqual(items.slice(0,2),originals);
  assert.deepEqual(errors,[]);
  console.log('PASS independent assignment snapshots, steps, completion, partial retry, tab counts, refresh and repeat assignment');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
