const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1500,height:900}});
  const user={id:1,username:'admin',company_role:'admin',status:'active'};
  let allowed=true,posts=0;
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{if(localStorage.getItem('token'))return;localStorage.setItem('token','admin-session');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeView','projects');localStorage.setItem('activeProjectId','1');},user);
  await page.route('http://permission.test/**',async route=>{
   const request=route.request(),p=new URL(request.url()).pathname;
   if(p.startsWith('/api/')) {
    let data={user,token:request.headers()['authorization']?.replace(/^Bearer /,'')||'fixture',projects:[{id:1,name:'Project',owner_id:1}],permission_actor_id:user.id,account_permissions:{'project:create':allowed},users:[],members:[],tasks:[],bugs:[],task_lists:[],modules:[],versions:[],permissions:[],effective_permissions:{},matrix:{version:1,grants:{}},notifications:[],activity_logs:[],field_configurations:[]};
    if(p==='/api/v1/projects'&&request.method()==='POST') {posts++;data={project:{id:2,...request.postDataJSON()}};}
    return route.fulfill({json:data});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
  });
  await page.goto('http://permission.test/');await page.waitForLoadState('networkidle');
  const buttons=page.locator('[data-open-project-create]');
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('[data-open-project-create]')).some(b=>!b.hidden));
  await page.locator('[data-open-project-create]:visible').first().click();
  await page.locator('#projectCreateModal').waitFor({state:'visible'});
  await page.locator('#projectCreateForm [name="name"]').fill('Allowed project');
  await page.locator('#projectCreateForm [name="code"]').fill('ALLOWED');
  await page.locator('#projectCreateSaveButton').click();
  await page.locator('#projectCreateModal').waitFor({state:'hidden'});
  assert.equal(posts,1);
  // The same browser must drop the previous account's grant.
  user.id=2;user.company_role='member';user.username='member';allowed=false;
  await page.evaluate(user=>{localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('token','member-session');},user);
  await page.reload();await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('[data-open-project-create]:visible').count(),0);
  assert.equal(await buttons.evaluateAll(nodes=>nodes.every(n=>n.hidden&&n.disabled)),true);
  // Re-enabling markup cannot bypass the open or submit guards.
  await buttons.first().evaluate(button=>{button.hidden=false;button.disabled=false;button.click();});
  assert.equal(await page.locator('#projectCreateModal').isVisible(),false);
  await page.locator('#projectCreateForm').evaluate(form=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(posts,1);
  // A stale administrator label in local storage cannot grant creation.
  user.id=1;user.company_role='admin';
  await page.evaluate(user=>{localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('token','revoked-session');},user);
  await page.reload();await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('[data-open-project-create]:visible').count(),0);
  allowed=true;
  await page.reload();await page.waitForLoadState('networkidle');
  assert.ok(await page.locator('[data-open-project-create]:visible').count()>0);
  assert.deepEqual(errors,[]);
  console.log('PASS admin creation; member hidden entries; guarded open/submit; account switch and server grant revocation.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
