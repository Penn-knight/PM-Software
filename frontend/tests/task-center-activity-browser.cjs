const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1600,height:1000}}), errors=[], reads=[];
  const user={id:1,username:'admin',display_name:'操作成员',company_role:'admin',status:'active'};
  let holdFirst=false, release;
  const gate=new Promise(resolve=>release=resolve);
  const logs=project=>[
   ['task','created','任务创建',''],['task_list','created','父清单','父清单'],
   ['task_group','updated','发布确认','发布确认'],['task_field','created','版本字段','版本字段'],
   ['task','comment_updated','评论编辑','新评论'],['task','deleted','已删除任务',''],
   ['task_view','list_fields_changed','字段设置','字段设置'],
  ].map(([target_type,action,title,new_value],i)=>({id:project*100+i,project_id:project,target_type,target_id:i+1,action,new_value,old_value:action==='updated'?'联调':action==='deleted'?'已删除任务':'',actor:user,created_at:`2026-10-29T10:0${i}:00Z`,target_title:target_type==='task'?undefined:`项目${project}-${title}`,target_deleted:action==='deleted',task:target_type==='task'?{id:i+1,title:`项目${project}-${title}`,task_list_name:'计划'}:undefined}));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));if(!localStorage.getItem('activeProjectId'))localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks');},user);
  await page.route('http://task-history.test/**',async route=>{
   const url=new URL(route.request().url()), pathname=url.pathname;
   if(pathname.startsWith('/api/')) {
    const project=Number(pathname.match(/\/projects\/(\d+)/)?.[1] || url.searchParams.get('project_id') || 1);
    if(pathname.endsWith('/task-activity-logs')) {
     reads.push(project);
     if(project===1&&holdFirst) await gate;
     return route.fulfill({contentType:'application/json',body:JSON.stringify({activity_logs:[...logs(project),...logs(project===1?2:1)]})});
    }
    return route.fulfill({contentType:'application/json',body:JSON.stringify({user,token:'fixture',users:[user],projects:[{id:1,name:'项目一',owner_id:1},{id:2,name:'项目二',owner_id:1}],members:[{user_id:1}],permissions:[],task_lists:[],task_groups:[],tasks:[{id:1,project_id:project,title:'示例任务',status:'new',priority:'P2',created_by:1,assignee_id:1}],bugs:[],versions:[],modules:[],notifications:[],activity_logs:[],comments:[],attachments:[],test_cases:[]})});
   }
   const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
   return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
  });
  await page.route(/^https:\/\//,route=>route.abort());
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://task-history.test/');
  await page.locator('.rail-item[data-view="tasks"]').click();
  await page.locator('#taskRows tr[data-task-id="1"]').waitFor({timeout:10000}).catch(async error=>{console.log({errors,reads,body:(await page.locator('body').innerText()).slice(-5000)});throw error});
  await page.locator('[data-task-center-filter="activity"]').click();
  const timeline=page.locator('#taskActivityTimeline');
  await timeline.getByText('项目1-父清单',{exact:true}).waitFor({timeout:10000}).catch(async error=>{console.log({errors,reads,body:(await page.locator('body').innerText()).slice(-5000)});throw error});
  assert.equal(await timeline.locator('.task-activity-item').count(),7);
  assert(!((await timeline.innerText()).includes('项目2-')));
  assert.equal(await timeline.locator('[data-task-detail-trigger]').count(),2,'management/deleted objects must not open unrelated tasks with the same ID');
  assert((await timeline.innerText()).includes('将分组“联调”重命名为“发布确认”'));
  assert((await timeline.innerText()).includes('编辑了评论'));
  assert(reads.every(id=>id===1),'task center must only fetch current project');
  await page.screenshot({path:'.cache/task-center-activity-project1.png'});
  await page.locator('[data-task-center-filter="responsible"]').click();
  holdFirst=true;
  await page.locator('[data-task-center-filter="activity"]').click();
  await page.waitForTimeout(100);
  await page.locator('[aria-controls="globalProjectMenu"]').click();
  await page.locator('[data-switch-project="2"]').click();
  await page.locator('[data-task-center-filter="activity"]').click();
  await timeline.getByText('项目2-父清单',{exact:true}).waitFor();
  release();
  await page.waitForTimeout(200);
  assert(!((await timeline.innerText()).includes('项目1-')),'late previous-project response must be ignored');
  assert.equal(await timeline.locator('.task-activity-item').count(),7);
  await page.reload();
  await page.locator('[data-task-center-filter="activity"]').click();
  await timeline.getByText('项目2-父清单',{exact:true}).waitFor();
  assert.equal(await timeline.locator('.task-activity-item').count(),7,'reload must retain every activity type');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({activityTypes:5,rowsPerProject:7,currentProjectOnly:true,lateResponseIgnored:true,reload:true,reads}));
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
