const fs=require('fs'),path=require('path'),assert=require('assert/strict');const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
const page=await browser.newPage({viewport:{width:1400,height:900}});const user={id:1,username:'test',company_role:'admin'};const lists=[{id:7,name:'QA',project_id:1,created_by:1}];let creates=0,deletes=0,failDelete=false; const tasks=[];const confirmations=[];
await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeView','tasks');localStorage.setItem('activeProjectId','1');},user);
await page.route('http://list-add.test/**',async route=>{const pathname=new URL(route.request().url()).pathname;if(pathname.startsWith('/api/')){
let data={user,token:'fixture',users:[user],projects:[{id:1,name:'测试项目',owner_id:1}],members:[{user_id:1}],tasks,bugs:[],task_lists:lists,versions:[],modules:[],activity_logs:[],notifications:[],test_cases:[],jobs:[],test_runs:[],field_configurations:[]};
if(pathname.endsWith('/task-lists')&&route.request().method()==='POST'){creates++;const item={id:8+creates-1,project_id:1,created_by:1,...route.request().postDataJSON()};lists.push(item);data={task_list:item};}
if(route.request().method()==='DELETE'){deletes++;if(failDelete)return route.fulfill({status:500,json:{error:'模拟移除失败'}});const id=Number(pathname.split('/').pop()),index=lists.findIndex(x=>x.id===id),parent=lists[index].parent_id||0;lists.splice(index,1);for(let i=tasks.length-1;i>=0;i--)if(tasks[i].task_list_id===id)tasks.splice(i,1);lists.forEach(x=>{if(x.parent_id===id)x.parent_id=parent;});data={removed:true};}
return route.fulfill({json:data});}const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});});

const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://list-add.test/');await page.waitForLoadState('networkidle');
assert.equal(await page.locator('#taskListCollaborateButton').count(),0,'project lists no longer need a collaboration entry');
const input=page.locator('#taskListCreateInput');
async function createChild(id,name){const row=page.locator('[data-task-list-row-id="'+id+'"]');await row.hover();await row.locator('[data-task-list-add-button]').click();assert.equal(await input.evaluate(el=>el===document.activeElement),true);await input.fill(name);await input.press('Enter');await page.getByRole('button',{name,exact:true}).waitFor();}
await createChild(7,'QA child');assert.equal(lists.find(x=>x.id===8).parent_id,7);
await page.locator('#taskListAddButton').click();await input.fill('Top level');await input.press('Enter');await page.getByRole('button',{name:'Top level',exact:true}).waitFor();assert.equal(lists.find(x=>x.id===9).parent_id,0);
assert.equal(await page.locator('[data-task-list-row-id="8"] [data-task-list-add-button]').count(),0);
await createChild(7,'Second child');assert.equal(lists.find(x=>x.id===10).parent_id,7);
await page.locator('[data-task-list-toggle="7"]').click();assert.equal(await page.locator('[data-task-list-row-id="8"]').count(),0);
await page.locator('[data-task-list-toggle="7"]').click();await page.locator('[data-task-list-row-id="8"]').waitFor();
async function assertHierarchy(){const rows=await page.locator('[data-task-list-row-id]').evaluateAll(els=>els.map(el=>({id:Number(el.dataset.taskListRowId),depth:Number(el.dataset.depth),x:el.getBoundingClientRect().x})));assert.deepEqual(rows.map(r=>[r.id,r.depth]),[[7,0],[8,1],[10,1],[9,0]]);assert.equal(rows[1].x-rows[0].x,0);assert.equal(rows[2].x-rows[1].x,0);}
await assertHierarchy();tasks.push({id:123,project_id:1,task_list_id:8,title:'清单删除回归任务',status:'new',priority:'P2',created_by:1});await page.reload();await page.waitForLoadState('networkidle');await assertHierarchy();
await page.locator('[data-task-list-row-id="8"] > .task-tree-item').click();
const parentButton=page.locator('[data-task-list-row-id="7"] > .task-tree-item'),childButton=page.locator('[data-task-list-row-id="8"] > .task-tree-item');
assert.equal(await childButton.getAttribute('aria-current'),'page');
assert.equal(await page.locator('#taskListCollaborateButton').count(),0);
await page.screenshot({path:'.cache/project-list-access.png'});
const parentBounds=await parentButton.boundingBox(),childBounds=await childButton.boundingBox();assert.equal(parentBounds.x,childBounds.x);assert.equal(parentBounds.width,childBounds.width);
assert.equal(await childButton.evaluate(el=>getComputedStyle(el).paddingLeft),'24px');
const titleBefore=await page.locator('#taskListTitle').textContent();
await parentButton.click();assert.equal(await page.locator('[data-task-list-row-id="8"]').count(),0);
assert.equal(await parentButton.getAttribute('aria-current'),'false');assert.equal(await parentButton.getAttribute('aria-expanded'),'false');
assert.equal(await page.locator('#taskListTitle').textContent(),titleBefore);
await parentButton.press('Enter');await childButton.waitFor();assert.equal(await childButton.getAttribute('aria-current'),'page');assert.equal(await parentButton.getAttribute('aria-expanded'),'true');
const emptyParent=page.locator('[data-task-list-row-id="9"] > .task-tree-item'),emptyToggle=page.locator('[data-task-list-toggle="9"]');
assert.equal(await emptyToggle.isEnabled(),true);assert.equal(await emptyToggle.getAttribute('aria-expanded'),'false');
await emptyParent.click();assert.equal(await emptyToggle.getAttribute('aria-expanded'),'true');assert.equal(await emptyParent.getAttribute('aria-current'),'false');
await emptyToggle.click();assert.equal(await emptyToggle.getAttribute('aria-expanded'),'false');
assert.equal(await childButton.getAttribute('aria-current'),'page');assert.equal(await page.locator('#taskListTitle').textContent(),titleBefore);
await page.locator('[data-task-list-row-id="8"]').hover();await page.locator('#taskListItems').screenshot({path:'.cache/task-sublist-preview.png'});assert.equal(creates,3);assert.deepEqual(errors,[]);
async function remove(id,accept){const row=page.locator('[data-task-list-row-id="'+id+'"]');await row.hover();await row.locator('[data-task-list-more-button]').click();let stage=0;const handler=async d=>{confirmations.push(d.message());stage++;if(accept===false || (accept==='cancel-second' && stage===2))await d.dismiss();else await d.accept();};page.on('dialog',handler);await row.locator('[data-task-list-more-action="remove"]').click();await page.waitForLoadState('networkidle');page.off('dialog',handler);}
await remove(8,false);assert.equal(deletes,0);assert.equal(await page.locator('[data-task-list-row-id="8"]').count(),1);
await remove(8,'cancel-second');assert.equal(deletes,0);assert.equal(tasks.length,1);assert.match(confirmations.at(-1),/再次确认/);assert.match(confirmations.at(-2),/所有任务将一并删除/);failDelete=true;await remove(8,true);assert.equal(deletes,1);assert.equal(await page.locator('[data-task-list-row-id="8"]').count(),1);
failDelete=false;await remove(8,true);assert.equal(deletes,2);assert.equal(tasks.length,0);assert.equal(await page.locator('#taskRows').getByText('清单删除回归任务',{exact:true}).count(),0);assert.equal(await page.locator('[data-task-list-row-id="8"]').count(),0);
assert.equal(await page.locator('#taskStatusMenuLabel').innerText(),'全部任务');
assert.equal(await page.locator('#taskStatusMenuButton').getAttribute('aria-label'),'任务状态范围：全部任务');
assert.equal(await page.locator('#taskStatusMenu [data-task-status-scope="all"]').getAttribute('aria-checked'),'true');
await page.getByRole('button',{name:'QA',exact:true}).click();await remove(7,true);assert.equal(await page.locator('[data-task-list-row-id="7"]').count(),0);assert.equal(await page.locator('[data-task-list-row-id="10"]').getAttribute('data-depth'),'0');
await page.reload();await page.waitForLoadState('networkidle');assert.equal(await page.locator('[data-task-list-row-id="7"]').count(),0);assert.equal(await page.locator('[data-task-list-row-id="10"]').getAttribute('data-depth'),'0');assert.deepEqual(errors,[]);
lists.splice(0,lists.length,{id:30,name:'协作父清单',project_id:1,navigation_only:true},{id:31,name:'共享任务计划',project_id:1,parent_id:30,created_by:2});
await page.reload();await page.waitForLoadState('networkidle');
const ancestor=page.locator('[data-task-list-row-id="30"]');
assert.equal(await ancestor.locator('[data-task-list-add-button], [data-task-list-more-button]').count(),0);
if(await ancestor.locator('[data-task-list-id]').getAttribute('aria-expanded')!=='true')await ancestor.locator('[data-task-list-id]').click();
const shared=page.locator('[data-task-list-row-id="31"]');
await shared.waitFor({state:'visible'});
assert.equal(await shared.getAttribute('data-depth'),'1');
await shared.locator('.task-tree-item[data-task-list-id]').click();
assert.match(await page.locator('#taskListTitle').innerText(),/共享任务计划/);
await ancestor.locator('[data-task-list-id]').click();
assert.match(await page.locator('#taskListTitle').innerText(),/共享任务计划/);
assert.deepEqual(errors,[]);
console.log('PASS: hierarchy create/delete/reload; shared ancestors retain tree depth and only toggle without exposing management actions.');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
