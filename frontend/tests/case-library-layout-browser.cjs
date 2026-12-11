const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});
 try {
  const page = await browser.newPage({viewport:{width:2560,height:1271}});
  let user = {id:1,username:'alice',company_role:'admin'};
  const source={id:1,project_id:1,module_id:1,title:'绩效测试',priority:'P1',precondition:'已登录',case_type:'functional',remark:'来源：《培养模块》魔器系统.docx 2.3.1节',status:'in_library',created_by:1};
  const items=[source,{...source,id:2,source_case_id:1,assignee_id:1,assigned_by:1,status:'execution_pending'},
   {...source,id:3,source_case_id:1,assignee_id:1,assigned_by:1,status:'execution_completed',execution_result:'passed',actual_result:'正常',completed_at:'2026-10-27T08:00:00Z'}];
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{if(!localStorage.getItem('user'))localStorage.setItem('user',JSON.stringify({id:1,username:'alice',company_role:'admin'}));localStorage.setItem('token','fixture');localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','testcases');});
  await page.addInitScript(()=>{
   if (!localStorage.getItem('global-table-column-widths:1:case-library')) {
    localStorage.setItem('global-table-column-widths:1:case-library', JSON.stringify({type:90}));
    localStorage.setItem('global-table-column-widths:1:case-library:completed', JSON.stringify({type:355}));
    localStorage.setItem('global-table-column-widths:1:case-library:assigned', JSON.stringify({remark:160}));
   }
  });
  await page.route('https://**',r=>r.abort());
  const selectCategory=async filter=>{
   const category=page.locator('[data-testcase-center-filter="'+filter+'"]');
   if(await category.getAttribute('aria-expanded')!=='true')await category.click();
   const module=page.locator('#caseLibraryModules-'+filter+' button').first();
   if(await module.count())await module.click();
  };
  await page.route('http://layout.test/**',async route=>{
   const p=new URL(route.request().url()).pathname;
   if(p.startsWith('/api/'))return route.fulfill({json:{token:'fixture',user,projects:[{id:1,name:'项目',owner_id:user.id,permission_actor_id:user.id,effective_permissions:{'testcase:assign':true,'testcase:execute':true}}],users:[user],members:[user],modules:[{id:1,name:'绩效'}],versions:[],tasks:[],bugs:[],jobs:[],permissions:[],matrix:{grants:{}},effective_permissions:{'testcase:assign':true,'testcase:execute':true},test_cases:items,steps_by_test_case:{1:[{action:'打开绩效',expected_result:'显示绩效'}]}}});
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   await route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
  });
  const open = async()=>{await page.goto('http://layout.test/');await page.waitForLoadState('networkidle');await page.locator('.rail-item[data-view="testcases"]').click();await selectCategory('all');};
  await open();
  const table=page.locator('#caseLibraryWorkspace table');
  const order=()=>table.locator('th[data-case-column]').evaluateAll(cells=>cells.map(cell=>cell.dataset.caseColumn));
  const header=key=>table.locator(`th[data-case-column="${key}"]`);
  const width=key=>header(key).evaluate(el=>parseFloat(el.style.width));
  const baseline=await order();
  const note=table.locator('tbody tr:first-child td[data-case-column="type"]');
  const noteWidth=await note.evaluate(cell=>cell.getBoundingClientRect().width);
  assert(noteWidth >= 235, `Source note uses only ${noteWidth}px`);
  assert.equal(await note.innerText(),source.remark);
  const lineCount=await note.evaluate(cell=>{
   const text=document.createRange();text.selectNodeContents(cell);
   return new Set([...text.getClientRects()].map(rect=>rect.top)).size;
  });
  assert(lineCount<=2,`Short source wraps to ${lineCount} lines`);
  console.log(`Source remark at 2560px: ${noteWidth}px wide, ${lineCount} line(s)`);
  await table.locator('[data-case-select="1"]').check();
  await header('title').dragTo(header('id'));
  assert.deepEqual((await order()).slice(0,3),['title','id','module']);
  assert.equal(await table.locator('tbody tr:first-child td').nth(1).innerText(),'绩效测试');
  assert(await table.locator('[data-case-select="1"]').isChecked());
  const handle=table.locator('[data-global-column-resize-key="title"]');
  const before=await width('title');
  const box=await handle.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
  await page.mouse.move(box.x+box.width/2+96,box.y+box.height/2,{steps:8});await page.mouse.up();
  const resized=await width('title');assert(Math.abs(resized-before-96)<=2);
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('global-table-column-widths:1:case-library')));
  assert.equal(saved.title,resized);
  const savedOrder=await order();
  const tabWidths={all:resized};
  for(const filter of ['responsible','created','assigned','completed','all']) {
   await selectCategory(filter);
   assert.deepEqual((await order()).filter(key=>baseline.includes(key)),savedOrder);
   const tableKey=filter==='all'?'case-library':`case-library:${filter}`;
   assert.equal(await table.getAttribute('data-global-column-resize-table'),tableKey);
   if(filter==='all') assert.equal(await width('title'),resized);
   else {
    if(filter==='completed') assert.equal(await width('type'),355);
    if(filter==='assigned') assert.equal(await width('type'),160);
    assert.notEqual(await width('title'),resized,'An untouched tab must not inherit All widths');
    const tabHandle=table.locator('[data-global-column-resize-key="title"]');
    const initial=await width('title');
    const increments=Object.keys(tabWidths).length+2;
    await tabHandle.focus();
    for(let i=0;i<increments;i++) await page.keyboard.press('ArrowRight');
    tabWidths[filter]=await width('title');
    assert(tabWidths[filter]>initial);
    const stored=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),`global-table-column-widths:1:${tableKey}`);
    assert.equal(stored.title,tabWidths[filter]);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('global-table-column-widths:1:case-library')).title),resized);
   }
   const matching=await table.locator('tbody tr').evaluateAll(rows=>rows.every(row=>row.querySelector('.empty-cell')||[...row.cells].filter(c=>c.dataset.caseColumn).map(c=>c.dataset.caseColumn).join() === [...row.closest('table').querySelectorAll('th[data-case-column]')].map(c=>c.dataset.caseColumn).join()));
   assert(matching);
  }
  await page.reload();await page.waitForLoadState('networkidle');
  assert.deepEqual(await order(),savedOrder);assert.equal(await width('title'),resized);
  for(const filter of ['completed','assigned','created','responsible','all']) {
   await selectCategory(filter);
   assert.equal(await width('title'),tabWidths[filter],`${filter} must restore its own saved width after reload`);
  }
  await header('title').focus();await page.keyboard.press('Alt+ArrowRight');
  assert.deepEqual((await order()).slice(0,3),['id','title','module']);
  const accountOneOrder=await order();
  user={id:2,username:'bob',company_role:'admin'};
  await page.evaluate(user=>localStorage.setItem('user',JSON.stringify(user)),user);await open();
  assert.deepEqual(await order(),baseline);assert.notEqual(await width('title'),resized);
  await header('priority').dragTo(header('id'));
  const accountTwoOrder=await order();assert.notDeepEqual(accountTwoOrder,accountOneOrder);
  user={id:1,username:'alice',company_role:'admin'};
  await page.evaluate(user=>localStorage.setItem('user',JSON.stringify(user)),user);await open();
  assert.deepEqual(await order(),accountOneOrder);assert.equal(await width('title'),resized);
  for(const filter of ['responsible','created','assigned','completed','all']) {
   await selectCategory(filter);
   assert.equal(await width('title'),tabWidths[filter],`${filter} must retain account one's widths`);
  }
  // Completion-only columns keep their own identity and remembered position.
  await selectCategory('completed');
  await header('actual-result').focus();
  for(let index=(await order()).indexOf('actual-result');index>0;index--) await page.keyboard.press('Alt+ArrowLeft');
  assert.equal((await order())[0],'actual-result');
  await selectCategory('created');
  assert(!(await order()).includes('actual-result'));
  await selectCategory('completed');
  assert.equal((await order())[0],'actual-result');
  assert.equal(await table.locator('tbody tr:first-child td').first().innerText(),'正常');
  await page.screenshot({path:'.cache/case-library-layout.png'});
  // Empty categories only expand; they cannot replace the current list.
  user={id:4,username:'empty',company_role:'admin'};
  await page.evaluate(user=>localStorage.setItem('user',JSON.stringify(user)),user);await open();
  await selectCategory('completed');
  await header('title').dragTo(header('id'));
  assert.equal(await page.locator('#caseLibraryModules-completed button').count(),0);
  assert.equal(await page.locator('#caseLibraryTitle').innerText(),'全部用例 · 绩效');
  assert.deepEqual(errors,[]);
  console.log('PASS header drag, paired cells, resize, selection, five tabs, reload, account isolation, keyboard reorder, completed and empty rows');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
