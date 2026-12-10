const fs=require('fs'),path=require('path'),assert=require('assert/strict');const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});try{
const page=await browser.newPage({viewport:{width:1400,height:900}}),user={id:1,username:'tester',company_role:'admin',status:'active'};
const lists=[{id:7,name:'QA',project_id:1,created_by:1},{id:8,name:'每日任务',parent_id:7,project_id:1,created_by:1},{id:9,name:'其他清单',parent_id:7,project_id:1,created_by:1}];let groups=[],tasks=[],failNext=false,groupCalls=0;
page.setDefaultTimeout(7000);
const errors=[];page.on('pageerror',e=>errors.push(e.message));
let grants={'task:create':true,'task:group_create':true,'task:update':true,'task:assign':true,'project:update':true,'project:delete':true};
const disclosures=new Map();
await page.addInitScript(()=>{
 const visibleKeys=['title','status','priority','assignee','start-at','due-at','creator','task-list'];
 for(const id of [1,2]) localStorage.setItem('task-center-field-configuration:'+id,JSON.stringify({version:3,order:visibleKeys,visibleKeys}));
});
await page.addInitScript(user=>{if(localStorage.getItem('token')) return;localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeView','tasks');localStorage.setItem('activeProjectId','1')},user);
await page.route('http://groups.test/**',async route=>{const p=new URL(route.request().url()).pathname;if(p.startsWith('/api/')){
if(p.endsWith('/task-disclosures')){
  if(route.request().method()==='PUT'){
    const {kind,list_id,item_id,expanded}=route.request().postDataJSON(), key=[user.id,kind,list_id,item_id].join(':');
    if(expanded) disclosures.set(key,{kind,list_id,item_id}); else disclosures.delete(key);
    return route.fulfill({status:204});
  }
  return route.fulfill({json:{expanded:[...disclosures.entries()].filter(([key])=>key.startsWith(user.id+':')).map(([,entry])=>entry)}});
}
let data={permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,user,token:'fixture',projects:[{id:1,name:'项目',owner_id:1,permission_actor_id:user.id,effective_permissions:grants}],users:[user],members:[{user_id:user.id}],task_lists:lists,task_groups:groups,tasks,bugs:[],versions:[],modules:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[],field_configurations:[]};
if(p==='/api/v1/users' && user.id===2) return route.fulfill({status:403,json:{error:'forbidden'}});
if(p.endsWith('/members')) {
 data.members=[{user_id:user.id,project_id:1},{user_id:3,project_id:1},{user_id:4,project_id:1}];
 data.users=[user,{id:3,username:'project-peer',display_name:'Project peer',status:'active'},{id:4,username:'inactive-peer',status:'disabled'}];
}
if(p.endsWith('/task-groups')&&route.request().method()==='POST'){groupCalls++;if(failNext){failNext=false;return route.fulfill({status:400,json:{error:'模拟创建失败'}})}const body=route.request().postDataJSON();const group={...body,id:groups.length+1,project_id:1,created_by:1};groups.push(group);data={task_group:group}}
if(p.endsWith('/tasks')&&route.request().method()==='POST'){const task={...route.request().postDataJSON(),id:100+tasks.length,project_id:1,created_by:1,parent_task_id:0};tasks.push(task);data={task}}
return route.fulfill({json:data})}const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.mjs':'application/javascript','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'})});
await page.goto('http://groups.test/');await page.waitForLoadState('networkidle');
assert.equal(await page.locator('.task-create-actions').isVisible(),false);
await page.locator('button.task-tree-item[data-task-list-id="7"]').click();
assert.equal(await page.locator('.task-create-actions').isVisible(),false);
await page.locator('button.task-tree-item[data-task-list-id="7"]').click();await page.locator('button.task-tree-item[data-task-list-id="8"]').click();await page.waitForLoadState('networkidle');
const createGroup=page.locator('[data-task-group-create]');await createGroup.click();let dialog=page.getByRole('dialog',{name:'新建分组'});await dialog.getByRole('button',{name:'取消',exact:true}).click();assert.equal(groupCalls,0);
async function create(name){await createGroup.click();dialog=page.getByRole('dialog',{name:'新建分组'});await dialog.getByLabel('分组名称').fill(name);await dialog.getByRole('button',{name:'创建',exact:true}).click()}
failNext=true;await create('待开始');await dialog.getByRole('alert').filter({hasText:'模拟创建失败'}).waitFor();assert.equal(await dialog.getByLabel('分组名称').inputValue(),'待开始');await dialog.getByRole('button',{name:'创建',exact:true}).click();await dialog.waitFor({state:'detached'});
assert.equal(groups[0].task_list_id,8);const first=page.locator('[data-task-group-toggle="1"]');await first.waitFor();assert.match(await first.innerText(),/待开始\s*0/);assert.equal(await first.getAttribute('aria-expanded'),'false');await first.click();
await page.locator('[data-open-task-create]').click();await page.getByRole('textbox',{name:'任务标题',exact:true}).fill('分组中的任务');await page.getByRole('textbox',{name:'任务标题',exact:true}).press('Enter');await page.locator('#taskRows tr[data-task-id="100"]').waitFor();assert.equal(tasks[0].task_group_id,1);assert.equal(tasks[0].task_list_id,8);assert.match(await first.innerText(),/待开始\s*1/);
await first.click();assert.equal(await page.locator('#taskRows tr[data-task-id="100"]').count(),0);await first.click();await page.locator('#taskRows tr[data-task-id="100"]').waitFor();
await create('进行中');await dialog.waitFor({state:'detached'});await create('已完成');await dialog.waitFor({state:'detached'});
assert.equal(await page.locator('[data-task-group-toggle="2"]').getAttribute('aria-expanded'),'false');
assert.equal(await page.locator('[data-task-group-toggle="3"]').getAttribute('aria-expanded'),'false');
await page.reload();await page.waitForLoadState('networkidle');
await page.locator('button.task-tree-item[data-task-list-id="8"]').click();await page.waitForLoadState('networkidle');
for(const [id,expanded] of [[1,'true'],[2,'false'],[3,'false']])assert.equal(await page.locator('[data-task-group-toggle="'+id+'"]').getAttribute('aria-expanded'),expanded);
await page.locator('[data-task-group-toggle="1"]').click();
await page.locator('[data-task-group-toggle="2"]').click();
await page.reload();await page.waitForLoadState('networkidle');
await page.locator('button.task-tree-item[data-task-list-id="8"]').click();await page.waitForLoadState('networkidle');
for(const [id,expanded] of [[1,'false'],[2,'true'],[3,'false']])assert.equal(await page.locator('[data-task-group-toggle="'+id+'"]').getAttribute('aria-expanded'),expanded);
assert.equal(await page.locator('#taskRows tr[data-task-id="100"]').count(),0);
console.log('PASS default collapsed task groups and explicit per-group disclosure preferences after two reloads.');
await page.locator('[data-task-group-toggle="1"]').click();
await page.locator('#taskRows').screenshot({path:'.cache/task-groups-preview.png'});
await page.locator('button.task-tree-item[data-task-list-id="9"]').click();await page.waitForLoadState('networkidle');assert.equal(await page.locator('[data-task-group-toggle="1"]').count(),0);
await page.reload();await page.waitForLoadState('networkidle');await page.locator('button.task-tree-item[data-task-list-id="8"]').click();await page.waitForLoadState('networkidle');await page.locator('[data-task-group-toggle="1"]').waitFor();assert.equal(await page.locator('[data-task-group-toggle]').count(),3);assert.match(await page.locator('[data-task-group-toggle="1"]').innerText(),/待开始\s*1/);
await page.locator('[data-open-task-create]').click();
assert.equal(await page.locator('#taskRows [data-task-group-heading="1"] ~ .task-group-inline-create #taskQuickCreateTitle').count(),1);
assert.equal(await page.locator('#taskQuickCreateRows #taskQuickCreateTitle').count(),0);
const draftRow = page.locator('#taskRows .task-group-inline-create').first();
assert.equal(await draftRow.locator('[data-task-field-key="task-list"]').innerText(), '每日任务');
const owner = draftRow.getByRole('button', {name:'选择负责人'});
assert.match(await owner.innerText(), /tester/);
assert.equal(tasks[0].assignee_id,1);
assert.equal(Date.parse(tasks[0].due_date)-Date.parse(tasks[0].start_date),7*86400000);
assert.equal(await draftRow.locator('[data-date-field-key="start_date"]').innerText(),tasks[0].start_date);
assert.equal(await draftRow.locator('[data-date-field-key="due_date"]').innerText(),tasks[0].due_date);
await page.getByRole('textbox',{name:'任务标题',exact:true}).fill('子清单任务');
const priorityTrigger=draftRow.locator('[data-task-field-key="priority"] .compact-dropdown__trigger');
await priorityTrigger.click();
const priorityMenu=page.locator('.compact-dropdown__menu:visible');
await priorityMenu.getByRole('option',{name:'高',exact:true}).click();
assert.equal(tasks.length,1,'choosing priority must not submit the draft');
assert.equal(await page.getByRole('textbox',{name:'任务标题',exact:true}).inputValue(),'子清单任务');
assert.equal(await draftRow.locator('[data-task-quick-create-field="priority"]').inputValue(),'P1');
const selectedColor=await priorityTrigger.locator('.compact-dropdown__trigger-label').evaluate(el=>getComputedStyle(el).backgroundColor);
assert.notEqual(selectedColor,'rgba(0, 0, 0, 0)');
await priorityTrigger.click();
assert.equal(await page.locator('.compact-dropdown__menu:visible [aria-selected="true"] .compact-dropdown__option-label').evaluate(el=>getComputedStyle(el).backgroundColor),selectedColor);
await page.keyboard.press('Escape');
await owner.click();
await page.locator('#globalAssigneePicker [data-assignee-id="1"]').click();
assert.match(await owner.innerText(), /tester/);
assert.equal(await page.getByRole('textbox',{name:'任务标题',exact:true}).inputValue(), '子清单任务');
const geometry = await page.evaluate(() => {
 const draft = document.querySelector('#taskRows .task-group-inline-create');
 const row = document.querySelector('#taskRows tr[data-task-id="100"]');
 const x = el => el.getBoundingClientRect().left;
 return ['status','priority','creator','task-list'].map(key => {
   const a=draft.querySelector(`[data-task-field-key="${key}"]`), b=row.querySelector(`[data-task-field-key="${key}"]`);
   const contentX = el => { const range=document.createRange(); range.selectNodeContents(el.querySelector('.task-status-badge,.task-priority-badge,.task-table-member-tag,.compact-dropdown__trigger-label') || el.querySelector('.task-table-inline-editable') || el); return range.getBoundingClientRect().left; };
   return {key, cellDiff:x(a)-x(b),contentDiff:contentX(a)-contentX(b),draftPadding:getComputedStyle(a).padding,normalPadding:getComputedStyle(b).padding,buttonPadding:b.querySelector("button") && getComputedStyle(b.querySelector("button")).padding};
 });
});
const titleOffset = await page.evaluate(() => {
 const input=document.querySelector('#taskQuickCreateTitle');
 const existing=document.querySelector('#taskRows tr[data-task-id="100"] .task-title-inline-edit');
 const range=document.createRange();range.selectNodeContents(existing);
 const style=getComputedStyle(input);
 return input.getBoundingClientRect().left+parseFloat(style.paddingLeft)+parseFloat(style.borderLeftWidth)-range.getBoundingClientRect().left;
});
assert.ok(Math.abs(titleOffset)<=1, `title text offset: ${titleOffset}`);
for(const item of geometry) { assert.ok(Math.abs(item.cellDiff)<1, JSON.stringify(item)); assert.ok(Math.abs(item.contentDiff)<2, JSON.stringify(item)); }
await page.locator('#taskRows').screenshot({path:'.cache/task-quick-create-fields.png'});

await page.getByRole('textbox',{name:'任务标题',exact:true}).press('Enter');
await page.locator('#taskRows tr[data-task-id="101"]').waitFor();
assert.equal(tasks[1].priority,'P1');assert.equal(tasks[1].task_list_id,8);assert.equal(tasks[1].task_group_id,1);assert.equal(tasks[1].assignee_id,1);
for(const filter of ['responsible','following','activity','all','created','assigned','completed']){
await page.locator('[data-task-center-filter="'+filter+'"]').click();await page.waitForLoadState('networkidle');
assert.equal(await page.locator('.task-create-actions').isVisible(),false,filter);
assert.equal(await page.locator('#taskRows [data-task-group-add-task]').count(),0,filter);
}
await page.locator('button.task-tree-item[data-task-list-id="9"]').click();await page.waitForLoadState('networkidle');
assert.equal(await page.locator('.task-create-actions').isVisible(),true);
await page.locator('[data-open-task-create]').click();await page.getByRole('textbox',{name:'任务标题',exact:true}).fill('未提交');
await page.locator('[data-task-center-filter="all"]').click();
assert.equal(await page.locator('#taskQuickCreateTitle').count(),0);
// Switch to a different account in the same browser and load that account's project members.
user.id=2; user.username='collaborator'; user.display_name='协作成员'; user.company_role='member';
await page.evaluate(user=>{localStorage.setItem('token','second-account');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeView','tasks')}, user);
await page.reload(); await page.waitForLoadState('networkidle');
await page.locator('button.task-tree-item[data-task-list-id="9"]').click(); await page.waitForLoadState('networkidle');
await page.locator('[data-open-task-create]').click();
const secondDraft=page.locator('.task-quick-create-row').first();
assert.equal(await secondDraft.locator('[data-task-field-key="task-list"]').innerText(), '其他清单');
assert.match(await secondDraft.locator('[data-task-field-key="creator"]').innerText(), /协作成员/);
await secondDraft.getByRole('button',{name:'选择负责人'}).click();
assert.equal(await page.locator('#globalAssigneePicker [data-assignee-id="1"]').count(),0);
assert.equal(await page.locator('#globalAssigneePicker [data-assignee-id="4"]').count(),0);
await page.locator('#globalAssigneePicker [data-assignee-id="3"]').click();
assert.match(await secondDraft.getByRole('button',{name:'选择负责人'}).innerText(), /Project peer/);
await page.getByRole('textbox',{name:'任务标题',exact:true}).fill('另一个账号的任务');
await page.getByRole('textbox',{name:'任务标题',exact:true}).press('Enter');
await page.locator('#taskRows tr[data-task-id="102"]').waitFor();
assert.equal(tasks[2].task_list_id,9);assert.equal(tasks[2].assignee_id,3);
assert.match(await page.locator('#taskRows tr[data-task-id="102"] [data-task-field-key="assignee"]').innerText(), /Project peer/);
// A saved permission change must control this account's UI, even with an old session.
grants={'task:create':false,'task:assign':false,'project:update':false,'project:delete':false};
await page.reload();await page.waitForLoadState('networkidle');
await page.locator('button.task-tree-item[data-task-list-id="9"]').click();await page.waitForLoadState('networkidle');
assert.equal(await page.locator('.task-create-actions').isVisible(),false);
assert.equal(await page.locator('#taskRows [data-task-group-add-task]').count(),0);
assert.equal(await page.locator('#taskRows [data-global-assignee-trigger]').count(),0);
await page.locator('[data-view="projects"]').first().click();await page.waitForLoadState('networkidle');
assert.equal(await page.locator('[data-edit-project="1"]').isDisabled(),true);
assert.equal(await page.locator('[data-delete-project="1"]').isDisabled(),true);
// Create and assign are independent: a creator can save an unassigned task.
grants['task:create']=true;
await page.locator('[data-view="tasks"]').first().click();
await page.reload();await page.waitForLoadState('networkidle');
await page.locator('button.task-tree-item[data-task-list-id="9"]').click();await page.waitForLoadState('networkidle');
await page.locator('[data-open-task-create]').click();
assert.equal(await page.locator('.task-quick-create-row [data-global-assignee-trigger]').count(),0);
await page.getByRole('textbox',{name:'任务标题',exact:true}).fill('有创建权限，无分配权限');
await page.getByRole('textbox',{name:'任务标题',exact:true}).press('Enter');
await page.locator('#taskRows tr[data-task-id="103"]').waitFor();
assert.equal(Number(tasks[3].assignee_id)||0,0);
assert.deepEqual(errors,[]);console.log('PASS account switching, permission revocation, disabled project actions, hidden assignment, permitted creation and inline field alignment.');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
