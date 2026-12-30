const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  for(const scenario of [
   {name:'other member',id:5,role:'developer',company:'member',allowed:false,field:true},
   {name:'creator without date access',id:3,role:'developer',company:'member',allowed:false,field:true,deadline:false},
   {name:'creator',id:3,role:'developer',company:'member',allowed:true,field:false},
   {name:'assignee',id:4,role:'developer',company:'member',allowed:true,field:false},
   {name:'project owner',id:2,role:'owner',company:'member',allowed:true,field:false},
   {name:'enterprise admin',id:1,role:'',company:'admin',allowed:true,field:false},
  ]){
   const page=await browser.newPage({viewport:{width:1700,height:1000}}),errors=[];
   page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));
   const user={id:scenario.id,username:'fixture',display_name:scenario.name,status:'active',company_role:scenario.company};
   const grants={'field:update':scenario.field,'policy:deadline':scenario.deadline??true};
   const task={id:101,project_id:1,title:'任务日期权限',status:'new',priority:'P2',created_by:3,assignee_id:4,start_date:'2099-09-01',due_date:'2099-09-10'};
   const bug={...task,id:201,title:'缺陷日期权限',severity:'major'};
   let reads=0,writes=0,reject=false;
   await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks');},user);
   await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),p=url.pathname,req=route.request();
    if(url.origin!=='http://date-permissions.test')return route.abort();
    if(p.startsWith('/api/')){
     const date=p.match(/\/date-settings\/(task|bug)\/(\d+)\/(start_date|due_date)$/);
     if(date){
      const [_,kind,id,field]=date;
      if(req.method()==='PUT'){
       writes++;
       if(reject)return route.fulfill({status:403,json:{error:'没有权限查看或修改此日期设置'}});
       assert(scenario.allowed,'unauthorized write');
       return route.fulfill({json:{date_setting:{...req.postDataJSON(),version:1}}});
      }
      reads++;
      return route.fulfill({json:{date_setting:{entity_type:kind,entity_id:Number(id),field_key:field,start_at:field==='start_date'?'2099-09-01T00:00:00+08:00':null,end_at:field==='due_date'?'2099-09-10T00:00:00+08:00':null,version:0}}});
     }
     if(p==='/api/v1/tasks/101')return route.fulfill({json:{task,subtasks:[],attachments:[],comments:[],work_logs:[]}});
     if(p==='/api/v1/bugs/201')return route.fulfill({json:{bug,attachments:[],comments:[]}});
     return route.fulfill({json:{user,token:'fixture',projects:[{id:1,name:'权限项目',owner_id:2,permission_actor_id:user.id,effective_permissions:grants}],effective_permissions:grants,users:[user],members:[{user_id:user.id,project_id:1,role:scenario.role}],tasks:[task],bugs:[bug],task_lists:[],bug_lists:[],task_groups:[],bug_groups:[],permissions:[],matrix:{version:1,grants:{}},versions:[],modules:[],field_configurations:[],task_custom_fields:[],notifications:[],activity_logs:[],test_cases:[],test_runs:[],jobs:[]}});
    }
    const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
    return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
   });
   await page.goto('http://date-permissions.test/');await page.waitForLoadState('networkidle');
   for(const kind of ['task','bug']){
    await page.locator(`.rail-item[data-view="${kind==='task'?'tasks':'bugs'}"]`).click();
    await page.locator(`[data-${kind}-center-filter="all"]`).click();
    const table=page.locator(kind==='task'?'#taskRows':'#bugRows');
    const trigger=table.locator('[data-global-date-trigger][data-date-field-key="due_date"]').first();
    await trigger.waitFor();assert.equal(await trigger.isDisabled(),!scenario.allowed,`${scenario.name} ${kind} table`);
    const before=reads, beforeWrites=writes;
    if(!scenario.allowed){
     await trigger.evaluate(el=>{el.disabled=false;el.click()});
     assert.equal(await page.locator('.global-date-panel').count(),0);assert.equal(reads,before);
    }else{
     await trigger.click();await page.locator('.global-date-panel').waitFor();
     await page.getByRole('button',{name:'取消日期修改'}).click();assert.equal(await page.locator('.global-date-panel').count(),0);
     await trigger.click();await page.locator('.global-date-panel').waitFor();
     await page.locator('body').click({position:{x:500,y:900}});assert.equal(await page.locator('.global-date-panel').count(),0);
     assert.equal(writes,beforeWrites,'no changes must not save');
    }
    await table.locator(`[data-${kind}-detail-trigger]`).first().press('Enter');
    const drawer=page.locator(kind==='task'?'#taskDetailDrawer':'#bugDetailDrawer');await drawer.waitFor();
    const detailDate=drawer.locator(`[data-global-date-trigger][data-date-field-key="due_date"][data-date-entity-id="${kind==='task'?101:201}"]`).first();
    if(scenario.allowed){
     assert.equal(await detailDate.isDisabled(),false,`${scenario.name} ${kind} detail`);
     await detailDate.click();await page.locator('.global-date-panel').waitFor();await page.keyboard.press('Escape');
     await detailDate.click();await page.locator('.global-date-panel').waitFor();
     if(scenario.company==='admin'){
      const panel=page.locator('.global-date-panel');
      await panel.locator('[data-global-date-field="startDate"]').click();
      await panel.locator('[data-date="2099-09-02"]').click();
      await panel.locator('[data-date="2099-09-12"]').click();
      await panel.locator('.global-date-panel-specific-time-input').check();
      await panel.locator('[data-global-date-field="endTime"]').fill('17:45');
      await panel.locator('.global-date-panel-reminder-action').click();
      await panel.getByRole('option',{name:'截止前 1 天 09:00'}).click();
      assert.equal(writes,beforeWrites);
      assert.ok(await panel.isVisible());
      await page.locator('#'+kind+'DetailBackdrop').click({position:{x:20,y:100}});
     }else{
      await page.locator('[data-global-date-field="endDate"]').fill('2099/09/12');
      await drawer.click({position:{x:100,y:30}});
     }
     await page.locator('.global-date-panel').waitFor({state:'detached'});
     assert.ok(await drawer.isVisible(),'first outside click must only close the date panel');
     assert(writes>beforeWrites,`${scenario.name} ${kind} must save`);
    } else if(await detailDate.count()) assert.equal(await detailDate.isDisabled(),true,`${kind} ${await detailDate.evaluate(el=>el.outerHTML)}`);
    await drawer.locator(`[data-${kind}-detail-close]`).click();
   }
   // Simulate permission revocation after an authorized user already opened the panel.
   if(scenario.allowed){
    const trigger=page.locator('#bugRows [data-global-date-trigger][data-date-field-key="due_date"]').first();
    const beforeDenied=writes;
    await trigger.click();await page.locator('.global-date-panel').waitFor();reject=true;
    await page.locator('[data-global-date-field="endDate"]').fill('2099/09/12');
    await page.locator('body').click({position:{x:500,y:900}});
    await page.locator('.global-date-panel').waitFor({state:'detached'});
    await page.locator('[data-app-toast]').filter({hasText:'没有权限'}).waitFor();
    assert.equal(writes,beforeDenied+1);
   }
   assert.deepEqual(errors,[]);await page.close();console.log('PASS '+scenario.name);
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
