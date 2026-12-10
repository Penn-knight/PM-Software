const fs=require('fs'),path=require('path'),assert=require('assert/strict');const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),user={id:1,username:'tester',company_role:'admin',status:'active'};
 const lists=[{id:7,name:'QA',project_id:1,created_by:1},{id:8,name:'Child',parent_id:7,project_id:1,created_by:1}];
 let releaseRefresh,holdRefresh=false;const refreshGate=new Promise(resolve=>releaseRefresh=resolve);
 let groups=[{id:1,name:'待开始',project_id:1,task_list_id:8,task_count:1},{id:2,name:'进行中',project_id:1,task_list_id:8,task_count:0},{id:3,name:'已完成',project_id:1,task_list_id:8,task_count:0}],tasks=[{id:101,title:'已有任务',project_id:1,task_list_id:8,task_group_id:1,parent_task_id:0,created_by:1,status:'new',priority:'P2'}],fail=false,renames=0,orders=0;
 tasks.push({id:100,title:'分组原有任务',project_id:1,task_list_id:8,task_group_id:2,parent_task_id:0,created_by:1,status:'new',priority:'P2'});groups[1].task_count=1;
 lists.push({id:9,name:'Other',parent_id:7,project_id:1,created_by:1});groups.push({id:4,name:'其他分组',project_id:1,task_list_id:9,task_count:1});tasks.push({id:103,title:'另一清单任务',project_id:1,task_list_id:9,task_group_id:4,parent_task_id:0,created_by:1,status:'new',priority:'P2'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(u=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(u));localStorage.setItem('activeView','tasks');localStorage.setItem('activeProjectId','1')},user);
 await page.route('http://actions.test/**',async route=>{const p=new URL(route.request().url()).pathname,method=route.request().method();if(p.startsWith('/api/')){
 if(holdRefresh&&method==='GET'&&(/\/(tasks|task-groups)$/.test(p)))await refreshGate;
 let data={user,token:'fixture',projects:[{id:1,name:'项目',owner_id:1}],users:[user],members:[{user_id:1}],task_lists:lists,task_groups:groups,tasks,bugs:[],versions:[],modules:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[],field_configurations:[]};
 if(p.endsWith('/task-lists/8')&&method==='PATCH'){lists[1].name=route.request().postDataJSON().name;data={task_list:{id:8,name:lists[1].name}};}
 const match=p.match(/task-groups\/(\d+)$/);
 if(match&&method==='PATCH'){renames++;if(fail){fail=false;return route.fulfill({status:400,json:{error:'模拟失败'}})}const g=groups.find(g=>g.id===Number(match[1]));g.name=route.request().postDataJSON().name;data={task_group:g}}
 if(match&&method==='DELETE'){const id=Number(match[1]);assert.equal(tasks.some(t=>t.task_group_id===id),false);groups=groups.filter(g=>g.id!==id);data={deleted:true}}
 if(p.endsWith('/task-groups/order')){orders++;const ids=route.request().postDataJSON().ids;assert.equal(new Set(ids).size,groups.length);groups=ids.map(id=>groups.find(g=>g.id===id));data={task_groups:groups}}
 if(p.endsWith('/tasks')&&method==='POST'){const t={...route.request().postDataJSON(),id:102,project_id:1,created_by:1,parent_task_id:0};tasks.push(t);groups.find(g=>g.id===t.task_group_id).task_count++;data={task:t}}
 return route.fulfill({json:data})}return route.fulfill({body:fs.readFileSync(path.join(process.cwd(),'frontend',p==='/'?'index.html':p)),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[path.extname(p)]||'text/html'})});
 await page.goto('http://actions.test/');await page.waitForLoadState('networkidle');await page.getByRole('button',{name:'Child',exact:true}).click();await page.waitForLoadState('networkidle');

 holdRefresh=true;
 for(const [id,taskID,absentID] of [[9,103,101],[8,101,103]]){
  const visible=await page.evaluate(({id,taskID,absentID})=>{document.querySelector(`button.menu-item[data-task-list-id="${id}"]`).click();return {present:!!document.querySelector(`tr[data-task-id="${taskID}"]`),absent:!document.querySelector(`tr[data-task-id="${absentID}"]`)}},{id,taskID,absentID});
  assert.deepEqual(visible,{present:true,absent:true},'switch paints cached tasks before network response');
 }
 releaseRefresh();holdRefresh=false;await page.waitForLoadState('networkidle');
 await page.locator('[data-task-list-more-button][aria-controls="task-list-more-menu-8"]').click({force:true});
 await page.locator('[data-task-list-more-action="rename"][data-task-list-id="8"]').click();
 const input=page.locator('[data-task-list-rename-input]');await input.fill('任务计划');await input.press('Enter');await input.waitFor({state:'detached'});
 assert.equal(await page.locator('#taskListTitle').innerText(),'任务计划');assert.equal(await page.locator('tr[data-task-id="101"]').count(),1);
 assert.equal(await page.locator('.task-create-actions').isVisible(),true,'renaming preserves child list metadata');
 const fontSizes=await page.locator('.side-panel .menu-item,.side-panel .task-tree-heading,.side-panel .side-section > p').evaluateAll(els=>[...new Set(els.map(el=>getComputedStyle(el).fontSize))]);
 assert.deepEqual(fontSizes,['14px']);
 assert.deepEqual(errors,[]);console.log('PASS immediate cached child-list switching with held requests, rename metadata/title/tasks, shared 14px tree typography');
 await page.screenshot({path:'.cache/task-list-immediate.png'});
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});

