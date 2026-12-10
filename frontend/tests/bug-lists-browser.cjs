const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];
  const user={id:1,username:'admin',display_name:'测试成员',company_role:'admin',status:'active'},grants={'bug:create':true,'bug:assign':true,'bug:update':true,'field:update':true,'bug:group_create':true,'field:manage':true};
  const lists=[],groups=[],bugs=[],names=['待开始','进行中','已解决','延期中','已关闭'],statuses=['new','in_progress','fixed','deferred','closed'];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','bugs')},user);
  await page.route(/^https:\/\//,r=>r.abort());
  await page.route('http://bug-lists.test/**',async route=>{
   const req=route.request(),p=new URL(req.url()).pathname;
   if(p.startsWith('/api/')){
    let data={user,token:'fixture',users:[user],projects:[{id:1,name:'测试项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],members:[{user_id:1}],effective_permissions:grants,matrix:{version:1,grants:{}},permissions:[],bug_lists:lists,bug_groups:groups,bugs,tasks:[],task_lists:[],task_groups:[],versions:[{id:1,project_id:1,name:'1.0'}],modules:[],notifications:[],activity_logs:[],comments:[],attachments:[],test_cases:[],task_custom_fields:[],field_configurations:[]};
    if(p.endsWith('/bug-lists')&&req.method()==='POST'){
     const item={id:10+lists.length,project_id:1,created_by:1,...req.postDataJSON()};lists.push(item);if(item.parent_id)names.forEach((name,i)=>groups.push({id:101+groups.length,project_id:1,bug_list_id:item.id,name,sort_order:i+1,created_by:1}));data={bug_list:item};
    }else if(p.endsWith('/bug-groups')&&req.method()==='POST'){
     const group={id:206,project_id:1,...req.postDataJSON()};groups.push(group);data={bug_group:group};
    }else if(p.endsWith('/bug-groups/order')&&req.method()==='PUT'){
     const ids=req.postDataJSON().ids;groups.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));data={bug_groups:groups};
    }else if(/\/bug-groups\/\d+$/.test(p)&&req.method()==='DELETE'){
     groups.splice(groups.findIndex(g=>g.id===Number(p.split('/').at(-1))),1);data={deleted:true};
    }else if(p.endsWith('/bugs')&&req.method()==='POST'){
     const body=req.postDataJSON(),g=groups.find(g=>g.id===body.bug_group_id);assert(g,'create must send selected group');const bug={id:301+bugs.length,project_id:1,created_by:1,attachments:[],...body,status:statuses[names.indexOf(g.name)]};bugs.push(bug);data={bug};
    }else if(/\/bugs\/\d+\/status$/.test(p)&&req.method()==='PATCH'){
     const b=bugs.find(b=>b.id===Number(p.split('/').at(-2))),id=Number(req.postDataJSON().status.split(':')[1]);b.bug_group_id=id;b.status=statuses[names.indexOf(groups.find(g=>g.id===id).name)];data={bug:{...b}};
    }else if(/\/bugs\/\d+$/.test(p))data={bug:bugs.find(b=>b.id===Number(p.split('/').at(-1))),comments:[],attachments:[]};
    else if(/\/bug-groups\/\d+$/.test(p)&&req.method()==='PATCH'){const g=groups.find(g=>g.id===Number(p.split('/').at(-1)));Object.assign(g,req.postDataJSON());data={bug_group:g};}
    return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('http://bug-lists.test/');await page.waitForLoadState('networkidle');
  if(errors.length)throw Error(errors.join('\n'));
  assert.equal(await page.locator('.defect-create-actions').isVisible(),false,'aggregate pages must not offer creation');
  await page.locator('#bugCreateButton').evaluate(button=>button.click());
  assert.equal(await page.locator('#bugCreateModal').isVisible(),false,'hidden entry cannot bypass child-list requirement');
  await page.locator('#bugListAddButton').click();const input=page.locator('#bugListCreateInput');await input.fill('QA');await input.press('Enter');
  assert.equal(await page.locator('.defect-create-actions').isVisible(),false,'a parent list alone cannot create defects');
  const parent=page.locator('[data-bug-list-row-id="10"]');await parent.waitFor();await parent.hover();await parent.locator('[data-bug-list-add]').click();await input.fill('缺陷计划');await input.press('Enter');
  await page.locator('[data-bug-list-id="11"]').click();await page.locator('[data-bug-group-heading="105"]').waitFor();
  assert.equal(await page.locator('[data-bug-group-heading]').count(),5);
  assert.equal(await page.locator('.task-group-task-create-row').count(),0,'group footers must not repeat the toolbar create action');
  assert.equal(await page.locator('.defect-create-actions').isVisible(),true);
  await page.locator('#bugCreateButton').click();
  const toolbarForm=page.locator('#bugForm');
  assert.equal(await toolbarForm.locator('[name="bug_list_id"]').inputValue(),'11');
  assert.equal(await toolbarForm.locator('[name="bug_group_id"]').inputValue(),'101');
  assert.equal(await toolbarForm.locator('[data-bug-list-fields]').isVisible(),false);
  assert.equal(await toolbarForm.locator('.bug-create-side-panel').getByText('缺陷清单',{exact:true}).count(),0);
  assert.equal(await toolbarForm.locator('.bug-create-side-panel').getByText('状态分组',{exact:true}).count(),0);
  await toolbarForm.locator('[name="title"]').fill('无归属提交应被阻止');
  await toolbarForm.locator('[name="bug_list_id"]').evaluate(input=>{input.value='0';});
  await page.locator('[data-bug-submit-intent="close"]').click();
  await page.getByText('请在当前子清单下创建缺陷',{exact:true}).waitFor();
  assert.equal(bugs.length,0);
  await page.locator('[data-modal-close="bugCreateModal"]').click();
  for(const filter of ['responsible','following','all','created','assigned','completed','activity']){
    await page.locator(`[data-bug-center-filter="${filter}"]`).click();
    assert.equal(await page.locator('.defect-create-actions').isVisible(),false,filter);
  }
  await page.locator('[data-bug-center-filter="all"]').click();
  await page.locator('[data-bug-list-id="11"]').click();
  await page.locator('[data-bug-group-add-task="102"]').first().click();
  const form=page.locator('#bugForm');await form.locator('[name="title"]').fill('分组创建的缺陷');
  assert.equal(await form.locator('[name="bug_list_id"]').inputValue(),'11');assert.equal(await form.locator('[name="bug_group_id"]').inputValue(),'102');
  await page.locator('[data-bug-submit-intent="close"]').click();
  const row=page.locator('#bugRows tr[data-bug-id="301"]'),status=row.locator('[data-bug-inline-field="status"]');
  await status.getByText('进行中',{exact:true}).waitFor({timeout:8000}).catch(async e=>{console.log({errors,bugs,body:(await page.locator('body').innerText()).slice(-5000)});throw e;});
  assert.equal(await row.locator('[data-bug-inline-field="version"]').innerText(),'-空-');
  async function assertStatusColors(select) {
   const colors=await select.locator('option').evaluateAll(options=>options.map(option=>option.style.backgroundColor));
   assert.equal(colors.length,5);assert(colors.every(Boolean),'every status option needs a background');
   const trigger=select.locator('..').locator('.compact-dropdown__trigger-label');
   assert.notEqual(await trigger.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
   const labels=page.locator('.compact-dropdown__menu:not([hidden]) .compact-dropdown__option-label');
   assert.equal(await labels.count(),5);
   assert((await labels.evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).backgroundColor))).every(color=>color!=='rgba(0, 0, 0, 0)'));
  }
  for(const [i,name] of names.entries()){
   await status.click();const select=row.locator('[data-bug-inline-input][data-bug-field-key="status"]');
   assert.deepEqual(await select.locator('option').allTextContents(),names);
   await assertStatusColors(select);
   await select.selectOption(`group:${101+i}`,{force:true});await status.getByText(name,{exact:true}).waitFor();
   assert.equal(await row.evaluate(el=>{for(let n=el.previousElementSibling;n;n=n.previousElementSibling)if(n.hasAttribute('data-bug-group-heading'))return Number(n.dataset.bugGroupHeading)}),101+i);
  }
  await row.locator('[data-bug-detail-trigger]').press('Enter');
  await page.locator('#bugDetailDrawer [data-bug-detail-readonly="status"]').getByText('已关闭',{exact:true}).waitFor();
  await page.locator('#bugDetailDrawer [data-bug-detail-edit="status"]').getByText('已关闭',{exact:true}).waitFor();
  await page.locator('#bugDetailDrawer [data-bug-detail-edit="status"]').click();
  await assertStatusColors(page.locator('[data-bug-detail-editor-field="status"]'));
  await page.locator('[data-bug-detail-editor-field="status"]').selectOption('group:102',{force:true});
  await page.locator('#bugDetailDrawer [data-bug-detail-readonly="status"]').getByText('进行中',{exact:true}).waitFor();
  await page.locator('[data-bug-detail-close]').click();
  await status.getByText('进行中',{exact:true}).waitFor();
  await page.screenshot({path:'.cache/bug-list-workflow.png'});
  await page.reload();await page.waitForLoadState('networkidle');await page.locator('[data-bug-list-id="11"]').click();await status.getByText('进行中',{exact:true}).waitFor();assert.equal(groups.length,5);
  await page.locator('[data-bug-group-create]').click();await page.locator('#taskGroupName').fill('联调');await page.locator('.task-group-create-dialog [type=submit]').click();
  const extra=page.locator('[data-bug-group-heading="206"]');await extra.waitFor();await extra.hover();await extra.locator('[data-bug-group-more]').click();await page.locator('.task-group-more-menu [data-rename]').click();await page.locator('#taskGroupName').fill('待发布');await page.locator('.task-group-create-dialog [type=submit]').click();await extra.getByText('待发布',{exact:false}).waitFor();
  await status.click();assert.equal(await row.locator('[data-bug-inline-input] option').last().textContent(),'待发布');await page.keyboard.press('Escape');
  await extra.locator('[data-bug-group-drag]').press('Alt+ArrowUp');
  await page.waitForFunction(()=>document.querySelectorAll('[data-bug-group-heading]')[4]?.dataset.bugGroupHeading==='206');
  await extra.hover();await extra.locator('[data-bug-group-more]').click();await page.locator('.task-group-more-menu [data-delete]').click({timeout:5000}).catch(async e=>{console.log('DELETE_MENU',await extra.innerHTML(),await page.locator('.task-group-more-menu').count(),errors);throw e;});await extra.waitFor({state:'detached'});
  await row.locator('[data-bug-inline-field="status"]').click();await row.locator('[data-bug-inline-input]').selectOption('group:101',{force:true});await status.getByText('待开始',{exact:true}).waitFor();
  const previous=page.locator('[data-bug-group-heading="102"]');await previous.hover();await previous.locator('[data-bug-group-more]').click();assert.equal(await page.locator('.task-group-more-menu [data-delete]').isEnabled(),true);await page.keyboard.press('Escape');
  for(const key of Object.keys(grants))grants[key]=false;
  await page.reload();await page.waitForLoadState('networkidle');await page.locator('[data-bug-list-id="11"]').click();
  assert.equal(await page.locator('.defect-create-actions').isVisible(),false,'read-only child list cannot create defects');
  assert.equal(await page.locator('#bugListAddButton').isVisible(),false);assert.equal(await page.locator('[data-bug-group-add-task]').count(),0);assert.equal(await page.locator('[data-bug-group-create]').count(),0);assert.equal(await page.locator('[data-bug-list-more]').count(),0);
  await status.getByText('待开始',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);console.log('PASS defect parent/child, defaults, group-bound creation, every transition, consistent detail/list, reload, rename/reorder/delete groups, read-only member visibility.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
