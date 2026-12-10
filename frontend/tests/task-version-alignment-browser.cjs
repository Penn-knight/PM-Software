const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try { for(const width of [1500,2560]) {
  const page=await browser.newPage({viewport:{width,height:950}});
  const user={id:7,username:'tester',company_role:'admin',status:'active'};
  const fields=[{field_id:'release',title:'版本',field_type:'single-select',options:['旧选项']}];
  const errors=[];
  const tasks=[{id:101,title:'版本下拉验证',project_id:1,status:'new',priority:'P2',created_by:7,assignee_id:7,custom_fields:{release:'旧选项'}}];
  let taskWrites=0;
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({user})=>{
   localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks');
   localStorage.setItem('task-center-custom-field-preferences:7:1',JSON.stringify({release:{taskCenterAttached:true,bugCenterAttached:true}}));
   localStorage.setItem('task-center-field-configuration:7',JSON.stringify({order:['task-id','title','custom:release','status'],visibleKeys:['task-id','title','custom:release','status']}));
  },{user});
  await page.route('https://**',r=>r.abort());
  await page.route('http://workflow.test/**',async route=>{
   const url=new URL(route.request().url()),p=url.pathname,method=route.request().method();
   if(p.startsWith('/api/')){
    let data={user,token:'fixture',projects:[{id:1,name:'项目',owner_id:7}],users:[user],members:[{user_id:7}],tasks,bugs:[],task_lists:[],task_groups:[],task_custom_fields:fields,field_configurations:[],versions:[],modules:[],notifications:[],activity_logs:[],test_cases:[],test_runs:[]};
    if(p==='/api/v1/tasks/101/fields'&&method==='PATCH'){taskWrites++;Object.assign(tasks[0],route.request().postDataJSON());data={task:tasks[0]};}
    return route.fulfill({json:data});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
  });
  await page.goto('http://workflow.test/');await page.waitForLoadState('networkidle');

  const cell=page.locator('#taskRows tr[data-task-id="101"] td[data-task-field-key="custom:release"]');
  const before=await cell.locator('.configured-field-badge').boundingBox();
  await cell.locator('[data-task-inline-field]').click();
  await page.locator('.compact-dropdown__menu:visible').waitFor();
  const after=await cell.locator('.compact-dropdown__trigger-label').boundingBox();
  console.log({viewport:width,before,after});
  assert(Math.abs(after.x-before.x)<0.5, 'opening a version dropdown must keep the selected badge in place');
  await page.locator('#taskTable thead').click();
  const closed=await cell.locator('.configured-field-badge').boundingBox();
  assert(Math.abs(closed.x-before.x)<0.5, 'closing must keep the badge in place');
  assert.equal(taskWrites,0);assert.deepEqual(errors,[]);
  await page.close();
 } }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
