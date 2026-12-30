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
   const grants={'testcase:assign':true,'testcase:execute':true,'bug:create':user.id===5};
   const bug_lists=[{id:3,project_id:1,parent_id:0,name:'2026'},{id:4,project_id:1,parent_id:3,name:'测试清单'}];
   if(p.startsWith('/api/'))return route.fulfill({json:{token:'fixture',user,projects:[{id:1,name:'项目',owner_id:user.id,permission_actor_id:user.id,effective_permissions:grants}],users:[user],members:[user],modules:[{id:1,name:'绩效'}],versions:[],tasks:[],bugs:[],bug_lists,jobs:[],permissions:[],matrix:{grants:{}},effective_permissions:grants,test_cases:items,steps_by_test_case:{1:[{action:'打开绩效',expected_result:'显示绩效'}]}}});
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   await route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
  });
  const open = async()=>{await page.goto('http://layout.test/');await page.waitForLoadState('networkidle');await page.locator('.rail-item[data-view="testcases"]').click();await selectCategory('all');};
  await open();
  const table=page.locator('#caseLibraryWorkspace table');
  const order=()=>table.locator('th[data-case-column]').evaluateAll(cells=>cells.map(cell=>cell.dataset.caseColumn));
  const header=key=>table.locator(`th[data-case-column="${key}"]`);
  const width=key=>header(key).evaluate(el=>parseFloat(el.style.width));
  const displayedWidths=()=>table.locator('thead th').evaluateAll(cells=>Object.fromEntries(
   cells.map(cell=>[cell.dataset.globalColumnKey, Math.round(cell.getBoundingClientRect().width)])
  ));
  const overflow=()=>table.evaluate(el=>{
   const wrap=el.closest('.table-wrap');
   return wrap.scrollWidth-wrap.clientWidth;
  });
  const checkFit=async()=>{
   const extra=await table.evaluate(el=>el.getBoundingClientRect().width-el.closest('.table-wrap').clientWidth);
   assert(Math.abs(extra)<=3,`Automatic columns leave a width difference of ${extra}px`);
  };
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
  const layouts={all:await displayedWidths()};
  assert.equal(await overflow(),0,'The remark column has room for a 96px title adjustment');
  for(const filter of ['responsible','created','assigned','completed','all']) {
   await selectCategory(filter);
   assert.deepEqual((await order()).filter(key=>baseline.includes(key)),savedOrder);
   const tableKey=filter==='all'?'case-library':`case-library:${filter}`;
   assert.equal(await table.getAttribute('data-global-column-resize-table'),tableKey);
   if(filter==='all') assert.deepEqual(await displayedWidths(),layouts.all);
   else {
    await checkFit();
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
    const extraColumn={responsible:'execution-status',completed:'completed-at'}[filter];
    if(extraColumn) {
     const oldWidth=await width(extraColumn);
     await table.locator(`[data-global-column-resize-key="${extraColumn}"]`).press('ArrowRight');
     assert((await width(extraColumn))>oldWidth);
    }
    layouts[filter]=await displayedWidths();
    assert.equal(layouts[filter].title,tabWidths[filter]);
    const stored=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),`global-table-column-widths:1:${tableKey}`);
    const {remark,...otherColumns}=stored;
    const {remark:shownRemark,...shownColumns}=layouts[filter];
    assert.deepEqual(otherColumns,shownColumns,`${filter} must save exactly its own fields`);
    assert(shownRemark<=remark && shownRemark>=Math.min(160,remark));
    if(remark-shownRemark>0 && shownRemark>160) assert.equal(await overflow(),0);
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
   assert.deepEqual(await displayedWidths(),layouts[filter],`${filter} must restore every visible width`);
  }
  await header('title').focus();await page.keyboard.press('Alt+ArrowRight');
  assert.deepEqual((await order()).slice(0,3),['id','title','module']);
  const accountOneOrder=await order();
  user={id:2,username:'bob',company_role:'admin'};
  await page.evaluate(user=>localStorage.setItem('user',JSON.stringify(user)),user);await open();
  assert.deepEqual(await order(),baseline);assert.notEqual(await width('title'),resized);
  // Untouched tabs must fit their own visible fields at the current window size.
  await page.setViewportSize({width:1920,height:1080});
  await page.waitForFunction(()=>{
   const el=document.querySelector('#caseLibraryWorkspace table');
   return Math.abs(el.getBoundingClientRect().width-el.closest('.table-wrap').clientWidth)<=3;
  },null,{timeout:4000});
  await checkFit();
  await page.setViewportSize({width:2560,height:1271});
  await selectCategory('all');
  await checkFit();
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
  // A new set of headers can replace the old ones before the pointer is released.
  await selectCategory('responsible');
  await selectCategory('created');
  const drag=await handle.boundingBox();
  const x=drag.x+drag.width/2, y=drag.y+drag.height/2;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+64,y,{steps:4});
  const changed=await displayedWidths();
  assert.equal(changed.title,layouts.created.title+64);
  await page.locator('#caseLibraryModules-responsible button').first().press('Enter');
  assert.equal(await page.locator('body.is-global-column-resizing').count(),0,'Switching tabs ends the previous resize immediately');
  await page.mouse.move(x+160,y);await page.mouse.up();
  assert.deepEqual(await displayedWidths(),layouts.responsible,'Pending drag must not resize the new tab');
  await selectCategory('created');
  assert.deepEqual(await displayedWidths(),changed,'Drag ends when switching tabs');
  // Reproduce a saved wide module column with an empty remark and a vertical scrollbar.
  const assignedKey='global-table-column-widths:1:case-library:assigned';
  const assigned={id:106,module:134,title:366,priority:64,precondition:366,action:366,expected:366,remark:400};
  items.splice(1,items.length-1,...Array.from({length:97},(_,i)=>({
   ...source,id:i+2,source_case_id:1,assignee_id:1,assigned_by:1,status:'execution_pending',remark:''
  })));
  await page.evaluate(([key,widths])=>localStorage.setItem(key,JSON.stringify(widths)),[assignedKey,assigned]);
  await open();await selectCategory('assigned');
  const available=await table.evaluate(el=>el.closest('.table-wrap').clientWidth);
  const resizedNote=available-(Object.values(assigned).reduce((a,b)=>a+b,0)-assigned.remark);
  assert(resizedNote<assigned.remark && resizedNote>200);
  assert.equal(await overflow(),0,'The blank remark must yield space before the table overflows');
  assert.deepEqual(await displayedWidths(),{...assigned,remark:resizedNote});
  assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),assignedKey),assigned);
  await page.setViewportSize({width:2700,height:1271});
  await page.waitForFunction(()=>document.querySelector('#caseLibraryWorkspace th[data-global-column-key="remark"]').offsetWidth===400,null,{timeout:4000});
  assert.deepEqual(await displayedWidths(),assigned);
  await page.setViewportSize({width:2560,height:1271});
  await selectCategory('created');await selectCategory('assigned');
  assert.equal(await overflow(),0);
  console.log(`Assigned at 2560px: ${available}px available, remark 400 -> ${resizedNote}px, no horizontal overflow`);
  // A direct adjustment starts at the fitted edge. Explicitly widening it is still possible.
  const remarkHandle=table.locator('[data-global-column-resize-key="remark"]');
  const edge=await remarkHandle.boundingBox();
  await page.mouse.move(edge.x+edge.width/2,edge.y+edge.height/2);await page.mouse.down();
  await page.mouse.move(edge.x+edge.width/2-16,edge.y+edge.height/2,{steps:4});await page.mouse.up();
  assert.equal(await width('type'),resizedNote-16);
  await remarkHandle.press('Shift+ArrowRight');
  assert.equal(await width('type'),resizedNote+32);
  await selectCategory('responsible');await selectCategory('assigned');
  assert.equal(await width('type'),resizedNote+32);
  await handle.press('ArrowRight');
  assert.equal(await overflow(),0,'Adjusting other columns uses spare remark width again');
  for (let i=0;i<5;i++) await handle.press('Shift+ArrowRight');
  assert((await width('type'))<160 && (await width('type'))>=88);
  assert.equal(await overflow(),0,'Blank remarks can shrink below the minimum for long notes');
  for (let i=0;i<2;i++) await handle.press('Shift+ArrowRight');
  assert.equal(await width('type'),88);
  assert((await overflow())>0,'Keep real overflow scrollable when the other columns no longer fit');
  // Empty categories only expand; they cannot replace the current list.
  user={id:4,username:'empty',company_role:'admin'};
  await page.evaluate(user=>localStorage.setItem('user',JSON.stringify(user)),user);await open();
  await selectCategory('completed');
  await header('title').dragTo(header('id'));
  assert.equal(await page.locator('#caseLibraryModules-completed button').count(),0);
  assert.equal(await page.locator('#caseLibraryTitle').innerText(),'全部用例 · 绩效');
  // Saved widths predate the inline conversion button. It must stay fully clickable on hover.
  user={id:5,username:'tester',company_role:'admin'};
  const execution={...source,source_case_id:1,assignee_id:5,assigned_by:1,status:'execution_pending'};
  items.splice(1,items.length-1,...Array.from({length:164},(_,i)=>({...execution,id:i+2})),
   {...execution,id:166,status:'execution_completed',execution_result:'failed',actual_result:'异常'});
  await page.evaluate(user=>{
   localStorage.setItem('user',JSON.stringify(user));
   localStorage.setItem('global-table-column-widths:5:case-library:responsible',JSON.stringify({
    selection:44,id:82,module:90,title:327,priority:64,precondition:327,action:327,expected:327,remark:327,'execution-status':112
   }));
   localStorage.setItem('global-table-column-widths:5:case-library:completed',JSON.stringify({'execution-result':100}));
  },user);
  const assertActionFits=async button=>{
   await button.hover();
   assert(await button.evaluate(el=>{
    const cell=el.closest('td'),bounds=cell.getBoundingClientRect(),b=el.getBoundingClientRect();
    const status=cell.querySelector('.compact-dropdown, .status-pill').getBoundingClientRect();
    return b.left>status.right && b.top<status.bottom && b.right<=bounds.right && b.bottom<=bounds.bottom &&
     el.scrollWidth<=el.clientWidth && el.contains(document.elementFromPoint(b.right-4,b.top+b.height/2));
   }),'The whole conversion button must fit alongside the status and receive pointer events');
  };
  const checkRowHover=async row=>{
   const cell=row.locator('td:last-child');
   const {edge,inside,y}=await cell.evaluate(td=>{
    const wrap=td.closest('.table-wrap'), rect=td.getBoundingClientRect();
    return {edge:Math.floor(wrap.getBoundingClientRect().left+wrap.clientLeft+wrap.clientWidth)-4,
     inside:Math.floor(rect.right)-6,y:Math.floor(rect.top+rect.height/2)};
   });
   assert(edge>inside+6,'This fixture must leave spare space beyond the last column');
   await row.hover();
   await cell.evaluate(td=>Promise.all(td.getAnimations().map(animation=>animation.finished)));
   const swatch=x=>page.screenshot({clip:{x,y,width:3,height:3}});
   const hover=await swatch(inside);
   assert(hover.equals(await swatch(edge)),'The hover background must reach the scrollbar');
   await page.mouse.move(edge,y);
   assert(await row.evaluate(tr=>tr.matches(':hover')),'Moving across the right edge must keep the row hovered');
   await header('type').hover();
   await cell.evaluate(td=>Promise.all(td.getAnimations().map(animation=>animation.finished)));
   assert(!hover.equals(await swatch(edge)),'Leaving the row must clear its hover tint');
   assert((await swatch(inside)).equals(await swatch(edge)),'The normal row background must also be continuous');
   assert.equal(await overflow(),0);
  };
  await open();await selectCategory('responsible');
  const status=table.locator('[data-case-execution-status="2"]'),convert=table.locator('[data-case-to-bug="2"]');
  const pendingWidths=await displayedWidths();
  assert.equal(await convert.isVisible(),false);
  await status.selectOption('failed',{force:true});
  await assertActionFits(convert);
  assert.deepEqual(await displayedWidths(),pendingWidths);
  assert.equal(await overflow(),0);
  await checkRowHover(table.locator('tr[data-case-id="2"]'));
  await convert.hover();
  await convert.evaluate(el=>Promise.all(el.closest('td').getAnimations().map(animation=>animation.finished)));
  const remarkBox=await header('type').boundingBox();
  await page.screenshot({path:'.cache/case-convert-spot.png',clip:{
   x:remarkBox.x,y:remarkBox.y,width:page.viewportSize().width-remarkBox.x,height:remarkBox.height+2*(await convert.locator('xpath=ancestor::tr').boundingBox()).height
  }});
  await table.locator('[data-global-column-resize-key="execution-status"]').press('Shift+ArrowLeft');
  await assertActionFits(convert);
  await handle.press('Shift+ArrowLeft');
  await checkRowHover(table.locator('tr[data-case-id="3"]'));
  await status.selectOption('passed',{force:true});
  assert.equal(await convert.isVisible(),false);
  await status.selectOption('failed',{force:true});
  await selectCategory('completed');
  await assertActionFits(table.locator('[data-case-to-bug="166"]'));
  await open();await selectCategory('responsible');
  await assertActionFits(convert);
  await convert.click();
  await page.locator('#bugCreateModal').waitFor({state:'visible',timeout:4000});
  assert.match(await page.locator('#bugForm [name="title"]').first().inputValue(),/绩效测试/);
  console.log('PASS failed case conversion after resize, tab change and reload');
  assert.deepEqual(errors,[]);
  console.log('PASS header drag, paired cells, resize, selection, five tabs, reload, account isolation, keyboard reorder, completed and empty rows');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
