const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});try{
 const page=await browser.newPage({viewport:{width:1600,height:1000}});
 const user={id:1,username:'alice',display_name:'创建人',company_role:'admin',status:'active'};
 const users=[user,{id:2,username:'bob',display_name:'关注成员',status:'active'},{id:3,username:'carol',display_name:'其他成员',status:'active'}];
 const task={id:10019,title:'关注测试任务',project_id:1,status:'new',priority:'P2',created_by:1,assignee_id:1,follower_ids:[1]};
 const bug={id:2,bug_code:'100001',title:'关注测试缺陷',project_id:1,status:'new',priority:'P2',severity:'major',created_by:1,assignee_id:1};
 const followers={task:[1],bug:[1]};let failSave=false;const writes=[];const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks');},user);
 await page.route('http://followers.test/**',async route=>{
  const url=new URL(route.request().url()),pathname=url.pathname;
  if(pathname.startsWith('/api/')){
   let result={token:'fixture',user,users,projects:[{id:1,name:'测试项目',owner_id:1}],tasks:[task],bugs:[bug],members:users.map(u=>({user_id:u.id})),task_lists:[],modules:[],versions:[],notifications:[],activity_logs:[],test_cases:[],field_configurations:[]};
   if(pathname==='/api/v1/tasks/10019')result={task,comments:[],attachments:[],subtasks:[]};
   if(pathname==='/api/v1/bugs/2')result={bug,comments:[],attachments:[]};
   if(pathname==='/api/v1/work-item-followers'){
    const kind=url.searchParams.get('type');
    if(route.request().method()==='PATCH'){
     writes.push({kind,ids:route.request().postDataJSON().follower_ids});
     if(failSave){failSave=false;return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'保存失败测试'})});}
     followers[kind]=[...new Set([1,...route.request().postDataJSON().follower_ids])];if(kind==='task')task.follower_ids=followers[kind];
    }
    result={follower_ids:followers[kind],automatic_ids:[1],candidate_ids:[1,2,3],can_edit:true};
   }
   return route.fulfill({contentType:'application/json',body:JSON.stringify(result)});
  }
  const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
  return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
 });
 await page.goto('http://followers.test/');
 await page.locator('[data-task-detail-trigger][data-task-id="10019"]').first().press('Enter');
 for(const kind of ['task','bug']){
  if(kind==='bug'){
   await page.locator('[data-task-detail-close]').click();
   await page.locator('.rail-item[data-view="bugs"]').click();
   await page.locator('[data-bug-detail-trigger][data-bug-id="2"]').first().press('Enter');
  }
  const drawer=page.locator(kind==='task'?'#taskDetailDrawer':'#bugDetailDrawer');
  const section=drawer.locator('[data-detail-followers]');
  const add=section.getByRole('button',{name:'添加关注者',exact:true});
  await page.waitForFunction(selector=>document.querySelector(selector) && !document.querySelector(selector).disabled,`${kind==='task'?'#taskDetailDrawer':'#bugDetailDrawer'} .detail-followers-add`);
  assert.equal(await section.locator('[data-followers-count]').innerText(),'1');
  await add.click();
  assert.equal(await section.getByRole('option',{name:'创建人',exact:true}).isDisabled(),true);
  assert.equal(await section.locator('input[type="checkbox"],[data-followers-save],[data-followers-cancel]').count(),0);
  const search=section.getByRole('searchbox',{name:'搜索关注者'});
  await search.fill('不存在');await section.getByText('未找到关注者',{exact:true}).waitFor();
  await search.fill('关注成员');
  const member=section.getByRole('option',{name:'关注成员',exact:true});
  const before=writes.length;
  await member.click();
  assert.equal(await member.getAttribute('aria-selected'),'true');assert.equal(await member.locator('.detail-followers-check').count(),1);
  assert.equal(await search.inputValue(),'关注成员');
  await search.fill('');
  await section.getByRole('option',{name:'其他成员',exact:true}).click();
  assert.equal(writes.length,before,'selection must not save before closing');
  assert.equal(await section.locator('[data-followers-count]').innerText(),'1');
  assert.equal(await member.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  await member.hover();assert.equal(await member.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  if(kind==='bug')failSave=true;
  await drawer.locator('.detail-followers-heading').click();
  assert.equal(await section.locator('.detail-followers-picker').isVisible(),false);
  if(kind==='bug'){
   await section.getByText('保存失败：保存失败测试',{exact:false}).waitFor();
   assert.equal(await section.locator('[data-followers-count]').innerText(),'1');
   await add.click();assert.equal(await member.getAttribute('aria-selected'),'true');
   assert.equal(await section.getByRole('option',{name:'其他成员',exact:true}).getAttribute('aria-selected'),'true');
   await section.getByRole('button',{name:'重试',exact:true}).click();
  }
  await page.waitForFunction(selector=>document.querySelector(selector)?.textContent==='3',`#${kind}DetailDrawer [data-followers-count]`);
  assert.deepEqual(writes.at(-1).ids.sort(),[1,2,3]);
  assert.equal(writes.length,before+(kind==='bug'?2:1));
  await add.click();
  await member.click();await member.click();
  await section.press('Escape');
  assert.equal(await section.locator('.detail-followers-picker').isVisible(),false);
  assert.equal(writes.length,before+(kind==='bug'?2:1),'unchanged selections must not save');
 }
 await page.reload();await page.locator('.rail-item[data-view="bugs"]').click();await page.locator('[data-bug-detail-trigger][data-bug-id="2"]').first().press('Enter');
 await page.waitForFunction(()=>document.querySelector('#bugDetailDrawer [data-followers-count]')?.textContent==='3');
 const section=page.locator('#bugDetailDrawer [data-detail-followers]');await section.getByRole('button',{name:'添加关注者'}).click();await section.getByRole('option',{name:'关注成员',exact:true}).click();await section.getByRole('option',{name:'其他成员',exact:true}).click();await section.locator('.detail-followers-heading').click();await page.waitForFunction(()=>document.querySelector('#bugDetailDrawer [data-followers-count]')?.textContent==='1');
 assert.deepEqual(errors,[]);console.log('PASS creator locked, checkmarks without selected background, draft multi-select, save on outside click, no-op close, failure retry, removal and reload');
}finally{await browser.close()}})().catch(error=>{console.error(error);process.exitCode=1;});
