// Intercepted HTTP fixtures only: this test never starts an application server.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1600, height: 1000}});
    const errors = [];
    let hideTaskFromList = false;
    let denyDetail = false;
    let rejectInvitation = false;
    const registrations = [];
    await page.addInitScript(() => { window.copies = []; document.execCommand = command => { if (command === 'copy') { window.copies.push(document.activeElement.value); return true; } return false; }; });
    page.on('pageerror', error => errors.push(error.message));
    const user = {id: 2, username: 'owner', company_role: 'admin', status: 'active'};
    const task = {id: 41, project_id: 1, title: 'Task fixture', status: 'new', priority: 'P2', created_by: 2, assignee_id: 2};
    const subtask = {...task, id: 42, parent_task_id: 41, title: 'Subtask fixture'};
    const bug = {id: 51, project_id: 1, title: 'Bug fixture', status: 'new', priority: 'P2', severity: 'normal', created_by: 2, assignee_id: 2};
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'tasks');
      localStorage.setItem('activeTab_tasksView', 'task-edit');
      localStorage.setItem('activeTab_bugsView', 'bug-edit');
    }, user);
    await page.route('https://**', route => route.abort());
    await page.route('http://editors.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith('/activity-changes')) return route.abort();
      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/v1/enterprise/register') {
          registrations.push(route.request().postDataJSON());
          return route.fulfill({status: rejectInvitation ? 400 : 201, contentType: 'application/json', body: JSON.stringify(rejectInvitation ? {error:'邀请链接无效或已过期'} : {user})});
        }
        if (/\/(tasks|bugs)(\/\d+)?$/.test(pathname)) assert.equal(route.request().method(), 'GET', 'viewing menus and details must not mutate work items');
        let data = {user, token: 'fixture', projects: [{id: 1, name: 'Fixture', owner_id: 2}], users: [user], members: [user], tasks: hideTaskFromList ? [] : [task, subtask], bugs: [bug], task_lists: [], bug_lists: [], task_groups: [], bug_groups: [], versions: [], modules: [], permissions: [], notifications: [], activity_logs: [], comments: [], attachments: [], test_cases: [], task_custom_fields: [], field_configurations: []};
        if (denyDetail && pathname === '/api/v1/tasks/41') return route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({error:'forbidden'})});
        if (pathname === '/api/v1/tasks/41') data = {task, subtasks: [subtask], comments: [], attachments: []};
        if (pathname === '/api/v1/bugs/51') data = {bug, comments: [], attachments: []};
        return route.fulfill({contentType: 'application/json', body: JSON.stringify(data)});
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({body: fs.readFileSync(file), contentType: ({'.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml'})[path.extname(file)] || 'application/octet-stream'});
    });
    await page.goto('http://editors.test/');
    for (const [kind, id, view] of [['task',41,'tasks'], ['bug',51,'bugs']]) {
      await page.locator(`[data-view="${view}"]`).first().click();
      const title = page.locator(`#${kind}Rows [data-${kind}-detail-trigger][data-${kind}-id="${id}"]`).first();
      const openShare = async () => {
        await title.click({button:'right',position:{x:4,y:4}});
        await page.locator(`[data-${kind}-context-action="share"]`).click();
        await page.locator('[data-work-item-share]').waitFor();
      };
      await openShare();
      const before = await page.evaluate(() => window.copies.length);
      assert.equal(await page.locator('#workItemShareLink').inputValue(), `http://editors.test/?${kind}=${id}`);
      await page.locator('[data-share-cancel]').click();
      await page.locator('[data-work-item-share]').waitFor({state:'detached'});
      assert.equal(await page.evaluate(() => window.copies.length),before);
      await openShare();
      await page.locator('[data-share-confirm]').click();
      await page.locator('[data-work-item-share]').waitFor({state:'detached'});
      assert.equal(await page.evaluate(() => window.copies.at(-1)),`http://editors.test/?${kind}=${id}`);
      await openShare();
      await page.keyboard.press('Escape');
      await page.locator('[data-work-item-share]').waitFor({state:'detached'});
      assert.equal(await page.evaluate(() => window.copies.length),before+1);
    }
    hideTaskFromList = true;
    for (const [kind,id] of [['task',41],['bug',51]]) {
      if (kind === 'task') {
        await page.goto(`http://editors.test/?${kind}=${id}`);
        await page.locator(`#${kind}DetailDrawer.is-open`).waitFor();
      }
      // Clear the session after init scripts to simulate receiving the same link signed out.
      await page.addInitScript(() => { localStorage.removeItem('token'); localStorage.removeItem('user'); });
      await page.goto(`http://editors.test/?${kind}=${id}`);
      await page.locator('#loginView.active').waitFor();
      await page.locator('#loginForm [name="username"]').fill('owner');
      await page.locator('#loginForm [name="password"]').fill('fixture-password');
      await page.locator('#halo-submit').click();
      await page.locator(`#${kind}DetailDrawer.is-open`).waitFor();
      assert.equal(await page.locator(`#${kind}DetailDrawerTitle`).textContent(),kind==='task'?'Task fixture':'Bug fixture');
    }
    for (const [kind,id] of [['task',41],['bug',51]]) {
      await page.goto(`http://editors.test/?${kind}=${id}`);
      await page.locator('#shareRegisterLink').click();
      await page.locator('#joinEnterpriseForm').waitFor();
      assert.equal(new URL(page.url()).search, `?${kind}=${id}`);
      assert.equal(await page.locator('#joinLoginLink').getAttribute('href'), `/?${kind}=${id}`);
      await page.locator('[name="username"]').fill('newmember');
      await page.locator('[name="display_name"]').fill('新成员');
      await page.locator('[name="email"]').fill('member@example.test');
      await page.locator('[name="password"]').fill('fixture-password');
      const before = registrations.length;
      await page.locator('button[type="submit"]').click();
      assert.equal(registrations.length, before, 'an invitation is required');
      await page.locator('[name="token"]').fill('http://editors.test/join-enterprise.html#signed.invitation');
      rejectInvitation = true;
      await page.locator('button[type="submit"]').click();
      await page.getByText('邀请链接无效或已过期', {exact:true}).waitFor();
      assert.equal(await page.locator('[name="username"]').inputValue(), 'newmember');
      rejectInvitation = false;
      await page.locator('button[type="submit"]').click();
      await page.locator('#loginView.active').waitFor();
      assert.equal(new URL(page.url()).search, `?${kind}=${id}`);
      assert.deepEqual(registrations.at(-1), {token:'signed.invitation', username:'newmember', display_name:'新成员', email:'member@example.test', password:'fixture-password'});
      await page.locator('#loginForm [name="username"]').fill('newmember');
      await page.locator('#loginForm [name="password"]').fill('fixture-password');
      await page.locator('#halo-submit').click();
      await page.locator(`#${kind}DetailDrawer.is-open`).waitFor();
      assert.equal(await page.locator(`#${kind}DetailDrawerTitle`).textContent(), kind === 'task' ? 'Task fixture' : 'Bug fixture');
    }
    await page.goto('http://editors.test/join-enterprise.html#existing.invitation');
    await page.locator('#joinEnterpriseForm').waitFor();
    assert.equal(await page.locator('[name="token"]').inputValue(), 'existing.invitation');
    assert.equal(await page.locator('#joinLoginLink').getAttribute('href'), '/');
    denyDetail = true;
    await page.goto('http://editors.test/?task=41');
    await page.locator('#loginView.active').waitFor();
    await page.locator('#loginForm [name="username"]').fill('owner');
    await page.locator('#loginForm [name="password"]').fill('fixture-password');
    const denied = page.waitForResponse(response => response.url().endsWith('/tasks/41') && response.status() === 403);
    await page.locator('#halo-submit').click();
    await denied;
    assert.equal(await page.locator('#taskDetailDrawer').isVisible(),false,'sharing does not bypass project permissions');
    assert.deepEqual(errors, []);
    console.log('PASS share dialog, HTTP clipboard, login and invitation registration return to task/bug, invalid invitation, existing invitation and permission denial.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
