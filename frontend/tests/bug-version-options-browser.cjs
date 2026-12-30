const fs=require('fs'),path=require('path'),assert=require('assert/strict');const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),user={id:1,username:'tester',company_role:'admin',status:'active'};
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let demoOnly=false;
 page.setDefaultTimeout(8000);
 await page.addInitScript(u=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(u));localStorage.setItem('activeView','bugs');localStorage.setItem('activeProjectId','1')},user);
 await page.route('http://actions.test/**',async route=>{const p=new URL(route.request().url()).pathname;if(p.startsWith('/api/')){
 let data={user,token:'fixture',projects:[{id:1,name:'项目',owner_id:1}],users:[user],members:[{user_id:1}],task_lists:[],task_groups:[],tasks:[],bugs:[{id:2,number:100001,title:'版本回归',project_id:1,created_by:1,assignee_id:1,status:'new',priority:'P2',found_version_id:1}],versions:[{id:1,name:'082.23465'},{id:2,name:'082.23475'},{id:3,name:'1.7.2.0'}],modules:[],test_cases:[],test_runs:[],activity_logs:[],notifications:[],field_configurations:[{project_id:1,target:'bug',field_key:'version',version:2,options:[{id:'a',label:'082.23465',color:'red',active:false,position:0},{id:'b',label:'082.23475',active:false,position:1},{id:'c',label:'1.7.2.0',color:'green',active:true,position:2}]}]};
 data.matrix={version:1,grants:{}};
 data.permissions=[];
 data.effective_permissions={'bug:create':true,'bug:update':true,'field:update':true};
 Object.assign(data.projects[0],{permission_actor_id:user.id,effective_permissions:data.effective_permissions});
 if(demoOnly){
  data.field_configurations=[];
  data.versions=[{id:1,project_id:1,name:'v0.1',description:'本地阶段 1',status:'active'}];
  data.bugs[0].found_version_id=0;
 }
 data.bug_lists=[{id:10,project_id:1,name:'QA'},{id:11,project_id:1,parent_id:10,name:'1.8.0.0'}];
 data.bug_groups=[{id:101,project_id:1,bug_list_id:11,name:'待开始'}];
 Object.assign(data.bugs[0],{bug_list_id:11,bug_group_id:101});
 return route.fulfill({json:data})}return route.fulfill({body:fs.readFileSync(path.join(process.cwd(),'frontend',p==='/'?'index.html':p)),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(p)]||'text/html'})});
 await page.goto('http://actions.test/');await page.waitForLoadState('networkidle');

 for(let attempt=0;attempt<3;attempt++){
  demoOnly=attempt===2;
  if(attempt){await page.reload();await page.waitForLoadState('networkidle')}
  const toggle=page.locator('[data-bug-list-toggle="10"]');
  if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  await page.locator('[data-bug-list-id="11"]').click();
  await page.locator('#bugCreateButton').click();
  if(demoOnly){
   await page.locator('#bugCreateVersion:enabled').waitFor({state:'attached'});
   assert.deepEqual(await page.locator('#bugCreateVersion option').allTextContents(),['-空-']);
   await page.locator('[data-modal-close="bugCreateModal"]').click();
   const cell=page.locator('[data-bug-inline-field="version"][data-bug-id="2"]');
   assert.equal((await cell.innerText()).trim(),'-空-');
   await cell.click();
   const menu=page.locator('.compact-dropdown__menu:visible');await menu.waitFor();
   assert.deepEqual(await menu.getByRole('option').allTextContents(),['-空-']);
   continue;
  }
  await page.waitForFunction(()=>!document.querySelector('#bugCreateVersion').disabled && document.querySelector('#bugCreateVersion').options.length===2);
  assert.deepEqual(await page.locator('#bugCreateVersion option').allTextContents(),['-空-','1.7.2.0']);
  await page.locator('[data-modal-close="bugCreateModal"]').click();
  await page.locator('[data-bug-inline-field="version"][data-bug-id="2"]').click();
  const select=page.locator('select[aria-label="编辑发现版本"]');await select.waitFor({state:'attached'});
  const menu=page.locator('.compact-dropdown__menu:not([hidden])');await menu.waitFor();
  assert.deepEqual(await menu.getByRole('option').allTextContents(),['-空-','1.7.2.0']);
  assert.equal(await select.inputValue(),'1');
  // The theme mixes the configured color into its own background.
  assert.equal(await menu.locator('[data-value="3"] .compact-dropdown__option-label').evaluate(el=>el.style.backgroundColor),'rgb(40, 155, 112)');
  assert.equal(await page.locator('.bug-table-inline-editor + .compact-dropdown__trigger .compact-dropdown__trigger-label').evaluate(el=>el.style.backgroundColor),'rgb(228, 91, 101)');
  assert.equal(await select.locator('option[value="1"]').evaluate(el=>el.hidden&&el.disabled),true);
  await page.keyboard.press('Escape');
 }
 assert.deepEqual(errors,[]);console.log('PASS: version dropdown excludes deleted options before/after reload; historical selection retained');
 }finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
