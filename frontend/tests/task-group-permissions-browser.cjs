const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  for(const allowed of [true,false]) {
   const page=await browser.newPage(),user={id:2,username:'fixture',company_role:'member',status:'active'};
   const grants={'task:create':true,'task:group_create':allowed,'field:update':true};
   const lists=[{id:7,name:'QA',project_id:1,created_by:2},{id:8,name:'Child',parent_id:7,project_id:1,created_by:2}];
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks')},user);
   await page.route('http://group-permission.test/**',async route=>{
    const p=new URL(route.request().url()).pathname;
    if(p.startsWith('/api/')) return route.fulfill({json:{user,token:'fixture',projects:[{id:1,name:'Project',owner_id:allowed?2:1,permission_actor_id:2,effective_permissions:grants}],users:[user],members:[{user_id:2,project_id:1}],task_lists:lists,task_groups:[{id:1,name:'Pending',project_id:1,task_list_id:8}],tasks:[],bugs:[],versions:[],modules:[],activity_logs:[],notifications:[],field_configurations:[],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants}});
    return route.fulfill({body:fs.readFileSync(path.join(process.cwd(),'frontend',p==='/'?'index.html':p)),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(p==='/'?'index.html':p)]||'text/plain'});
   });
   await page.goto('http://group-permission.test/');await page.waitForLoadState('networkidle');
   await page.getByRole('button',{name:'Child',exact:true}).click();await page.waitForLoadState('networkidle');
   assert.equal(await page.locator('[data-task-group-create]').isVisible(),allowed);
   assert.equal(await page.locator('#taskCreateMenuButton').isVisible(),allowed);
   assert.equal(await page.locator('[data-task-create-group]').evaluate(el=>el.hidden),!allowed);
   assert.equal(await page.locator('.task-create-actions').isVisible(),true,'normal task creation stays available');
   if(allowed){await page.locator('[data-task-group-create]').click();assert.equal(await page.locator('.task-group-create-dialog').isVisible(),true);await page.keyboard.press('Escape');}
   else {await page.locator('[data-task-create-group]').evaluate(el=>el.click());assert.equal(await page.locator('.task-group-create-dialog').count(),0,'programmatic click is guarded');}
   assert.deepEqual(errors,[]);await page.close();
  }
  console.log('PASS: group creation footer/menu follow permission; task creation unaffected; forbidden click guarded.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
