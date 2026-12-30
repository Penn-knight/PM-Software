const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});
 try {
  const page = await browser.newPage({viewport:{width:1800,height:1000}});
  const user = {id:1,username:'alice',company_role:'admin'};
  const items = [{id:1,project_id:1,module_id:1,title:'评审移入用例',priority:'P1',case_type:'functional',status:'pending_review',created_by:1,assignee_id:2}, {id:2,project_id:1,module_id:1,title:'未通过用例',status:'rejected'}, {id:3,project_id:1,title:'已删除用例',status:'deprecated'}];
  for (const [index, status] of ['pending_review','rejected'].entries()) {
   for (let i=0; i<24; i++) items.push({
    id:100+index*24+i, project_id:1, status, import_feature:'功能 '+i, title:'评审用例'
   });
  }
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','ai');},user);
  await page.route('https://**',r=>r.abort());
  await page.route('http://library.test/**',async route=>{
   const req=route.request(),p=new URL(req.url()).pathname;
   if(p.startsWith('/api/')) {
    let data={token:'fixture',user,projects:[{id:1,name:'项目',owner_id:1}],users:[user],members:[user],modules:[{id:1,name:'绩效'}],versions:[],tasks:[],bugs:[],jobs:[],permissions:[],test_cases:items,steps_by_test_case:{1:[{action:'进入绩效页面',expected_result:'显示绩效'}]}};
    if(p.endsWith('/test-cases/move')) {
     const {ids,destination}=req.postDataJSON();
     const moved=items.filter(item=>ids.includes(item.id));
     moved.forEach(item=>item.status=destination);
     data={test_cases:moved};
    }
    return route.fulfill({json:data});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   await route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
  });
  await page.goto('http://library.test/');await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-view="testcases"]').click();
  await page.locator('#caseLibraryWorkspace').waitFor({state:'hidden'});
  assert.equal(await page.locator('#caseLibraryRows tr').count(),0);
  const buttons=page.locator('[data-testcase-center-filter]');
  assert.equal(await buttons.count(),5);
  assert.equal(await buttons.locator('svg.ui-tree-arrow').count(),5);
  assert.deepEqual(await buttons.evaluateAll(els=>els.map(el=>el.getAttribute('aria-expanded'))),['true','false','false','false','false']);
  await page.locator('[data-testcase-center-filter=responsible]').click();
  assert.equal(await page.locator('[data-testcase-center-filter=responsible]').getAttribute('aria-expanded'),'true');
  await page.locator('[data-testcase-center-filter=responsible]').click();
  assert.equal(await page.locator('[data-testcase-center-filter=responsible]').getAttribute('aria-expanded'),'false');
  await page.locator('.rail-item[data-tab-shortcut="testcase-review"]').click();
  const pending=page.locator('#pendingReviewList'), rejected=page.locator('#rejectedReviewList');
  await pending.locator('button').first().waitFor();
  const thumbVisible = el => {
   const style = getComputedStyle(el,'::-webkit-scrollbar-thumb');
   return style.backgroundImage !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)';
  };
  for (const list of [pending,rejected]) {
   assert(await list.evaluate(el=>el.clientHeight>0 && el.scrollHeight>el.clientHeight));
   await list.hover();
   assert(await list.evaluate(thumbVisible));
   await list.evaluate(el=>{el.scrollTop=100;});
   assert.equal(await list.evaluate(el=>el.scrollTop),100);
  }
  assert.equal(await pending.evaluate(thumbVisible),false);
  await rejected.evaluate(el=>{el.scrollTop=0;});
  assert.equal(await pending.evaluate(el=>el.scrollTop),100);
  await page.locator('#caseReviewRows [data-case-select="1"]').check();
  await page.locator('#moveReviewCases').click();
  await page.locator('#reviewCaseMoveDialog input[value=in_library]').check();
  await page.locator('#reviewCaseMoveDialog [type=submit]').click();
  await page.locator('#reviewCaseMoveDialog').waitFor({state:'detached'});
  await page.locator('#caseLibraryWorkspace').waitFor();
  assert.equal(await page.locator('#caseLibraryTitle').innerText(),'全部用例 · 绩效');
  assert.match(await page.locator('#caseLibraryRows').innerText(),/评审移入用例/);
  assert(!/未通过用例|已删除用例/.test(await page.locator('#caseLibraryRows').innerText()));
  await page.locator('#caseLibraryModules-all button').click();
  assert.equal(await page.locator('#caseLibraryTitle').innerText(),'全部用例 · 绩效');
  await page.locator('#caseLibraryRows [data-case-select="1"]').check();
  const originalRow=await page.locator('#caseLibraryRows tr').elementHandle();
  for(const filter of ['all','responsible','created','assigned','completed']) {
   const category=page.locator(`[data-testcase-center-filter="${filter}"]`);
   const before=await category.getAttribute('aria-expanded');
   await category.click();
   assert.equal(await category.getAttribute('aria-expanded'),String(before!=='true'));
   assert.equal(await page.locator(`#caseLibraryModules-${filter}`).evaluate(el=>el.hidden),before==='true');
   assert.equal(await page.locator('#caseLibraryTitle').innerText(),'全部用例 · 绩效');
   assert(await originalRow.evaluate(el=>el===document.querySelector('#caseLibraryRows tr')),'toggling must preserve row DOM');
   assert(await page.locator('#caseLibraryRows [data-case-select="1"]').isChecked());
   assert.equal(await category.getAttribute('aria-current'),null);
   assert(!(await category.evaluate(el=>el.classList.contains('active'))));
   await category.press('Space');
   assert.equal(await category.getAttribute('aria-expanded'),before);
  }
  assert.equal(await page.locator('#caseLibraryModules-all button').getAttribute('aria-current'),'page');
  await page.locator('[data-testcase-center-filter=created]').click();
  assert.equal(await page.locator('#caseLibraryTitle').innerText(),'全部用例 · 绩效');
  await page.locator('#caseLibraryModules-created button').click();
  assert.equal(await page.locator('#caseLibraryTitle').innerText(),'我创建的 · 绩效');
  assert(await buttons.evaluateAll(elements=>elements.every(el=>!el.hasAttribute('aria-current')&&!el.classList.contains('active'))));
  assert.equal(await page.locator('#caseLibraryModules-created button').getAttribute('aria-current'),'page');
  items.push({...items[0], id:4, import_module:'画质', title:'画质测试'});
  await page.screenshot({path:'.cache/case-library-tree.png'});
  await page.reload();await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-view="testcases"]').click();
  assert.match(await page.locator('#caseLibraryRows').innerText(),/评审移入用例/);
  assert.deepEqual(await buttons.evaluateAll(els=>els.map(el=>el.getAttribute('aria-expanded'))),['true','false','false','false','false']);
  const features = page.locator('#caseLibraryModules-all button');
  assert.equal(await features.count(),2);
  assert.equal(await features.first().getAttribute('aria-current'),'page');
  assert.equal(await page.locator('#caseLibraryRows tr').count(),1);
  const originalButton = await features.first().elementHandle();
  await features.last().click();
  assert(await originalButton.evaluate(el=>el===document.querySelector('#caseLibraryModules-all button')),'changing features should reuse sidebar buttons');
  assert.equal(await features.first().getAttribute('aria-current'),null);
  assert.equal(await features.last().getAttribute('aria-current'),'page');
  assert.match(await page.locator('#caseLibraryRows').innerText(),/画质测试/);
  await page.locator('.rail-item[data-view="testcases"]').click();
  assert.equal(await features.first().getAttribute('aria-current'),'page');
  assert.equal(await page.locator('#caseLibraryTitle').innerText(),'全部用例 · 绩效');
  assert.equal(await page.locator('#caseLibraryRows tr').count(),1);
  assert.deepEqual(errors,[]);
  console.log('PASS library move destination, visible rows, excluded review/deleted cases, first feature on entry, module expansion and refresh');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
