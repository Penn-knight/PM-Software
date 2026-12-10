// Real UI with intercepted HTTP: no local service or business data is used.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    for (const role of ['owner', 'admin', 'member', 'no-project']) {
      const page = await browser.newPage();
      const errors = [], mutations = [];
      let pendingPost;
      page.on('pageerror', error => errors.push(error.message));
      const allowed = role !== 'member';
      const user = {id:2, username:role, company_role:role === 'admin' ? 'admin' : 'member', status:'active'};
      const grants = {'task:create':true, 'bug:create':true, 'task:list_manage':allowed, 'bug:list_manage':allowed};
      const lists = Object.fromEntries(['task','bug'].map(kind => [kind,[
        {id:11,project_id:1,name:'父清单',parent_id:0,created_by:1},
        {id:12,project_id:1,name:'子清单',parent_id:11,created_by:1},
      ]]));
      if (role === 'admin') lists.bug = [];
      await page.addInitScript(user => {
        localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
        localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','tasks');
      }, user);
      await page.route('https://**', route => route.abort());
      await page.route('http://lists.test/**', async route => {
        const request=route.request(), pathname=new URL(request.url()).pathname;
        if (pathname.endsWith('/activity-changes')) return route.abort();
        if (pathname.startsWith('/api/')) {
          let data={user,users:[user],token:'fixture',projects:[{id:1,name:'测试项目',owner_id:role==='owner'?2:1,permission_actor_id:2,effective_permissions:grants}],members:[{user_id:2,role:role==='owner'?'owner':'developer'}],effective_permissions:grants,matrix:{version:1,grants:{}},permissions:[],tasks:[],bugs:[],task_lists:lists.task,bug_lists:lists.bug,task_groups:[],bug_groups:[],versions:[],modules:[],notifications:[],activity_logs:[],comments:[],attachments:[],test_cases:[],task_custom_fields:[],field_configurations:[]};
          if (role === 'no-project') {
            data.projects = [];
            data.permission_actor_id = user.id;
            data.account_permissions = {'project:create': true};
            data.effective_permissions = {};
            if (pathname.endsWith('/bug-lists')) assert.equal(request.method(), 'GET');
          }
          const match=pathname.match(/\/(task|bug)-lists(?:\/(\d+))?$/);
          if(match && ['POST','PATCH'].includes(request.method())) {
            assert(allowed,'ordinary member must never submit list mutations');
            const body=request.postDataJSON(), kind=match[1];
            if (pendingPost && request.method() === 'POST') {
              const {response, started} = pendingPost;
              pendingPost = null;
              started();
              if (!await response) return route.fulfill({status:409,json:{error:'清单重名'}});
            }
            mutations.push({kind,method:request.method(),body});
            if(request.method()==='PATCH') {
              assert.deepEqual(Object.keys(body),['name'],'rename must not send parent_id');
              const item=lists[kind].find(item=>item.id===Number(match[2]));
              Object.assign(item,body);data={[`${kind}_list`]:item};
            } else {
              const item={id:20+lists[kind].length,project_id:1,created_by:2,...body};
              lists[kind].push(item);data={[`${kind}_list`]:item};
            }
          }
          return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
        }
        const file=path.join(process.cwd(),'frontend',pathname==='/'?'index.html':pathname);
        await route.fulfill({body:fs.readFileSync(file),contentType:({'.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
      });
      await page.goto('http://lists.test/');
      if (role === 'no-project') {
        await page.locator('[data-view="bugs"]').first().click();
        await page.locator('#bugListAddButton').click();
        await page.locator('#projectCreateModal').waitFor();
        assert.equal(await page.locator('#bugListCreateInput').isVisible(), false);
        assert.deepEqual(errors, []);
        await page.close();
        continue;
      }
      for(const kind of ['task','bug']) {
        await page.locator(`[data-view="${kind==='task'?'tasks':'bugs'}"]`).first().click();
        const root=page.locator(`#${kind}ListItems`);
        const firstList = role === 'admin' && kind === 'bug';
        if (!firstList) await root.locator(`[data-${kind}-list-id="12"]`).first().waitFor();
        const add=page.locator(`#${kind}ListAddButton`);
        if(!allowed) {
          assert.equal(await add.isVisible(),false);
          assert.equal(await root.locator(kind==='task'?'[data-task-list-more-action="rename"]':'[data-bug-list-rename]').count(),0);
          await add.evaluate(button=>button.click());
          assert.equal(await page.locator(`#${kind}ListCreateInput`).isVisible(),false);
          continue;
        }
        await add.click();
        const createInput = page.locator(`#${kind}ListCreateInput`);
        async function submitWithDelay(name, succeed, depth) {
          let finish, started;
          const sent = new Promise(resolve => { started = resolve; });
          pendingPost = {response:new Promise(resolve => { finish = resolve; }),started};
          await createInput.fill(name);
          await createInput.press('Enter');
          await sent;
          try {
            const preview = root.locator(`[data-pending-list].task-list-${depth ? 'child' : 'parent'}`);
            assert.equal(await preview.locator('.task-list-label').textContent(), name);
            assert.equal(await createInput.isVisible(), false);
          } finally { finish(succeed); }
          await root.locator('[data-pending-list]').waitFor({state:'detached'});
          if (!succeed) {
            assert.equal(await createInput.inputValue(), name);
            assert.equal(await createInput.isVisible(), true);
          }
        }
        await submitWithDelay('新增父清单', false, 0);
        await submitWithDelay('新增父清单', true, 0);
        await root.getByText('新增父清单',{exact:true}).waitFor();
        const parent = root.locator('.task-list-parent').filter({hasText:'新增父清单'});
        await parent.hover();
        await parent.locator(kind==='task'?'[data-task-list-add-button]':'[data-bug-list-add]').click();
        await submitWithDelay('新增子清单', false, 1);
        await submitWithDelay('新增子清单', true, 1);
        await root.getByText('新增子清单',{exact:true}).waitFor();
        assert.equal(lists[kind].at(-1).parent_id,lists[kind].at(-2).id);
        for (const listId of firstList ? [20] : [11, 12]) {
          const listRow = root.locator(`[data-${kind}-list-row-id="${listId}"]`);
          await listRow.hover();
          const centers = await listRow.evaluate(row => {
            const button = row.querySelector('.task-list-more-button');
            const center = el => {
              const box = el.getBoundingClientRect();
              return box.top + box.height / 2;
            };
            return [row.querySelector('.task-tree-item'), button, ...button.querySelectorAll('circle')].map(center);
          });
          assert.equal(centers.length, 5);
          assert(Math.max(...centers) - Math.min(...centers) <= 0.5, `${kind} list ${listId}: ${centers}`);
        }
        const renameID = firstList ? 20 : 12;
        const row=root.locator(`[data-${kind}-list-row-id="${renameID}"]`);
        await row.hover();
        await row.locator(kind==='task'?'[data-task-list-more-button]':'[data-bug-list-more]').click();
        await row.locator(kind==='task'?'[data-task-list-more-action="rename"]':'[data-bug-list-rename]').click();
        const input=kind==='task'?row.locator('[data-task-list-rename-input]'):page.locator('#bugListCreateInput');
        await input.fill('改名后的子清单');await input.press('Enter');
        await root.getByText('改名后的子清单',{exact:true}).waitFor();
        assert.equal(lists[kind].find(item=>item.id===renameID).parent_id,firstList ? 0 : 11);
      }
      assert.equal(mutations.length,allowed?6:0);
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log('PASS both centers: owner/admin creation and rename; member controls hidden and handlers guarded; strict rename payload and hierarchy preserved.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
