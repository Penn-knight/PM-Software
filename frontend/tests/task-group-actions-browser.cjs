const fs=require('fs'),path=require('path'),assert=require('assert/strict');const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),user={id:1,username:'tester',company_role:'admin',status:'active'};
 const lists=[{id:7,name:'QA',project_id:1,created_by:1},{id:8,name:'Child',parent_id:7,project_id:1,created_by:1}];
 let groups=[{id:1,name:'待开始',project_id:1,task_list_id:8,task_count:1},{id:2,name:'进行中',project_id:1,task_list_id:8,task_count:0},{id:3,name:'已完成',project_id:1,task_list_id:8,task_count:0}],tasks=[{id:101,title:'已有任务',project_id:1,task_list_id:8,task_group_id:1,parent_task_id:0,created_by:1,status:'new',priority:'P2'}],fail=false,renames=0,orders=0;
 tasks.push({id:100,title:'分组原有任务',project_id:1,task_list_id:8,task_group_id:2,parent_task_id:0,created_by:1,status:'new',priority:'P2'});groups[1].task_count=1;
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(u=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(u));localStorage.setItem('activeView','tasks');localStorage.setItem('activeProjectId','1')},user);
 await page.route('http://actions.test/**',async route=>{const p=new URL(route.request().url()).pathname,method=route.request().method();if(p.startsWith('/api/')){
 let data={user,token:'fixture',projects:[{id:1,name:'项目',owner_id:1}],users:[user],members:[{user_id:1}],task_lists:lists,task_groups:groups,tasks,bugs:[],versions:[],modules:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[],field_configurations:[]};
 const match=p.match(/task-groups\/(\d+)$/);
 if(match&&method==='PATCH'){renames++;if(fail){fail=false;return route.fulfill({status:400,json:{error:'模拟失败'}})}const g=groups.find(g=>g.id===Number(match[1]));g.name=route.request().postDataJSON().name;data={task_group:g}}
 if(match&&method==='DELETE'){const id=Number(match[1]);assert.equal(tasks.some(t=>t.task_group_id===id),false);groups=groups.filter(g=>g.id!==id);data={deleted:true}}
 if(p.endsWith('/task-groups/order')){orders++;const ids=route.request().postDataJSON().ids;assert.equal(new Set(ids).size,groups.length);groups=ids.map(id=>groups.find(g=>g.id===id));data={task_groups:groups}}
 if(p.endsWith('/tasks')&&method==='POST'){const t={...route.request().postDataJSON(),id:102,project_id:1,created_by:1,parent_task_id:0};tasks.push(t);groups.find(g=>g.id===t.task_group_id).task_count++;data={task:t}}
 return route.fulfill({json:data})}return route.fulfill({body:fs.readFileSync(path.join(process.cwd(),'frontend',p==='/'?'index.html':p)),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[path.extname(p)]||'text/html'})});
 await page.goto('http://actions.test/');await page.waitForLoadState('networkidle');await page.getByRole('button',{name:'Child',exact:true}).click();await page.waitForLoadState('networkidle');
 const row=id=>page.locator('[data-task-group-heading="'+id+'"]'),more=id=>row(id).locator('[data-task-group-more]');
 await page.locator('#pageTitle').hover();assert.equal(await more(1).evaluate(el=>getComputedStyle(el).opacity),'0');
 await row(1).hover();assert.equal(await more(1).evaluate(el=>getComputedStyle(el).opacity),'1');assert.equal(await row(1).locator('.task-group-hover-control').count(),3);
 // Invalid drop and cancelled native drag must release the handle focus without saving order.
 const dragHandle=row(1).locator('[data-task-group-drag]');
 for(const ending of ['drop','dragend']){
  await dragHandle.focus();
  const cancelledTransfer=await page.evaluateHandle(()=>new DataTransfer());
  await dragHandle.dispatchEvent('dragstart',{dataTransfer:cancelledTransfer});
  await row(2).dispatchEvent('dragover',{dataTransfer:cancelledTransfer});
  await page.locator('#pageTitle').dispatchEvent('dragover',{dataTransfer:cancelledTransfer});
  assert.equal(await page.locator('.task-group-drop-target').count(),0);
  await page.locator('#pageTitle').dispatchEvent(ending,{dataTransfer:cancelledTransfer});
  await page.locator('#pageTitle').hover();
  assert.equal(await dragHandle.evaluate(el=>el===document.activeElement),false);
  assert.equal(await more(1).evaluate(el=>getComputedStyle(el).opacity),'0');
  assert.equal(orders,0);
 }
 await row(1).hover();
 const dragBox=await dragHandle.boundingBox();
 await page.mouse.move(dragBox.x+dragBox.width/2,dragBox.y+dragBox.height/2);
 await page.mouse.down();await page.mouse.move(dragBox.x+60,800,{steps:20});await page.mouse.up();
 await page.locator('#pageTitle').hover();
 assert.equal(await more(1).evaluate(el=>getComputedStyle(el).opacity),'0');assert.equal(orders,0);
 await row(1).hover();
 await more(1).click();assert.equal(await page.getByRole('menuitem',{name:'删除分组'}).isDisabled(),true);await page.keyboard.press('Escape');
 await row(2).hover();await more(2).click();await page.getByRole('menuitem',{name:'重命名'}).click();let dialog=page.getByRole('dialog',{name:'重命名分组'});assert.equal(await dialog.getByLabel('分组名称').inputValue(),'进行中');
 await dialog.getByRole('button',{name:'取消',exact:true}).click();assert.equal(renames,0);
 await row(2).hover();await more(2).click();await page.getByRole('menuitem',{name:'重命名'}).click();fail=true;await dialog.getByLabel('分组名称').fill('处理中');await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.getByRole('alert').waitFor();assert.equal(await dialog.getByLabel('分组名称').inputValue(),'处理中');await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.waitFor({state:'detached'});assert.match(await row(2).innerText(),/处理中/);
 // Drop group 3 before group 1 using the six-dot handle.
 const transfer=await page.evaluateHandle(()=>new DataTransfer());await row(3).locator('[data-task-group-drag]').dispatchEvent('dragstart',{dataTransfer:transfer});const box=await row(1).boundingBox();await row(1).dispatchEvent('dragover',{dataTransfer:transfer,clientY:box.y+1});await row(1).dispatchEvent('drop',{dataTransfer:transfer,clientY:box.y+1});await page.waitForLoadState('networkidle');
 await page.waitForFunction(()=>document.querySelector('[data-task-group-heading]')?.dataset.taskGroupHeading==='3');assert.deepEqual(await page.locator('[data-task-group-heading]').evaluateAll(els=>els.map(e=>Number(e.dataset.taskGroupHeading))),[3,1,2]);
 await page.reload();await page.waitForLoadState('networkidle');await page.getByRole('button',{name:'Child',exact:true}).click();await page.waitForLoadState('networkidle');assert.deepEqual(await page.locator('[data-task-group-heading]').evaluateAll(els=>els.map(e=>Number(e.dataset.taskGroupHeading))),[3,1,2]);
 await row(1).hover();await row(1).locator('[data-task-group-add-task]').click();
const inline=page.locator('#taskQuickCreateTitle');await inline.waitFor();
assert.equal(await inline.evaluate(el=>el.closest('tbody').id),'taskRows');
assert.equal(await inline.evaluate(el=>el.closest('tr').previousElementSibling.dataset.taskId),'101');
assert.equal(await inline.evaluate(el=>el.closest('tr').nextElementSibling.dataset.taskGroupFooter),'1');
await inline.press('Escape');assert.equal(await page.locator('.task-group-inline-create').count(),0);
 await row(2).locator('[data-task-group-toggle]').click();
assert.equal(await page.locator('[data-task-group-footer="2"]').count(),0);
await row(2).locator('[data-task-group-toggle]').click();
const titleX=await page.locator('tr[data-task-id="101"] td[data-task-field-key="task-id"]').evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);return range.getBoundingClientRect().x});
const footerX=await page.locator('[data-task-group-footer="1"] .task-group-footer-create svg').evaluate(el=>el.getBoundingClientRect().x+3-0.75);assert.ok(Math.abs(titleX-footerX)<1,'plus stroke aligns with first task ID digit');
await page.locator('[data-task-group-footer="2"] [data-task-group-add-task]').click();
assert.equal(await page.locator('#taskQuickCreateTitle').evaluate(el=>el.closest('tr').previousElementSibling.dataset.taskId),'100');
assert.equal(await page.locator('#taskQuickCreateTitle').evaluate(el=>el.closest('tr').nextElementSibling.dataset.taskGroupFooter),'2');
assert.equal(await page.locator('#taskQuickCreateRows').isVisible(),false);await page.getByRole('textbox',{name:'任务标题',exact:true}).fill('当前分组新任务');await page.getByRole('textbox',{name:'任务标题',exact:true}).press('Enter');await page.locator('tr[data-task-id="102"]').waitFor();assert.equal(tasks[2].task_group_id,2);assert.equal(await row(2).locator('[data-task-group-toggle]').getAttribute('aria-expanded'),'true');
 await page.waitForFunction(()=>{let row=document.querySelector('tr[data-task-id="102"]')?.previousElementSibling;while(row&&!row.hasAttribute('data-task-group-heading'))row=row.previousElementSibling;return row?.dataset.taskGroupHeading==='2'});assert.equal(await page.locator('tr[data-task-id="102"]').evaluate(el=>{let row=el.previousElementSibling;while(row&&!row.hasAttribute('data-task-group-heading'))row=row.previousElementSibling;return row?.dataset.taskGroupHeading}),'2');
 assert.equal(await page.locator('tr[data-task-id="102"]').evaluate(el=>el.previousElementSibling.dataset.taskId),'100');
 await row(3).hover();await more(3).click();await page.getByRole('menuitem',{name:'删除分组'}).click();await row(3).waitFor({state:'detached'});
 await row(2).hover();await more(2).click();assert.equal(await page.getByRole('menuitem',{name:'删除分组'}).isDisabled(),true);
 await page.keyboard.press('Escape');await page.locator('#pageTitle').click();
 const createStyles=await page.locator('[data-task-group-footer="1"] .task-group-footer-create, [data-task-group-create]').evaluateAll(els=>els.map(el=>{const s=getComputedStyle(el);return {font:s.font,color:s.color,gap:s.gap}}));assert.deepEqual(createStyles[0],createStyles[1]);
 const groupArrowX=await row(1).locator('.ui-tree-arrow').evaluate(el=>el.getBoundingClientRect().x);
 const groupCreateX=await page.locator('[data-task-group-create] svg').evaluate(el=>el.getBoundingClientRect().x);
 assert.equal(groupCreateX,groupArrowX,'new group plus aligns with group expansion arrow');
 await page.screenshot({path:'.cache/task-group-controls.png'});assert.deepEqual(errors,[]);console.log('PASS hover controls, rename cancel/retry, nonempty delete guard, empty delete, drag persistence and grouped creation.');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
