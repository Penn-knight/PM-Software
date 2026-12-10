const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1600,height:1000}});
  let user={id:1,username:'owner',company_role:'member',status:'active'},manage=true,edit=true;
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{if(!localStorage.getItem('token')){localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify({id:1,username:'owner',company_role:'member',status:'active'}));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks');}});
  await page.route('http://field-policy.test/**',async route=>{
   const request=route.request(),p=new URL(request.url()).pathname;
   if(p.startsWith('/api/')) {
    const grants={'field:manage':manage,'field:reorder':edit,'field:update':edit,'task:create':true,'task:assign':false,'bug:assign':false};
    return route.fulfill({json:{user,token:'fixture',projects:[{id:1,name:'Project',owner_id:1,permission_actor_id:user.id,effective_permissions:grants}],users:[user],members:[{user_id:user.id,project_id:1}],tasks:[{id:101,title:'Existing task',project_id:1,status:'new',priority:'P2',created_by:1,assignee_id:user.id}],bugs:[{id:201,title:'Existing bug',project_id:1,status:'new',priority:'P2',severity:'major',assignee_id:user.id}],task_lists:[],modules:[],versions:[],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,activity_logs:[],notifications:[],field_configurations:[],task_custom_fields:[]}});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
  });
  async function load(view='tasks') {
   await page.evaluate(({user,view})=>{localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeView',view);}, {user,view});
   await page.reload();await page.waitForLoadState('networkidle');
   assert.deepEqual(errors,[]);
  }
  async function drag(kind,from,to){
   await page.evaluate(({kind,from,to})=>{
    const attr=kind==='task'?'data-task-field-key':'data-bug-column-key';
    const root=document.querySelector(kind==='task'?'#taskFieldConfigMenu .task-field-config-list':'#bugColumnMenu');
    const source=root.querySelector(`[${attr}="${from}"]`),target=root.querySelector(`[${attr}="${to}"]`);
    (source.querySelector('.task-field-config-drag')||source).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    const dataTransfer=new DataTransfer();dataTransfer.setData('text/plain',from);
    source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer,cancelable:true}));
    target.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer,cancelable:true}));
    source.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer}));
   },{kind,from,to});
  }
  async function verify(kind){
   const task=kind==='task',menu=page.locator(task?'#taskFieldConfigMenu .task-field-config-list':'#bugColumnMenu');
   await page.locator(task?'#taskFieldConfigButton':'#bugColumnMenuButton').click();
   const add=page.locator(task?'#taskFieldConfigAddButton':'#bugFieldConfigAddButton');
   assert.equal(await add.isVisible(),manage,JSON.stringify(await add.evaluate(el=>({hidden:el.hidden,disabled:el.disabled,display:getComputedStyle(el).display})))+' '+user.id);
   const eye=menu.locator(task?'[data-task-field-key="priority"] [data-task-field-visibility]':'[data-bug-column-key="priority"] [data-bug-column-visibility]').first();
   assert.equal(await eye.isDisabled(),!manage);
   assert.equal(await menu.locator('[draggable="true"]').count()>0,edit);
   const before=await eye.getAttribute('aria-pressed');
   if(manage){await eye.click();assert.notEqual(await menu.locator(task?'[data-task-field-key="priority"] [data-task-field-visibility]':'[data-bug-column-key="priority"] [data-bug-column-visibility]').first().getAttribute('aria-pressed'),before);await menu.locator(task?'[data-task-field-key="priority"] [data-task-field-visibility]':'[data-bug-column-key="priority"] [data-bug-column-visibility]').click();}
   else {await eye.evaluate(el=>{el.disabled=false;el.click();});assert.equal(await eye.getAttribute('aria-pressed'),before);}
   await page.locator(task?'#taskFieldConfigButton':'#bugColumnMenuButton').click();
   const value=page.locator(task?'#taskRows [data-task-inline-field="priority"]':'#bugRows [data-bug-inline-field="priority"]').first();
   assert.equal(await value.isDisabled(),!edit);
  }
  await page.goto('http://field-policy.test/');await page.waitForLoadState('networkidle');assert.deepEqual(errors,[]);
  await verify('task');await load('bugs');await verify('bug');
  user={...user,id:2,username:'member'};manage=false;
  await load();await verify('task');await drag('task','priority','status');
  const saved=await page.evaluate(()=>localStorage.getItem('task-center-field-configuration:2'));assert.ok(saved);assert.ok(JSON.parse(saved).order.indexOf('priority')<JSON.parse(saved).order.indexOf('status'));
  await load();assert.equal(await page.evaluate(()=>localStorage.getItem('task-center-field-configuration:2')),saved);
  await load('bugs');await verify('bug');await drag('bug','priority','status');
  const bugSaved=await page.evaluate(()=>localStorage.getItem('bug-center-field-configuration:2:1'));assert.ok(bugSaved);
  user={...user,id:3,username:'other'};await load();assert.equal(await page.evaluate(()=>localStorage.getItem('task-center-field-configuration:3')),null);
  assert.equal(await page.evaluate(()=>localStorage.getItem('task-center-field-configuration:2')),saved);
  user={...user,id:4,username:'external',company_role:'guest'};edit=false;
  await load();await verify('task');await drag('task','priority','status');assert.equal(await page.evaluate(()=>localStorage.getItem('task-center-field-configuration:4')),null);
  await load('bugs');await verify('bug');await drag('bug','priority','status');assert.equal(await page.evaluate(()=>localStorage.getItem('bug-center-field-configuration:4:1')),null);
  assert.deepEqual(errors,[]);
  console.log('PASS task and bug: owner configuration/visibility; member values and personal ordering; independent accounts; external read-only; guarded visibility and drag.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

