const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1500,height:900}});
  const user={id:1,username:'tester',company_role:'admin',status:'active'};
  const tasks=[101,102,103].map(id=>({id,title:'Task '+id,project_id:1,task_list_id:8,task_group_id:id===103?0:1,status:'new',priority:'P2',created_by:1,parent_task_id:0}));
  let deleteCalls=0,deleted=false,releaseDelete,releaseRefresh,releaseFailure,refreshRequested;
  const refreshStarted=new Promise(resolve=>refreshRequested=resolve);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks');},user);
  await page.route('http://delete.test/**',async route=>{
   const request=route.request(),p=new URL(request.url()).pathname;
   if(p.startsWith('/api/')) {
    if(request.method()==='DELETE') {
     deleteCalls++;
     if(p.endsWith('/102')){await new Promise(resolve=>releaseFailure=resolve);return route.fulfill({status:403,json:{error:'没有删除权限'}});}
     await new Promise(resolve=>releaseDelete=resolve);deleted=true;
     return route.fulfill({status:500,json:{error:'internal server error'}});
    }
    if(request.method()==='GET'&&/^\/api\/v1\/tasks\/(101|103)$/.test(p)&&deleted)return route.fulfill({status:404,json:{error:'task not found'}});
    if(p==='/api/v1/projects/1/tasks'&&deleted){refreshRequested();await new Promise(resolve=>releaseRefresh=resolve);}
    const grants={'task:create':true,'task:update':true,'task:assign':true};
    return route.fulfill({json:{user,token:'fixture',projects:[{id:1,name:'Project',owner_id:1,permission_actor_id:1,effective_permissions:grants}],users:[user],members:[{user_id:1,project_id:1}],tasks,
     task_lists:[{id:7,name:'QA',project_id:1,created_by:1},{id:8,name:'Plan',parent_id:7,project_id:1,created_by:1}],task_groups:[{id:1,name:'Pending',task_list_id:8,project_id:1,sort_order:0}],
     bugs:[],modules:[],versions:[],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,activity_logs:[],notifications:[],field_configurations:[]}});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
  });
  await page.goto('http://delete.test/');await page.waitForLoadState('networkidle');
  await page.locator('button.task-tree-item[data-task-list-id="8"]').click();await page.waitForLoadState('networkidle');
  const toggle=page.locator('[data-task-group-toggle="1"]');
  if(await toggle.count() && await toggle.getAttribute('aria-expanded')==='false') await toggle.click();
  const row=id=>page.locator(`#taskRows tr[data-task-id="${id}"]`);
  async function remove(id,accept=true){await row(id).locator('[data-task-detail-trigger]').first().dispatchEvent('contextmenu',{clientX:600,clientY:250});page.once('dialog',dialog=>accept?dialog.accept():dialog.dismiss());await page.locator('[data-task-context-action="delete"]').click();}
  await remove(101,false);assert.equal(deleteCalls,0);assert.equal(await row(101).count(),1);
  await remove(102);await row(102).waitFor({state:'detached',timeout:1000});
  await page.waitForTimeout(150);releaseFailure();await row(102).waitFor({state:'visible',timeout:3000});await page.waitForLoadState('networkidle');assert.equal(await row(102).count(),1,'failed delete restores row');
  await remove(101);
  await row(101).waitFor({state:'detached',timeout:1000});
  assert.match(await page.locator('[data-task-group-toggle="1"]').innerText(),/Pending\s*1/);
  await page.waitForTimeout(150);
  releaseDelete();
  await Promise.race([refreshStarted,new Promise((_,reject)=>setTimeout(()=>reject(new Error('refresh did not start: '+JSON.stringify(errors))),5000))]);
  await row(101).waitFor({state:'detached',timeout:3000});
  assert.match(await page.locator('[data-task-group-toggle="1"]').innerText(),/Pending\s*1/);
  const cached=await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('task-center-bootstrap:')).map(key=>JSON.parse(localStorage.getItem(key))));
  assert.ok(cached.length);assert.ok(cached.every(snapshot=>!snapshot.tasks.some(task=>task.id===101)));
  // Simulate a delayed old list response arriving after DELETE succeeded.
  releaseRefresh();await page.waitForLoadState('networkidle');
  assert.equal(await row(101).count(),0,'old response must not resurrect deleted task');
  assert.equal(await row(102).count(),1);
  assert.match(await page.locator('[data-task-group-toggle="1"]').innerText(),/Pending\s*1/);
  // The screenshot's ungrouped task must also disappear before the API responds.
  await remove(103);await row(103).waitFor({state:'detached',timeout:1000});
  await page.waitForTimeout(150);releaseDelete();
  await page.waitForTimeout(150);releaseRefresh();await page.waitForLoadState('networkidle');
  assert.equal(await row(103).count(),0);
  assert.ok(!(await page.locator('[data-app-toast]').allTextContents()).some(text=>text.includes('internal server error')),'committed deletion must not show server error toast');
  assert.deepEqual(errors,[]);
  console.log('PASS Chrome immediate removal before DELETE response, grouped and ungrouped/count/cache; stale response ignored; cancelled/failed delete keeps task.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
