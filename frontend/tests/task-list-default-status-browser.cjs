const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1600,height:1000}});
    const user={id:1,username:'owner',company_role:'admin',status:'active'};
    const grants={'task:list_manage':true,'task:create':true,'field:update':true,'task:group_create':true};
    let detailReads = 0, titleWrites = 0;
    const lists=[],groups=[],tasks=[],names=['待开始','进行中','已解决','延期中','已关闭'];
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks')},user);
    await page.route('https://**',route=>route.abort());
    await page.route('http://new-list.test/**',async route=>{
      const request=route.request(),p=new URL(request.url()).pathname;
      if(p.startsWith('/api/')){
        let data={user,token:'fixture',projects:[{id:1,name:'项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],users:[user],members:[{user_id:1}],matrix:{version:1,grants:{}},effective_permissions:grants,permissions:[],task_lists:lists,task_groups:groups,tasks,bugs:[],task_custom_fields:[],field_configurations:[],versions:[],modules:[],notifications:[],activity_logs:[],test_cases:[],test_runs:[]};
        if(p.endsWith('/task-lists')&&request.method()==='POST'){
          const list={id:10+lists.length,project_id:1,created_by:1,...request.postDataJSON()};lists.push(list);
          if(list.parent_id)names.forEach(name=>groups.push({id:101+groups.length,project_id:1,task_list_id:list.id,name,created_by:1}));
          data={task_list:list,task_groups:groups.filter(group=>group.task_list_id===list.id)};
        }else if(p.endsWith('/tasks')&&request.method()==='POST'){
          const task={id:301+tasks.length,project_id:1,created_by:1,...request.postDataJSON()};tasks.push(task);data={task};
        }else if(/\/tasks\/\d+\/status$/.test(p)&&request.method()==='PATCH'){
          const task=tasks.find(t=>t.id===Number(p.split('/').at(-2)));
          task.task_group_id=Number(request.postDataJSON().status.split(':')[1]);
          task.status=({'待开始':'new','进行中':'in_progress','已解决':'fixed','延期中':'deferred','已关闭':'closed'})[groups.find(g=>g.id===task.task_group_id).name];data={task};
        }else if(p === '/api/v1/tasks/301/title' && request.method() === 'PATCH'){
          titleWrites++;
          tasks[0].title = request.postDataJSON().title;
          data = {task:tasks[0]};
        }else if(/\/tasks\/\d+$/.test(p)){detailReads++;data={task:tasks.find(t=>t.id===Number(p.split('/').at(-1))),comments:[],attachments:[],subtasks:[]};}
        return route.fulfill({json:data});
      }
      const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
      return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
    });
    await page.goto('http://new-list.test/');await page.waitForLoadState('networkidle');
    await page.locator('#taskListAddButton').click();const input=page.locator('#taskListCreateInput');await input.fill('新父清单');await input.press('Enter');await page.getByRole('button',{name:'新父清单',exact:true}).waitFor();
    const parent=page.locator('[data-task-list-row-id="10"]');await parent.hover();await parent.locator('[data-task-list-add-button]').click();await input.fill('新子清单');await input.press('Enter');await page.getByRole('button',{name:'新子清单',exact:true}).click();
    await page.locator('[data-task-group-heading="105"]').waitFor();
    assert.deepEqual((await page.locator('[data-task-group-toggle]').allTextContents()).map(t=>t.trim().replace(/^[^\p{Script=Han}]+/u,'').replace(/\s*0$/,'')),names);
    assert.equal(await page.locator('.task-group-task-create-row').count(),0,'group footers must not repeat the toolbar create action');
    groups.push(groups.shift());
    await page.reload();await page.waitForLoadState('networkidle');
    await page.locator('button.task-tree-item[data-task-list-id="11"]').click();
    await page.locator('[data-task-group-heading="101"]').waitFor();
    await page.locator('[data-open-task-create]').click();await page.getByRole('textbox',{name:'任务标题',exact:true}).fill('新清单流转任务');await page.locator('#pageTitle').click();
    const row=page.locator('#taskRows tr[data-task-id="301"]'),status=row.locator('[data-task-inline-field="status"]');await status.getByText('待开始',{exact:true}).waitFor();assert.equal(tasks[0].task_group_id,101);
    for(const [index,name] of names.entries()){
      await status.click();
      const dialog = page.getByRole('dialog',{name:'更改状态'});
      assert.deepEqual(await dialog.locator('.transition-tag').allTextContents(),groups.map(group=>group.name));
      await dialog.locator(`label:has(input[value="group:${101+index}"])`).click();
      await page.mouse.click(1, 1);
      await dialog.waitFor({state:'detached'});
      await status.getByText(name,{exact:true}).waitFor();
      assert.equal(await row.evaluate(el=>{for(let prev=el.previousElementSibling;prev;prev=prev.previousElementSibling)if(prev.hasAttribute('data-task-group-heading'))return Number(prev.dataset.taskGroupHeading)}),101+index);
    }
    const rowBeforeOpen = await row.elementHandle();
    await row.locator('[data-task-detail-trigger]').press('Enter');
    await page.locator('.task-detail-drawer-head [data-task-detail-header-status]').getByText('已关闭',{exact:true}).waitFor();await page.locator('.bug-detail-side [data-task-detail-header-status]').getByText('已关闭',{exact:true}).waitFor();
    assert(await rowBeforeOpen.evaluate(el => el.isConnected && el.classList.contains('active')), 'opening a detail reuses its selected list row');
    const readsBeforeEdit = detailReads;
    await page.locator('#taskDetailDrawer [data-task-detail-title]').click();
    const titleInput = page.getByRole('textbox', {name:'编辑任务标题'});
    await titleInput.fill('已保存的新标题');
    await titleInput.press('Enter');
    await page.locator('#taskDetailDrawer [data-task-detail-title]').filter({hasText:'已保存的新标题'}).waitFor();
    assert.equal(titleWrites, 1);
    assert.equal(detailReads, readsBeforeEdit, 'a confirmed edit must not issue a second full detail GET');
    await row.getByText('已保存的新标题', {exact:true}).waitFor({state:'attached'});
    console.log(JSON.stringify({titleWrites, additionalDetailReads:detailReads - readsBeforeEdit, reusedRow:true}));
    await page.reload();await page.waitForLoadState('networkidle');await page.locator('button.task-tree-item[data-task-list-id="11"]').click();await page.locator('[data-task-group-heading="105"]').waitFor();assert.equal(groups.length,5);
    assert.deepEqual(errors,[]);console.log('PASS create parent/child, five persisted default states, default task placement, every transition and consistent detail status.');
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
