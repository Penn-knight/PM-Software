// Routed requests only; no server or port is started.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];
  const user={id:1,username:'admin',display_name:'测试成员',company_role:'admin',status:'active'},grants={'bug:list_manage':true,'bug:create':true,'bug:assign':true,'bug:update':true,'field:update':true,'bug:group_create':true,'field:manage':true};
  let submitGate=null;const mutationRequests=[],unexpectedReads=[];let measure=false;
  const lists=[],groups=[],bugs=[],names=['待开始','进行中','已解决','延期中','已关闭'],statuses=['new','in_progress','fixed','deferred','closed'];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','bugs')},user);
  await page.route(/^https:\/\//,r=>r.abort());
  await page.route('http://bug-lists.test/**',async route=>{
   const req=route.request(),p=new URL(req.url()).pathname;
   if(p.startsWith('/api/')){
    if(measure && req.method()==='GET' && !p.endsWith('/bug-activity-logs')) {
      unexpectedReads.push(p);return route.fulfill({status:503,json:{error:'unrelated reads must not block creation'}});
    }
    if(req.method()==='POST' && p.endsWith('/attachments')) {
      const bug=bugs.find(b=>b.id===Number(p.split('/').at(-2)));
      const attachment={id:90,target_type:'bug',target_id:bug.id,file_name:'proof.txt',content_type:'text/plain'};
      return route.fulfill({json:{attachment}});
    }

    let data={user,token:'fixture',users:[user],projects:[{id:1,name:'测试项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],members:[{user_id:1}],effective_permissions:grants,matrix:{version:1,grants:{}},permissions:[],bug_lists:lists,bug_groups:groups,bugs,tasks:[],task_lists:[],task_groups:[],versions:[{id:1,project_id:1,name:'1.0'}],modules:[],notifications:[],activity_logs:[],comments:[],attachments:[],test_cases:[],task_custom_fields:[],field_configurations:[]};
    if(p.endsWith('/bug-lists')&&req.method()==='POST'){
     const item={id:10+lists.length,project_id:1,created_by:1,...req.postDataJSON()};lists.push(item);if(item.parent_id)names.forEach((name,i)=>groups.push({id:101+groups.length,project_id:1,bug_list_id:item.id,name,sort_order:i+1,created_by:1}));data={bug_list:item,bug_groups:groups.filter(g=>g.bug_list_id===item.id)};
    }else if(p.endsWith('/bug-groups')&&req.method()==='POST'){
     const group={id:206,project_id:1,...req.postDataJSON()};groups.push(group);data={bug_group:group};
    }else if(p.endsWith('/bug-groups/order')&&req.method()==='PUT'){
     const ids=req.postDataJSON().ids;groups.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));data={bug_groups:groups};
    }else if(/\/bug-groups\/\d+$/.test(p)&&req.method()==='DELETE'){
     groups.splice(groups.findIndex(g=>g.id===Number(p.split('/').at(-1))),1);data={deleted:true};
    }else if(p.endsWith('/bugs')&&req.method()==='POST'){
     mutationRequests.push(req.postDataJSON());if(submitGate)await submitGate;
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
  measure=true;
  let release;submitGate=new Promise(resolve=>release=resolve);
  await page.locator('#bugCreateButton').click();
  const form=page.locator('#bugForm'),modal=page.locator('#bugCreateModal');
  assert.equal(await form.locator('[name="type"]').inputValue(),'功能');
  assert.equal(await form.locator('[name="assignee_id"]').inputValue(),'1');
  assert.deepEqual(await form.locator('[name="platforms"]:checked').evaluateAll(inputs=>inputs.map(input=>input.value)),['iOS','Android','PC']);
  assert.equal(await form.locator('[name="found_version_id"]').inputValue(),'0');
  await form.locator('[name="found_version_id"]').selectOption('1');
  await form.locator('[name="title"]').fill('创建并继续性能验证');
  await page.locator('[data-bug-submit-intent="continue"]').click();
  await page.waitForFunction(()=>document.querySelector('#bugForm').getAttribute('aria-busy')==='true');
  assert.equal(await modal.isVisible(),true,'must wait for confirmed save');
  const started=Date.now();release();submitGate=null;
  await page.waitForFunction(()=>document.querySelector('#bugForm').getAttribute('aria-busy')==='false' && document.querySelector('#bugForm [name="title"]').value==='',{timeout:2500});
  const elapsed=Date.now()-started;
  assert.equal(await page.locator('#bugRows tr[data-bug-id="301"]').count(),1);
  assert.equal(await modal.isVisible(),true,'continue keeps a fresh usable form');
  assert.equal(await form.locator('[name="found_version_id"]').inputValue(),'0');
  await form.locator('[name="found_version_id"]').selectOption('0');
  await form.locator('[data-bug-platform-summary]').click();
  await form.locator('[name="platforms"][value="PC"]').uncheck();
  await form.locator('[name="title"]').fill('带附件创建性能验证');
  await form.locator('[data-bug-create-attachment-input]').setInputFiles({name:'proof.txt',mimeType:'text/plain',buffer:Buffer.from('attachment')});
  await page.locator('[data-bug-submit-intent="close"]').click();
  await modal.waitFor({state:'hidden',timeout:2500});
  const row=page.locator('#bugRows tr[data-bug-id="302"]');
  await row.waitFor();assert.match(await row.innerText(),/proof.txt/);
  assert.equal(mutationRequests.length,2,'one create per submission');
  assert.equal(mutationRequests[0].found_version_id,1);
  assert.equal(mutationRequests[1].found_version_id,0);
  assert.deepEqual(mutationRequests[1].platforms,['iOS','Android']);
  assert(mutationRequests.every(body=>body.bug_group_id===101));
  assert.deepEqual(unexpectedReads,[],'no full project refresh or duplicate list read after create');
  assert.deepEqual(errors,[]);
  console.log(`PASS confirmed save to ready form ${elapsed}ms; create/continue, attachments, default group, no unrelated refresh.`);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
