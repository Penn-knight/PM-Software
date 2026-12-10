const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function seedProject(origin) {
  const login = await fetch(origin + '/api/v1/auth/login', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({username:'alice',password:'alice123'})
  });
  const {token} = await login.json();
  assert.ok(token);
  async function projectAPI(path, data) {
    const response = await fetch(origin + '/api/v1/projects/1/' + path, {
      method:data ? 'POST' : 'GET',
      headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'},
      body:data && JSON.stringify(data),
    });
    const body = await response.json();
    assert.ok(response.ok, path + ': ' + JSON.stringify(body));
    return body;
  }
  await projectAPI('members',{user_id:3,role:'developer'});
  const {task_list:folder} = await projectAPI('task-lists',{name:'版本计划'});
  const {task_list:list} = await projectAPI('task-lists',{name:'发布清单',parent_id:folder.id});
  await projectAPI('task-lists/' + list.id + '/collaborators',{user_ids:[3]});
  const {task_groups} = await projectAPI('task-groups');
  const groups = task_groups.filter(group=>group.task_list_id === list.id);
  const first = groups.find(group=>group.name === '待开始').id;
  const second = groups.find(group=>group.name === '进行中').id;
  async function task(title, parent_task_id) {
    const result = await projectAPI('tasks',{title,parent_task_id,task_list_id:list.id,task_group_id:first});
    return result.task.id;
  }
  const root = await task('版本接入',0);
  const child = await task('客户端',root);
  const leaf = await task('联调',child);
  return {folder:folder.id,list:list.id,root,child,leaf,first,second};
}

async function checkDisclosures(origin) {
  const {folder,list,root,child,leaf,first,second} = await seedProject(origin);
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try {
    let page;
    let writes = 0;
    async function freshBrowserSession() {
      if (page) await page.context().close();
      page = await browser.newPage({viewport:{width:1600,height:950}});
      page.setDefaultTimeout(6500);
      page.on('request',req=>{
        if (req.url().endsWith('/task-disclosures') && req.method() === 'PUT') writes++;
      });
      await page.goto(origin);
    }
    async function login(name) {
      await page.locator('#halo-username').fill(name);
      await page.locator('#halo-password').fill(name + '123');
      await page.locator('#halo-submit').click();
      await page.locator('.rail-item[data-view="tasks"]').click();
    }
    async function logout() {
      await page.locator('#userAvatarButton').click();
      await page.locator('#logoutButton').click();
      await page.locator('#halo-submit').waitFor();
    }
    const group = id => page.locator('[data-task-group-toggle="'+id+'"]');
    const parent = id => page.locator('[data-task-tree-toggle][data-task-id="'+id+'"]');
    const row = id => page.locator('#taskRows tr[data-task-id="'+id+'"]');
    async function selectList() {
      const name = id=>page.locator('button.task-tree-item[data-task-list-id="'+id+'"]');
      await name(folder).waitFor();
      if (!await name(list).isVisible()) await name(folder).click();
      await name(list).click();
      await group(first).waitFor();
    }
    async function expectState(toggle, expanded) {
      await toggle.and(page.locator('[aria-expanded="'+expanded+'"]')).waitFor();
    }
    async function toggleAndSave(button, expanded) {
      const saved = page.waitForResponse(r=>r.url().endsWith('/task-disclosures') && r.request().method() === 'PUT');
      await button.click();
      const response = await saved;
      assert.equal(response.status(),204,await response.text());
      await expectState(button,expanded);
    }
    await freshBrowserSession();
    await login('alice');
    await selectList();
    const arrows = page.locator('[data-task-group-toggle]');
    assert.equal(await arrows.count(),5);
    assert.deepEqual(await arrows.evaluateAll(items=>items.map(i=>i.getAttribute('aria-expanded'))),Array(5).fill('false'));
    assert.equal(await row(root).count(),0);
    assert.equal(writes,0);
    await toggleAndSave(group(first),true);
    await expectState(parent(root),false);
    await toggleAndSave(parent(root),true);
    await expectState(parent(child),false);
    await toggleAndSave(parent(child),true);
    await row(leaf).waitFor();
    await toggleAndSave(group(first),false);
    await row(root).waitFor({state:'detached'});
    await toggleAndSave(group(first),true);
    await row(leaf).waitFor();
    await toggleAndSave(parent(child),false);
    await toggleAndSave(group(second),true);
    const beforeReload = writes;
    await page.reload();
    await selectList();
    await expectState(group(first),true);
    await expectState(group(second),true);
    await expectState(parent(root),true);
    await expectState(parent(child),false);
    assert.equal(await row(leaf).count(),0);
    // The nested task has the same disclosure state outside this list.
    await page.locator('[data-task-center-filter="all"]').click();
    await expectState(parent(root),true);
    await expectState(parent(child),false);
    await logout();
    await login('bob');
    await selectList();
    await expectState(group(first),false);
    await expectState(group(second),false);
    assert.equal(writes,beforeReload,'Rendering, navigation, reload and sign-in must not save a preference');
    await toggleAndSave(group(first),true);
    await expectState(parent(root),false);
    assert.equal(await row(child).count(),0);
    await toggleAndSave(group(first),false);
    await page.reload();
    await selectList();
    await expectState(group(first),false);
    assert.equal(await row(root).count(),0);
    await logout();
    await freshBrowserSession();
    const beforeRelogin = writes;
    await login('alice');
    await selectList();
    await expectState(group(first),true);
    await expectState(group(second),true);
    await expectState(parent(root),true);
    await expectState(parent(child),false);
    assert.equal(writes,beforeRelogin);
    console.log('PASS isolated Go server + Chrome: all groups and parents start closed, manual nested states survive refresh, account switches and a fresh browser login.');
  } finally { await browser.close(); }
}

withIsolatedApp(checkDisclosures).catch(error=>{ console.error(error); process.exitCode=1; });
