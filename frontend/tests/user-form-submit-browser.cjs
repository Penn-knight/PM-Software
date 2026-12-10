const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1500,height:900}});
    page.setDefaultTimeout(6000);
    let self = {id:9, username:'fixture.owner', display_name:'模拟管理员', email:'owner@example.test', company_role:'super_admin', status:'active'};
    const colleague = {id:10, username:'fixture.member', display_name:'模拟成员', email:'member@example.test', company_role:'member', status:'active'};
    const people = [self,colleague];
    const requests = [];
    const now = Math.floor(Date.now()/1000);
    const tokenFor = username => Buffer.from(JSON.stringify({user_id:self.id, username, company_role:self.company_role,
      session_id:'fixture-owner-session', expires_at:now+1800, absolute_expiry:now+28800})).toString('base64url') + '.fixture';
    const originalToken = tokenFor(self.username);
    const replacementToken = tokenFor('fixture.renamed');
    let acceptedToken = originalToken;
    const staleAuthRequests = [], updatedDirectoryReads = [];
    await page.addInitScript(({profile,token}) => {
      if (!localStorage.getItem('token')) Object.assign(localStorage, {token, user:JSON.stringify(profile), activeProjectId:'1'});
    }, {profile:self,token:originalToken});
    await page.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== 'http://user-edit.test') return route.abort();
      const endpoint = url.pathname;
      if (!endpoint.startsWith('/api/')) return route.fulfill({path:path.join(__dirname,'..',endpoint === '/' ? 'index.html' : endpoint)});
      if (acceptedToken !== originalToken && req.headers().authorization !== 'Bearer ' + acceptedToken) {
        staleAuthRequests.push(endpoint);
        return route.fulfill({status:401,json:{error:'unauthorized'}});
      }
      if (acceptedToken !== originalToken && endpoint === '/api/v1/users' && req.method() === 'GET') updatedDirectoryReads.push(endpoint);
      if (req.method() !== 'GET' && endpoint.startsWith('/api/v1/users')) {
        const body = req.postDataJSON();
        requests.push({endpoint, method:req.method(), body});
        if (endpoint === '/api/v1/users/9' && req.method() === 'PATCH') {
          if (body.username === colleague.username) return route.fulfill({status:409, json:{error:'duplicate'}});
          self = {...self,...body};
          people[0] = self;
          acceptedToken = replacementToken;
          return route.fulfill({json:{user:self,token:acceptedToken}});
        }
        if (endpoint === '/api/v1/users' && req.method() === 'POST') {
          const {password,...profile} = body;
          const user = {...profile,id:11,status:'active'};
          people.push(user);
          return route.fulfill({status:201,json:{user}});
        }
        return route.fulfill({status:404,json:{error:'unexpected user endpoint'}});
      }
      return route.fulfill({json:{user:self, token:acceptedToken, users:people, projects:[{id:1,name:'测试项目',owner_id:self.id}],
        members:[{user_id:self.id,project_id:1}], tasks:[],bugs:[],task_lists:[],bug_lists:[],modules:[],versions:[],
        test_cases:[],permissions:[],field_configurations:[],activity_logs:[],notifications:[]}});
    });
    const form = page.locator('#userForm');
    const submit = form.locator('#userFormSubmitButton');
    const row = page.locator('#enterpriseUserRows tr').filter({has:page.locator('[data-user-edit="9"]')});
    async function editSelf() {
      await row.getByRole('button',{name:'编辑', exact:true}).click();
      await page.getByRole('dialog',{name:'编辑用户'}).waitFor();
      assert.equal(await submit.innerText(), '保存修改');
      assert.ok(await form.locator('#userPassword').isDisabled());
    }
    await page.goto('http://user-edit.test/');
    await page.locator('.rail-item[data-view="settings"]').click();
    await page.locator('[data-tab="enterprise-members"][data-tab-target="settingsView"]').click();
    await editSelf();
    await form.getByLabel('用户名',{exact:true}).fill(colleague.username);
    await form.getByLabel('显示名称',{exact:true}).fill('资料已更新');
    await form.getByLabel('邮箱',{exact:true}).fill('updated@example.test');
    await submit.click();
    const usernameError = form.locator('#userUsernameError');
    await usernameError.waitFor();
    assert.equal(await usernameError.innerText(), '该用户名已被使用，请更换用户名');
    assert.equal(await form.locator('#userUsername').getAttribute('aria-invalid'), 'true');
    assert.equal(await form.locator('#userUsername').getAttribute('aria-describedby'), 'userUsernameError');
    assert.equal(await form.locator('#userUsername').inputValue(), colleague.username);
    assert.equal(await form.locator('#userDisplayName').inputValue(), '资料已更新');
    assert.ok(await submit.isEnabled());
    assert.match(await row.innerText(), /fixture\.owner/);
    const base = {display_name:'资料已更新',email:'updated@example.test',company_role:'super_admin'};
    await form.getByLabel('用户名',{exact:true}).fill('fixture.renamed');
    await usernameError.waitFor({state:'hidden'});
    await submit.click();
    await form.waitFor({state:'hidden'});
    await row.getByText('fixture.renamed',{exact:true}).waitFor();
    assert.match(await row.innerText(), /updated@example\.test/);
    assert.deepEqual(requests, [colleague.username,'fixture.renamed'].map(username => ({
      endpoint:'/api/v1/users/9', method:'PATCH', body:{...base,username},
    })));
    await page.locator('#userAvatarButton').click();
    assert.equal(await page.locator('#userMenuName').innerText(), '资料已更新');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('user')));
    assert.equal(stored.id, self.id);
    assert.equal(stored.username, 'fixture.renamed');
    assert.equal(await page.evaluate(() => localStorage.getItem('token')), replacementToken);
    await page.reload({waitUntil:'networkidle'});
    await page.locator('.rail-item[data-view="settings"]').click();
    await page.locator('[data-tab="enterprise-members"][data-tab-target="settingsView"]').click();
    await editSelf();
    assert.equal(await form.locator('#userUsername').inputValue(), 'fixture.renamed');
    await form.getByRole('button',{name:'取消'}).click();

    await page.locator('[data-open-user-create][data-enterprise-create]').click();
    await form.getByLabel('用户名',{exact:true}).fill('fixture.new');
    await form.getByLabel('显示名称',{exact:true}).fill('新模拟成员');
    await form.getByLabel('邮箱',{exact:true}).fill('new@example.test');
    await submit.click();
    assert.equal(requests.length, 2, 'a new account still requires an initial password');
    await form.locator('#userPassword').fill('FixturePassword7');
    await submit.click();
    await form.waitFor({state:'hidden'});
    assert.equal(requests.length, 3);
    assert.equal(requests[2].method, 'POST');
    assert.equal(requests[2].body.password, 'FixturePassword7');
    assert.ok(updatedDirectoryReads.length > 0);
    assert.deepEqual(staleAuthRequests, []);
    console.log('PASS editing the signed-in enterprise member, username conflict recovery, account identity update and independent create flow.');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error);process.exitCode=1;});
