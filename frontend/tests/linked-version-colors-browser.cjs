const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1500,height:950}});
  page.setDefaultTimeout(10000);
  const user={id:7,username:'tester',company_role:'admin',status:'active'};
  const grants={'bug:create':true,'bug:update':true,'field:update':true,'field:manage':true};
  const bug={id:2,number:100001,title:'版本颜色验证',project_id:1,created_by:7,assignee_id:7,status:'new',priority:'P2',found_version_id:1,bug_list_id:11,bug_group_id:101};
  const versionWrites=[];
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{
   localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
   localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','bugs');
  },user);
  await page.route('https://**',r=>r.abort());
  await page.route('http://version-colors.test/**',route=>{
   const p=new URL(route.request().url()).pathname;
   if(p==='/api/v1/bugs/2' && route.request().method()==='PATCH') {
    const body=route.request().postDataJSON();versionWrites.push(body.found_version_id);Object.assign(bug,body);
   }
   if(p.startsWith('/api/'))return route.fulfill({json:{user,token:'fixture',projects:[{id:1,name:'项目',owner_id:7,permission_actor_id:7,effective_permissions:grants}],effective_permissions:grants,users:[user],members:[{user_id:7}],tasks:[],task_lists:[],task_groups:[],modules:[],activity_logs:[],notifications:[],permissions:[],test_cases:[],versions:[{id:1,name:'1.7.2.0'},{id:2,name:'1.7.3.0'},{id:3,name:'082.23465'},{id:4,name:'082.23475'}],
    bugs:[bug],bug,comments:[],attachments:[],matrix:{version:1,grants:{}},
    bug_lists:[{id:10,project_id:1,name:'QA'},{id:11,project_id:1,parent_id:10,name:'缺陷计划'}],
    bug_groups:[{id:101,project_id:1,bug_list_id:11,name:'待开始'}],
    task_custom_fields:[{field_id:'release',title:'版本',field_type:'single-select',options:['1.7.2.0','1.7.3.0']}],
    field_configurations:[{project_id:1,target:'bug',field_key:'version',version:1,options:[{id:'old',label:'1.7.2.0',color:'gray',active:true,position:0}]}]}});
   const file=path.join(__dirname,'..',p==='/'?'index.html':p);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
  });
  await page.goto('http://version-colors.test/');await page.waitForLoadState('networkidle');
  for(const saved of [false,true]) {
   if(saved) {
    await page.evaluate(()=>localStorage.setItem('system-field-labels:7',JSON.stringify({'1/bug/custom:release':{label:'版本',colors:['#e45b65','#289b70']}})));
    await page.reload();await page.waitForLoadState('networkidle');
   }
   const toggle=page.locator('[data-bug-list-toggle="10"]');
   if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
   await page.locator('[data-bug-list-id="11"]').click();
   for(let open=0;open<2;open++) {
    await page.locator('#bugCreateButton').click();
    const picker=page.locator('#bugCreateVersion');
    await page.waitForFunction(()=>!document.querySelector('#bugCreateVersion').disabled && document.querySelector('#bugCreateVersion').options.length===3);
    assert.deepEqual(await picker.locator('option').allTextContents(),['-空-','1.7.2.0','1.7.3.0']);
    await picker.locator('..').locator('.compact-dropdown__trigger').click();
    const createMenu=page.locator('.compact-dropdown__menu:visible');
    assert.deepEqual(await createMenu.locator('.compact-dropdown__option-label').evaluateAll(es=>es.map(e=>e.style.backgroundColor)),['','rgb(228, 91, 101)','rgb(40, 155, 112)']);
    await picker.locator('..').locator('.compact-dropdown__trigger').click();
    await page.locator('[data-modal-close="bugCreateModal"]').click();
   }
   await page.locator('#bug-detail-trigger-2').click();
   await page.locator('#bugDetailDrawer.is-open').waitFor();
   for(const id of [2,1]) {
    await page.locator('[data-bug-detail-edit="found_version_id"]').click();
    const detailMenu=page.locator('.compact-dropdown__menu:visible');await detailMenu.waitFor();
    assert.deepEqual(await detailMenu.getByRole('option').allTextContents(),['-空-','1.7.2.0','1.7.3.0']);
    assert.deepEqual(await detailMenu.locator('.compact-dropdown__option-label').evaluateAll(es=>es.map(e=>e.style.backgroundColor)),['','rgb(228, 91, 101)','rgb(40, 155, 112)']);
    await detailMenu.locator('[data-value="'+id+'"]').click();
    await page.waitForFunction(id=>document.querySelector('[data-bug-detail-edit="found_version_id"]')?.textContent===(id===1?'1.7.2.0':'1.7.3.0'),id);
    assert.equal(bug.found_version_id,id);
   }
   await page.locator('[data-bug-detail-close]').click();
   const cell=page.locator('[data-bug-inline-field="version"][data-bug-id="2"]');
   assert.equal(await cell.locator('.configured-field-badge').evaluate(e=>getComputedStyle(e).getPropertyValue('--field-color').trim()),'#e45b65');
   await cell.click();
   const menu=page.locator('.compact-dropdown__menu:visible');await menu.waitFor();
   assert.deepEqual(await menu.locator('.compact-dropdown__option-label').evaluateAll(es=>es.map(e=>e.style.backgroundColor)),['','rgb(228, 91, 101)','rgb(40, 155, 112)']);
   await page.keyboard.press('Escape');
   await page.locator('#bugColumnMenuButton').click();
   await page.locator('#fieldLayoutPicker [data-manage]').click();
   await page.locator('#fieldLayoutPicker [data-field-key="version"] [data-field-action="edit"]').click();
   const swatches=page.locator('.field-create-popover [data-task-custom-field-option-color]');
   await swatches.first().waitFor();
   assert.deepEqual(await swatches.evaluateAll(es=>es.map(e=>getComputedStyle(e).backgroundColor)),['rgb(228, 91, 101)','rgb(40, 155, 112)']);
   await page.screenshot({path:'.cache/linked-version-colors.png'});
   await page.reload();await page.waitForLoadState('networkidle');
  }
  assert.deepEqual(versionWrites,[2,1,2,1]);
  assert.deepEqual(errors,[]);
  console.log('PASS: linked version editor, list, options and reload share red/green colors with or without stored appearance');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
