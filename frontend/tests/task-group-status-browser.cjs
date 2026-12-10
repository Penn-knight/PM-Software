const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {chromium} = require('playwright');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:1000}});
    page.setDefaultTimeout(10000);
    const errors=[]; page.on('pageerror',error=>errors.push(error.message));
    const user={id:1,username:'owner',company_role:'admin',status:'active'};
    const grants={'task:create':true,'task:group_create':true,'field:manage':true,'field:update':true,'field:reorder':true};
    const lists=[{id:7,name:'QA',project_id:1,created_by:1},{id:8,name:'任务计划',parent_id:7,project_id:1,created_by:1},{id:9,name:'其他清单',parent_id:7,project_id:1,created_by:1}];
    const groups=[{id:1,name:'❓待开始'},{id:2,name:'进行中'},{id:3,name:'已关闭'}].map(g=>({...g,project_id:1,task_list_id:8,created_by:1}));
    groups.push({id:4,name:'其他清单状态',project_id:1,task_list_id:9},{id:5,name:'其他项目状态',project_id:2,task_list_id:8});
    const task={id:101,title:'状态流转验证',project_id:1,task_list_id:8,task_group_id:1,status:'in_progress',priority:'P2',created_by:1,assignee_id:1};
    let writes=0,failNext=false;
    const expanded=new Map();
    await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks')},user);
    await page.route('https://**',route=>route.abort());
    await page.route('http://status.test/**',async route=>{
      const req=route.request(),p=new URL(req.url()).pathname;
      if(p.startsWith('/api/')) {
        let data={user,token:'fixture',projects:[{id:1,name:'测试项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],users:[user],members:[{user_id:1}],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,tasks:[task],bugs:[],task_lists:lists,task_groups:groups,task_custom_fields:[],field_configurations:[],versions:[],modules:[],notifications:[],activity_logs:[],test_cases:[],test_runs:[]};
        if(p==='/api/v1/projects/1/task-disclosures') {
          if(req.method()==='PUT') {
            const item=req.postDataJSON(),key=[item.kind,item.list_id,item.item_id].join(':');
            if(item.expanded)expanded.set(key,item);else expanded.delete(key);
          }
          data={expanded:[...expanded.values()]};
        } else if(p==='/api/v1/tasks/101/status'&&req.method()==='PATCH') {
          if(failNext){failNext=false;return route.fulfill({status:409,json:{error:{message:'模拟流转失败'}}});}
          writes++;const id=Number(req.postDataJSON().status.split(':')[1]);
          assert(groups.some(g=>g.id===id&&g.task_list_id===8&&g.project_id===1));
          task.task_group_id=id;task.status=({1:'new',2:'in_progress',3:'closed'})[id]||`group:${id}`;data={task};
        } else if(p==='/api/v1/tasks/101/fields'&&req.method()==='PATCH') throw Error('Group status must use the status endpoint');
        else if(p==='/api/v1/tasks/101') data={task,comments:[],attachments:[],subtasks:[]};
        else if(p==='/api/v1/projects/1/task-groups'&&req.method()==='POST') {const group={id:groups.length+1,project_id:1,created_by:1,...req.postDataJSON()};groups.push(group);data={task_group:group};}
        else if(/\/task-groups\/\d+$/.test(p)&&req.method()==='PATCH') {const group=groups.find(g=>g.id===Number(p.split('/').pop()));Object.assign(group,req.postDataJSON());data={task_group:group};}
        return route.fulfill({json:data});
      }
      const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
      return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'text/plain'});
    });
    await page.goto('http://status.test/');await page.waitForLoadState('networkidle');
    await page.locator('button.task-tree-item[data-task-list-id="8"]').click();
    const groupToggle = id => page.locator(`[data-task-group-toggle="${id}"]`);
    assert.equal(await groupToggle(1).getAttribute('aria-expanded'),'false');
    await groupToggle(1).click();
    const row=page.locator('#taskRows tr[data-task-id="101"]');
    const status=row.locator('[data-task-inline-field="status"]');
    await status.getByText('待开始',{exact:true}).waitFor();
    async function groupOfRow(){return row.evaluate(el=>{for(let prev=el.previousElementSibling;prev;prev=prev.previousElementSibling)if(prev.hasAttribute('data-task-group-heading'))return prev.dataset.taskGroupHeading;});}
    const transition=page.getByRole('dialog',{name:'更改状态'});
    async function choose(id) {
      await transition.locator(`[data-value="group:${id}"]`).click();
      await transition.getByRole('button',{name:'更新状态'}).click();
    }
    async function tableChoose(id){await status.click();await choose(id);}
    await status.click();
    assert.deepEqual(await transition.locator('.transition-tag').allTextContents(),['待开始','进行中','已关闭']);
    await choose(1);assert.equal(writes,0);
    assert.equal(await groupToggle(2).getAttribute('aria-expanded'),'false');
    await tableChoose(2);await status.getByText('进行中',{exact:true}).waitFor();
    assert.equal(task.task_group_id,2);assert.equal(await groupOfRow(),'2');
    assert.equal(await page.locator('[data-task-group-toggle="2"]').getAttribute('aria-expanded'),'true');
    await tableChoose(3);await status.getByText('已关闭',{exact:true}).waitFor();assert.equal(await groupOfRow(),'3');
    await tableChoose(1);await status.getByText('待开始',{exact:true}).waitFor();
    failNext=true;await tableChoose(2);await transition.getByRole('alert').waitFor();
    assert.equal(task.task_group_id,1);assert.equal(await groupOfRow(),'1');
    await page.keyboard.press('Escape');
    await transition.waitFor({state:'detached'});
    await page.locator('[data-task-group-more="2"]').click();await page.getByRole('menuitem',{name:'重命名',exact:true}).click();
    const rename=page.getByRole('dialog',{name:'重命名分组'});await rename.getByLabel('分组名称').fill('开发处理中');await rename.getByRole('button',{name:'保存',exact:true}).click();await rename.waitFor({state:'detached'});
    await page.locator('#taskRows [data-task-group-create]').click();
    const create=page.getByRole('dialog',{name:'新建分组'});await create.getByLabel('分组名称').fill('联调阶段');await create.getByRole('button',{name:'创建',exact:true}).click();await create.waitFor({state:'detached'});
    await status.click();assert.deepEqual(await transition.locator('.transition-tag').allTextContents(),['待开始','开发处理中','已关闭','联调阶段']);await page.keyboard.press('Escape');
    await row.locator('[data-task-detail-trigger]').press('Enter');
    const header=page.locator('.task-detail-drawer-head [data-task-detail-header-status]');
    const side=page.locator('.bug-detail-side [data-task-detail-header-status]');
    async function sameStatus(label){await header.getByText(label,{exact:true}).waitFor();await side.getByText(label,{exact:true}).waitFor();assert.equal(await page.locator('.task-detail-drawer-head .bug-detail-inline-editor').count(),0);assert.equal(await header.locator('span').evaluate(el=>getComputedStyle(el).backgroundColor),await side.locator('span').evaluate(el=>getComputedStyle(el).backgroundColor));}
    await sameStatus('待开始');
    await header.click();await choose(6);await sameStatus('联调阶段');assert.equal(task.task_group_id,6);assert.equal(await groupOfRow(),'6');
    await side.click();await choose(2);await sameStatus('开发处理中');assert.equal(await groupOfRow(),'2');
    await header.click();await page.keyboard.press('Escape');await sameStatus('开发处理中');
    await page.reload();await page.waitForLoadState('networkidle');await page.locator('button.task-tree-item[data-task-list-id="8"]').click();
    assert.equal(await groupToggle(1).getAttribute('aria-expanded'),'true');
    assert.equal(await groupToggle(2).getAttribute('aria-expanded'),'false','Moving a task into a group only reveals it for the current view');
    await groupToggle(2).click();await status.getByText('开发处理中',{exact:true}).waitFor();assert.equal(await groupOfRow(),'2');
    await page.locator('#taskFieldConfigButton').click();await page.locator('#fieldLayoutPicker [data-manage]').click();
    const field=page.locator('#fieldLayoutPicker tr[data-field-key="status"]');assert.equal(await field.locator('td').nth(2).innerText(),'是');assert.equal(await field.locator('[data-field-action="edit"]').isDisabled(),true);
    assert.deepEqual(errors,[]);
    console.log('PASS task status follows scoped groups; no-op/failure/rename/create/reload; table movement; both detail badges and editors; immutable system definition.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
