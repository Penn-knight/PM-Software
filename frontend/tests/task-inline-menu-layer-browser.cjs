const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1600,height:950}});
  const user={id:1,username:'tester',company_role:'admin',status:'active'};
  const lists=[{id:7,name:'QA',project_id:1,created_by:1},{id:8,name:'Child',parent_id:7,project_id:1,created_by:1}];
  lists.push({id:9,name:'Empty parent',project_id:1,created_by:1},{id:10,name:'Other child',parent_id:7,project_id:1,created_by:1});
  const groups=[1,2,3,4].map(id=>({id,name:'分组'+id,project_id:1,task_list_id:8,task_count:id===1?2:0}));
  const tasks=[101,102].map(id=>({id,title:'测试任务'+id,project_id:1,task_list_id:8,task_group_id:1,parent_task_id:0,created_by:1,status:'new',priority:'P2'}));
  const errors=[];let writes=0;page.on('pageerror',e=>errors.push(e.message));
  const grants={'task:create':true,'task:group_create':true,'bug:create':true,'field:update':true};
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks')},user);
  await page.route('https://**',r=>r.abort());
  await page.route('http://layers.test/**',async route=>{
   const p=new URL(route.request().url()).pathname;
   if(p.startsWith('/api/')){
    let data={user,token:'fixture',projects:[{id:1,name:'项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,users:[user],members:[{user_id:1,project_id:1}],tasks,task_lists:lists,task_groups:groups,bug_lists:lists,bug_groups:[],bugs:[],versions:[],modules:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[],field_configurations:[],task_custom_fields:[]};
    if(p==='/api/v1/tasks/102/fields'&&route.request().method()==='PATCH'){writes++;Object.assign(tasks[1],route.request().postDataJSON());data={task:tasks[1]}}
    if(p==='/api/v1/tasks/102/status'&&route.request().method()==='PATCH'){writes++;const {status}=route.request().postDataJSON();Object.assign(tasks[1],{status,task_group_id:Number(status.split(':')[1])});data={task:tasks[1]}}
    return route.fulfill({json:data});
   }
   return route.fulfill({body:fs.readFileSync(path.join(process.cwd(),'frontend',p==='/'?'index.html':p)),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(p)]||'text/html'});
  });
  await page.goto('http://layers.test/');await page.waitForLoadState('networkidle');
  if(!await page.locator('button.menu-item[data-task-list-id="8"]').isVisible()) await page.getByRole('button',{name:'QA',exact:true}).click();
  await page.locator('button.menu-item[data-task-list-id="8"]').click();await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('#taskRows [data-task-group-heading]').count(),4);
  for(const filter of ['completed','responsible','following','created','all']){
   await page.locator('[data-task-center-filter="'+filter+'"]').click();
   await page.waitForLoadState('networkidle');
   assert.equal(await page.locator('#taskRows .task-group-heading-row').count(),0,filter+' has no group headings');
   assert.equal(await page.locator('#taskRows [data-task-group-create]').count(),0,filter+' has no create-group entry');
   assert.equal(await page.locator('#taskGroupMenuButton').isVisible(),true);
   if(filter==='all'||filter==='created') assert.equal(await page.locator('#taskRows .task-table-row').count(),2,filter+' keeps its tasks');
  }
  await page.locator('#taskGroupMenuButton').click();
  await page.locator('[data-task-group-mode="priority"]').click();
  assert.equal(await page.locator('#taskRows .task-group-heading-row').count(),1);
  assert.equal(await page.locator('#taskRows .task-table-row').count(),2);
  const background = el => getComputedStyle(el).backgroundColor;
  const taskBackgrounds = await page.locator('.task-list-toolbar .task-list-toolbar-item').evaluateAll(items => items.map(el => getComputedStyle(el).backgroundColor));
  await page.locator('[data-task-center-filter="activity"]').click();
  assert.equal(await page.locator('#taskGroupMenuButton').isVisible(),false);
  await page.locator('[data-view="bugs"]').first().click();
  await page.locator('#bugGroupMenuButton').waitFor();
  const bugBackground = await page.locator('#bugGroupMenuButton').evaluate(background);
  assert.equal(bugBackground,'rgba(0, 0, 0, 0)');
  assert.ok(taskBackgrounds.every(color => color === bugBackground));
  const bugList = page.locator('[data-bug-list-id="8"]');
  if(!await bugList.isVisible()) await page.locator('[data-bug-list-id="7"]').click();
  await bugList.click();
  assert.equal(await page.locator('#bugGroupMenuButton').isVisible(),false);
  async function splitAppearance(target) {
   const toggle=page.locator(`#${target}CreateMenuButton`);
   await toggle.click();
   const appearance=await toggle.evaluate(button=>{
    const primary=button.previousElementSibling, menu=button.nextElementSibling;
    const [left,right,popup]=[primary,button,menu].map(el=>el.getBoundingClientRect());
    const row=menu.querySelector('[role="menuitem"]');
    const style=el=>{const s=getComputedStyle(el);return [s.backgroundColor,s.color,s.borderRadius,s.fontSize,s.fontWeight];};
    return {primary:style(primary),toggle:style(button),menu:style(menu),row:style(row),
     width:left.width+right.width,height:left.height,arrowWidth:right.width,arrowHeight:right.height,
     seam:right.left-left.right,verticalOffset:right.top-left.top,menuLeft:popup.left-left.left,menuRight:popup.right-right.right,
     menuGap:popup.top-right.bottom,path:button.querySelector('path').getAttribute('d')};
   });
   await toggle.click();
   return appearance;
  }
  const bugSplit=await splitAppearance('bug');
  await page.locator('[data-view="tasks"]').first().click();
  await page.locator('button.menu-item[data-task-list-id="8"]').click();await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('#taskRows [data-task-group-heading]').count(),4,'child list keeps its groups');
  assert.equal(await page.locator('#taskRows [data-task-group-create]').count(),1);
  assert.equal(await page.locator('#taskGroupMenuButton').isVisible(),false);
  const taskSplit=await splitAppearance('task');
  assert.deepEqual(taskSplit,bugSplit);
  assert.deepEqual([taskSplit.seam,taskSplit.verticalOffset,taskSplit.menuLeft,taskSplit.menuRight],[0,0,0,0]);
  assert.equal(taskSplit.height,taskSplit.arrowHeight);
  for(const field of ['priority','status']){
   await page.locator(`[data-task-id="102"][data-task-inline-field="${field}"]`).click();
   const menu=page.locator(field==='status' ? '.status-transition' : '.task-priority-menu[role="listbox"]');await menu.waitFor();
   const options=menu.locator(field==='status' ? '.transition-states label' : 'button');
   const covered=await options.evaluateAll(options=>options.flatMap(el=>{
    const r=el.getBoundingClientRect();const failures=[];
    for(const ratio of [.2,.5,.8]){
     const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height*ratio);
     if(!el.contains(hit)) failures.push({option:el.textContent,hit:hit?.outerHTML.slice(0,200)});
    }
    return failures;
   }));
   assert.deepEqual(covered,[],`${field} options must paint above every following group row`);
   await options.last().click();
   if(field==='status') await menu.getByRole('button',{name:'确定',exact:true}).click();
   await menu.waitFor({state:'detached'});
   await page.locator(`[data-task-id="102"][data-task-inline-field="${field}"]`).waitFor();
  }
  assert.equal(writes,2);assert.deepEqual(errors,[]);
  assert.equal(tasks[1].task_group_id,4);
  assert.equal(tasks[1].task_list_id,8);
  console.log('PASS work toolbar grouping, list navigation and grouped inline edits');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
