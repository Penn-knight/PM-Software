const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function verifySharedFile(kind) {
  await withIsolatedApp(async origin => {
    async function send(path, method, body, session) {
      return fetch(origin + path, {
        method,
        headers: {'Content-Type':'application/json', ...(session && {Authorization:'Bearer ' + session.token})},
        body: JSON.stringify(body)
      });
    }
    const owner = await (await send('/api/v1/auth/login','POST',{username:'alice',password:'alice123'})).json();
    const peer = await (await send('/api/v1/auth/login','POST',{username:'bob',password:'bob123'})).json();
    assert.ok((await send('/api/v1/projects/1/members','POST',{user_id:peer.user.id,role:'observer'},owner)).ok);
    const file = await (await send('/api/v1/projects/1/documents/create','POST',{name:'私有资料',kind},owner)).json();
    const id = file.attachment.id;
    const path = '/api/v1/projects/1/documents/' + id;
    const url = origin + '/?documentProject=1&document=' + id + '&openFile=1';
    const grant = role => send(path + '/collaborators','PATCH',{user_id:peer.user.id,role},owner);
    const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
    try {
      const guest = await browser.newPage();
      const guestMemberRequests=[];
      guest.on('request',r=>{
        if(new URL(r.url()).pathname.endsWith('/collaborators'))guestMemberRequests.push(r.url());
      });
      const legacy = 'e'.repeat(64);
      // An old link first goes through the normal account sign-in screen.
      await guest.goto(origin + '/shared-office.html#' + legacy);
      await guest.waitForURL('**/#document-link=' + legacy);
      const resolve = await guest.request.post(origin+'/api/v1/shared-sheets/resolve',{data:{token:legacy}});
      assert.equal(resolve.status(),401);
      assert.equal((await guest.request.get(origin+'/api/v1/shared-sheets/file',{headers:{Authorization:'Bearer '+legacy}})).status(),401);
      const context = await browser.newContext();
      await context.addInitScript(session => {
        localStorage.setItem('token',session.token);
        localStorage.setItem('user',JSON.stringify(session.user));
      },peer);
      const page = await context.newPage();
      const content = kind === 'document' ? page.getByRole('textbox',{name:'文档正文'}) : page.getByRole('grid',{name:'工作表单元格'});
      await page.goto(url);
      await page.getByText('文件不存在或无访问权限',{exact:true}).first().waitFor();
      assert.equal(await content.count(),0);
      assert.ok((await grant('reader')).ok);
      await page.reload();
      await content.waitFor();
      if (kind === 'document') assert.equal(await content.isEditable(),false);
      assert.equal((await (await send(path+'/editor','GET',undefined,peer)).json()).can_edit,false);
      assert.ok((await grant('editor')).ok);
      await page.reload();
      await content.waitFor();
      assert.equal((await (await send(path+'/editor','GET',undefined,peer)).json()).can_edit,true);
      if (kind === 'document') assert.equal(await content.isEditable(),true);
      assert.ok((await grant('remove')).ok);
      await page.reload();
      await page.getByText('文件不存在或无访问权限',{exact:true}).first().waitFor();
      assert.equal(await content.count(),0);
      assert.equal((await send('/api/v1/attachments/'+id+'/download','GET',undefined,peer)).status,404);
      const linkPath=path+'/share-link';
      const manager=await browser.newPage();
      await manager.addInitScript(session=>{
        localStorage.setItem('token',session.token);
        localStorage.setItem('user',JSON.stringify(session.user));
      },owner);
      await manager.goto(url);
      await manager.locator('#documentOfficeEditor').getByRole('button',{name:'分享',exact:true}).click();
      const dialog=manager.locator('dialog.document-collaborators');
      assert.equal(await dialog.getByRole('button',{name:'仅受邀成员可访问'}).count(),0);
      await dialog.getByRole('button',{name:'权限设置'}).click();
      await dialog.getByRole('button',{name:'仅受邀成员可访问'}).click();
      await dialog.getByRole('menuitemradio',{name:'互联网获得链接的人'}).click();
      await dialog.getByRole('button',{name:'可阅读',exact:true}).click();
      await dialog.getByRole('menuitemradio',{name:'可编辑'}).click();
      await dialog.getByRole('button',{name:'返回分享'}).click();
      await dialog.getByRole('button',{name:'加密分享'}).click();
      const pass=dialog.getByLabel('访问密码');
      await pass.waitFor();
      const password=await pass.inputValue();
      const shared=await dialog.getByLabel('分享链接',{exact:true}).inputValue();
      const link=await (await send(linkPath,'GET',undefined,owner)).json();
      assert.equal(link.role,'editor');
      assert.equal(link.password,password);
      assert.equal(shared,origin+'/shared-office.html#'+link.token);
      await manager.close();
      const editor=kind==='document'?guest.getByRole('textbox',{name:'文档正文'}):guest.getByRole('grid',{name:'工作表单元格'});
      await guest.goto(shared);
      await guest.getByLabel('分享密码').fill('incorrect');
      await guest.getByRole('button',{name:'打开文件'}).click();
      await guest.getByText('分享密码不正确，请重试。').waitFor();
      await guest.getByLabel('分享密码').fill(password);
      await guest.getByRole('button',{name:'打开文件'}).click();
      await editor.waitFor();
      if(kind==='document')assert.equal(await editor.isEditable(),false);
      await guest.getByRole('button',{name:'登录后编辑'}).click();
      const admin = await (await send('/api/v1/auth/login','POST',{username:'admin',password:'admin123'})).json();
      const externalUser={username:'link-reader',display_name:'外部用户',email:'link-reader@example.test',password:'outside123',company_role:'member'};
      assert.ok((await send('/api/v1/users','POST',externalUser,admin)).ok);
      await guest.locator('#loginForm [name=username]').fill(externalUser.username);
      await guest.locator('#loginForm [name=password]').fill(externalUser.password);
      await guest.locator('#loginForm [type=submit]').click();
      await guest.waitForURL(shared);
      await guest.getByLabel('分享密码').fill(password);
      await guest.getByRole('button',{name:'打开文件'}).click();
      await editor.waitFor();
      if(kind==='document')assert.equal(await editor.isEditable(),true);
      const saved=guest.waitForResponse(res=>res.url().endsWith('/api/v1/shared-sheets/editor') && res.request().method()==='PUT');
      const value='外部用户通过链接编辑';
      if(kind==='document') await editor.fill(value);
      else {
        await editor.locator('[data-address=A1]').dblclick();
        const cell=guest.getByRole('textbox',{name:'编辑 A1',exact:true});
        await cell.fill(value);
        await cell.press('Enter');
      }
      await guest.keyboard.press('Control+s');
      assert.ok((await saved).ok());
      assert.ok(JSON.stringify((await (await send(path+'/editor','GET',undefined,owner)).json()).content).includes(value));
      const reader=await (await send(linkPath,'PUT',{role:'reader',password:''},owner)).json();
      assert.equal(reader.token,link.token);
      await guest.reload();
      await editor.waitFor();
      if(kind==='document')assert.equal(await editor.isEditable(),false);
      assert.ok((await send(linkPath,'PUT',{role:'off'},owner)).ok);
      const revoked=await guest.request.get(origin+'/api/v1/shared-sheets/editor',{headers:{'X-Document-Link':link.token}});
      assert.equal(revoked.status(),404);
      assert.equal((await send(path+'/editor','GET',undefined,peer)).status,404);
      assert.deepEqual(guestMemberRequests,[],'guest views must not fetch project contacts, including after signing in to edit');
      console.log('PASS '+kind+' invited access, public reading, sign-in for editing, password and revocation.');
    } finally {await browser.close();}
  });
}

module.exports = {verifySharedFile};
if (require.main === module) verifySharedFile('document').catch(error=>{console.error(error);process.exitCode=1;});
