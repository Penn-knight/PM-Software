const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try { for(const target of ['task','bug']) {
  const page=await browser.newPage({viewport:{width:1500,height:950}});
  const user={id:7,username:'tester',company_role:'admin',status:'active'};
  let fields=[{field_id:'release',title:'发布批次',field_type:'single-select',options:['旧选项']}];
  let configs=[{project_id:1,target:'bug',field_key:'version',field_type:'single-select',version:1,options:[{id:'v1',label:'旧版本',color:'red',position:0,active:true}]}];
  let writes=0,posts=0,fail=false;const errors=[];
  const tasks=[{id:101,title:'版本下拉验证',project_id:1,status:'new',priority:'P2',created_by:7,assignee_id:7,custom_fields:{release:'旧选项'}}];
  let taskWrites=0;
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({user,target})=>{
   localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView',target==='task'?'tasks':'bugs');
   localStorage.setItem('task-center-custom-field-preferences:7:1',JSON.stringify({release:{taskCenterAttached:true,bugCenterAttached:true}}));
   localStorage.setItem('task-center-field-configuration:7',JSON.stringify({order:['task-id','title','custom:release','status'],visibleKeys:['task-id','title','custom:release','status']}));
  },{user,target});
  await page.route('https://**',r=>r.abort());
  await page.route('http://workflow.test/**',async route=>{
   const url=new URL(route.request().url()),p=url.pathname,method=route.request().method();
   if(p.startsWith('/api/')){
    let data={user,token:'fixture',projects:[{id:1,name:'项目',owner_id:7}],users:[user],members:[{user_id:7}],tasks,bugs:[],task_lists:[],task_groups:[],task_custom_fields:fields,field_configurations:configs,versions:[],modules:[],notifications:[],activity_logs:[],test_cases:[],test_runs:[]};
    if(p==='/api/v1/tasks/101/fields'&&method==='PATCH'){taskWrites++;Object.assign(tasks[0],route.request().postDataJSON());data={task:tasks[0]};}
    if(p.endsWith('/task-custom-fields')&&method==='POST') {posts++;const f=route.request().postDataJSON();fields.push(f);data={task_custom_field:f};}
    if(/task-custom-fields\/[^/]+$/.test(p)&&method==='PATCH') {
     writes++;if(fail){fail=false;return route.fulfill({status:500,json:{error:'保存暂时失败'}})}
     const f=fields.find(f=>f.field_id===p.split('/').pop());Object.assign(f,route.request().postDataJSON());data={task_custom_field:f};
    }
    if(/field-configurations\/bug\/version$/.test(p)&&method==='PATCH') {writes++;Object.assign(configs[0],route.request().postDataJSON(),{version:configs[0].version+1});data={field_configuration:configs[0]};}
    return route.fulfill({json:data});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
  });
  await page.goto('http://workflow.test/');await page.waitForLoadState('networkidle');
  const toolbar=page.locator(target==='task'?'#taskFieldConfigButton':'#bugColumnMenuButton');
  const fieldMenu=page.locator(target==='task'?'#taskFieldConfigMenu':'#bugColumnMenu');
  const openNew=async()=>{
   await toolbar.click();await fieldMenu.waitFor({state:'visible'});
   await page.locator(`#${target}FieldConfigAddButton`).click();
   await page.locator('#taskCustomFieldModal').waitFor({state:'visible'});
   assert.equal(await fieldMenu.isVisible(),false);
   assert.equal(await page.locator('#taskCustomFieldNewTab').getAttribute('aria-selected'),'true');
   assert.equal(await page.locator('#taskCustomFieldTitle').inputValue(),'');
   assert.equal(await page.locator('#taskFieldLibraryMenu, #bugFieldLibraryMenu').count(),0);
  };
  await openNew();
  await page.locator('#taskCustomFieldModal').screenshot({path:`.cache/${target}-field-direct-dialog.png`});
  await page.locator('#taskCustomFieldCancelButton').click();
  assert.equal(await toolbar.evaluate(el=>el===document.activeElement),true);
  const open=async()=>{await openNew();await page.locator('#taskCustomFieldCreatedTab').click();};
  const attach=page.locator('#taskCustomFieldAttachButton');
  await open();
  assert.deepEqual(await page.locator('#taskCustomFieldTabs [role="tab"]').allTextContents(),['新建字段','已创建字段','系统字段']);
  assert.equal(await page.locator('[data-task-custom-field-id="release"]').isDisabled(),true);
  assert.equal(await attach.textContent(),'添加');assert.equal(await attach.isDisabled(),true);
  await page.getByRole('button',{name:'编辑字段：发布批次',exact:true}).click();
  await page.locator('[data-task-custom-field-option-input="0"]').fill('新选项');
  await page.locator('#taskCustomFieldCreateButton').click();
  assert.equal(writes,0,'editor Save stages changes until Update');
  assert.equal(await attach.textContent(),'更新');assert.equal(await attach.isEnabled(),true);
  fail=true;await attach.click();await page.getByText(/保存失败：/).waitFor();assert.equal(await attach.isEnabled(),true);
  await attach.click();await page.waitForFunction(()=>!document.querySelector('#taskCustomFieldModal').inert && document.querySelector('#taskCustomFieldAttachButton').disabled);
  assert.deepEqual(fields[0].options,['新选项']);
  await page.locator('#taskCustomFieldCloseButton').click();
  const checkDropdown=async(label)=>{
   await page.locator('[data-task-inline-field="custom:release"]').click();
   const menu=page.locator('.compact-dropdown__menu:visible');
   await menu.waitFor({timeout:3000});
   assert.equal(fields[0].options[0],label);
   assert.deepEqual(await menu.getByRole('option').allTextContents(),['-空-',...fields[0].options]);
   const optionColors=await menu.locator('.compact-dropdown__option-label').evaluateAll(labels=>labels.map(label=>label.style.backgroundColor));
   assert.equal(optionColors[0],'','empty option has no badge color');
   const configuredColor=await page.evaluate(()=>{
    const color=JSON.parse(localStorage.getItem('system-field-labels:7'))['1/task/custom:release'].colors[0];
    const probe=document.createElement('span');probe.style.backgroundColor=color;return probe.style.backgroundColor;
   });
   assert.equal(optionColors[1],configuredColor,'updated option keeps its configured background');
   assert(optionColors.slice(1).every(Boolean),'every configured option has its badge background');
   assert.equal(taskWrites,0,'opening the menu must not change a historical value');
   await page.locator('#taskTable thead').click();
   assert.equal(taskWrites,0,'dismissing without choosing must not save');
  };
  if(target==='task') await checkDropdown('新选项');
  await open();
  // Create a genuinely new field, then attach it exactly once.
  await page.locator('#taskCustomFieldNewTab').click();await page.locator('#taskCustomFieldTitle').fill('新批次');
  await page.locator('#taskCustomFieldCreateButton').click();await page.locator('#taskCustomFieldCreatedTab[aria-selected="true"]').waitFor();
  assert.equal(posts,1);assert.equal(await attach.textContent(),'添加');
  await attach.click();await page.waitForFunction(()=>!document.querySelector('#taskCustomFieldModal').inert && document.querySelector('#taskCustomFieldAttachButton').disabled);
  await page.locator('#taskCustomFieldCreatedTab').click();
  assert.equal(await page.locator(`[data-task-custom-field-id="${fields[1].field_id}"]`).isDisabled(),true);
  // Duplicate creation offers cancel/overwrite and keeps the durable field ID.
  await page.locator('#taskCustomFieldNewTab').click();await page.locator('#taskCustomFieldTitle').fill('发布批次');
  await page.locator('[data-task-custom-field-option-input="0"]').fill('覆盖选项');
  page.once('dialog',d=>{assert.equal(d.message(),'字段已有，是否需要覆盖？');d.dismiss()});await page.locator('#taskCustomFieldCreateButton').click();assert.equal(posts,1);
  page.once('dialog',d=>d.accept());await page.locator('#taskCustomFieldCreateButton').click();
  assert.equal(await attach.textContent(),'更新');await attach.click();await page.waitForFunction(()=>!document.querySelector('#taskCustomFieldModal').inert && document.querySelector('#taskCustomFieldAttachButton').disabled);
  assert.equal(posts,1);assert.equal(fields.length,2);assert.equal(fields[0].options[0],'覆盖选项');
  await page.locator('#taskCustomFieldCloseButton').click();await page.reload();await page.waitForLoadState('networkidle');
  if(target==='task') {
   await checkDropdown('覆盖选项');
   await page.locator('[data-task-inline-field="custom:release"]').click();
   await page.locator('.compact-dropdown__menu:visible').getByRole('option',{name:'覆盖选项',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('[data-task-inline-field="custom:release"]')?.textContent==='覆盖选项');
   assert.equal(taskWrites,1);assert.equal(tasks[0].custom_fields.release,'覆盖选项');
   const badgeColor=await page.locator('[data-task-inline-field="custom:release"] .configured-field-badge').evaluate(el=>getComputedStyle(el).backgroundColor);
   await page.locator('[data-task-inline-field="custom:release"]').click();
   assert.equal(await page.locator('.compact-dropdown__menu:visible [aria-selected="true"] .compact-dropdown__option-label').evaluate(el=>getComputedStyle(el).backgroundColor),badgeColor);
   assert.equal(await page.locator('#taskRows .compact-dropdown__trigger-label').evaluate(el=>getComputedStyle(el).backgroundColor),badgeColor,'selected trigger keeps the same badge color while editing');
   await page.locator('#taskTable thead').click();
  }
  await open();
  await page.getByRole('button',{name:'编辑字段：发布批次',exact:true}).click();assert.equal(await page.locator('[data-task-custom-field-option-input="0"]').inputValue(),'覆盖选项');
  await page.getByRole('button',{name:'关闭字段编辑',exact:true}).click();
  if(target==='bug'){
   assert.equal(await page.locator('#taskCustomFieldCreatedList [data-task-system-field-key="version"]').isDisabled(),true);
   await page.getByRole('button',{name:'编辑字段：版本',exact:true}).click();
   await page.locator('[data-task-custom-field-option-input="0"]').fill('新版本');await page.locator('#taskCustomFieldCreateButton').click();
   assert.equal(await attach.textContent(),'更新');await attach.click();await page.waitForFunction(()=>!document.querySelector('#taskCustomFieldModal').inert && document.querySelector('#taskCustomFieldAttachButton').disabled);
   assert.equal(configs[0].options[0].label,'新版本');
  }
  assert.deepEqual(errors,[]);console.log(`PASS ${target}: attached selection, staged update/retry, creation, duplicate confirmation, overwrite, reload`);await page.close();
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
