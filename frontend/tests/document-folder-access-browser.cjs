const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function account(browser, origin, username) {
  const context = await browser.newContext();
  const response = await context.request.post(origin+'/api/v1/auth/login',
    {data:{username,password:username+'123'}});
  const session = await response.json();
  assert.ok(session.token);
  await context.addInitScript(({token,user})=>{
    localStorage.setItem('token',token);
    localStorage.setItem('user',JSON.stringify(user));
    localStorage.setItem('activeView','documents');
    localStorage.setItem('activeProjectId','1');
  },session);
  return {context, page:await context.newPage(), headers:{Authorization:'Bearer '+session.token}};
}

async function checkFolderCreation(origin, owner, reader) {
  const folderPath='project/传奇-M';
  const page=owner.page;
  await page.locator('[data-document-folder="project"]').hover();
  await page.locator('[data-document-folder-add="project"]').click();
  const dialog=page.getByRole('dialog',{name:'新建文件夹'});
  const name=dialog.getByLabel('名称',{exact:true}),description=dialog.getByLabel('描述',{exact:true});
  const submit=dialog.getByRole('button',{name:'创建',exact:true});
  await name.fill('传奇-M');
  await description.fill('QA内部使用');
  const endpoint='**/api/v1/projects/1/documents/folders';
  await page.route(endpoint,route=>route.fulfill({status:404,json:{error:'document route not found'}}),{times:1});
  await submit.click();
  await dialog.getByRole('alert').waitFor();
  assert.match(await dialog.getByRole('alert').innerText(),/更新后端服务后重试/);
  assert.equal(await name.inputValue(),'传奇-M');
  assert.equal(await description.inputValue(),'QA内部使用');
  const existing=dialog.getByRole('button',{name:'打开已有文件夹'});
  assert.equal(await existing.count(),0);
  await page.route(endpoint,route=>route.fulfill({status:409,json:{error:'duplicate'}}),{times:1});
  await submit.click();
  await dialog.getByText('此文件夹名称暂不可用，请更换名称。').waitFor();
  assert.equal(await existing.count(),0);
  const row=page.locator('tr[data-document-path="'+folderPath+'"]');
  assert.equal(await row.count(),0);
  const retried=page.waitForResponse(response=>response.request().method()==='POST' && response.url().endsWith('/documents/folders'));
  await submit.click();
  assert.equal((await (await retried).json()).path,folderPath);
  await row.waitFor();
  await page.reload();
  await row.waitFor();

  const endpointURL=origin+'/api/v1/projects/1/documents?library=1';
  const folders=async account=>{
    const response=await account.context.request.get(endpointURL,{headers:account.headers});
    assert.equal(response.status(),200,await response.text());
    return (await response.json()).folders;
  };
  const created=(await folders(owner)).filter(folder=>folder.path===folderPath);
  assert.equal(created.length,1);
  assert.equal(created[0].description,'QA内部使用');
  assert.ok(created[0].access.can_manage && created[0].access.can_delete);
  assert.equal((await folders(reader)).some(folder=>folder.path===folderPath),false);

  await page.locator('[data-document-folder="project"]').hover();
  await page.locator('[data-document-folder-add="project"]').click();
  await name.fill('传奇-M');
  await description.fill('重复提交测试');
  await submit.click();
  await dialog.getByRole('alert').waitFor();
  assert.match(await dialog.getByRole('alert').innerText(),/当前目录已有同名文件夹/);
  assert.equal(await description.inputValue(),'重复提交测试');
  assert.equal((await folders(owner)).filter(folder=>folder.path===folderPath).length,1);
  await dialog.getByRole('button',{name:'打开已有文件夹'}).click();
  assert.equal(await page.locator('#documentFolderTitle').innerText(),'传奇-M');
  await page.locator('[data-document-folder="project"]').click();

  const otherPage=reader.page;
  await otherPage.goto(origin);
  await otherPage.locator('.rail-item[data-view="documents"]').click();
  await otherPage.locator('[data-document-folder="project"]').hover();
  await otherPage.locator('[data-document-folder-add="project"]').click();
  const otherDialog=otherPage.getByRole('dialog',{name:'新建文件夹'});
  await otherDialog.getByLabel('名称',{exact:true}).fill('传奇-M');
  await otherDialog.getByLabel('描述',{exact:true}).fill('第二个账号的目录');
  await otherDialog.getByRole('button',{name:'创建',exact:true}).click();
  const otherRow=otherPage.locator('tr[data-document-path="'+folderPath+'"]');
  await otherRow.waitFor();
  await otherPage.reload();
  await otherRow.waitFor();
  const otherFolder=(await folders(reader)).find(folder=>folder.path===folderPath);
  assert.equal(otherFolder.description,'第二个账号的目录');
  assert.notEqual(otherFolder.id,created[0].id);
  const acl=origin+'/api/v1/projects/1/documents/folders/collaborators?folder='+encodeURIComponent(folderPath);
  const grant=async role=>{
    const response=await owner.context.request.patch(acl,{headers:owner.headers,data:{user_id:3,role}});
    assert.ok(response.ok(),await response.text());
  };
  await grant('reader');
  await otherPage.reload();
  await otherRow.waitFor();
  await otherPage.locator('[data-document-folder="shared"]').click();
  const sharedPath='shared/@'+created[0].id+'/传奇-M';
  await otherPage.locator('tr[data-document-path="'+sharedPath+'"]').waitFor();
  const visible=await folders(reader);
  assert.equal(visible.find(folder=>folder.path===sharedPath).description,'QA内部使用');
  assert.equal(visible.find(folder=>folder.path===folderPath).id,otherFolder.id);
  await grant('remove');
}

async function checkRootPrivacy(origin, owner, reader, open) {
  const endpoint = origin+'/api/v1/projects/1/documents';
  const create = async (account,name) => {
    const response = await account.context.request.post(endpoint+'/create',{
      headers:account.headers,data:{kind:'document',name,folder:'project'}
    });
    assert.equal(response.status(),201,await response.text());
    return (await response.json()).attachment.id;
  };
  const id = await create(owner,'私有根文档.docx');
  const own = await create(reader,'自己的根文档.docx');
  const row = fileID => reader.page.locator('tr[data-document-id="'+fileID+'"]');
  const root = () => reader.page.locator('[data-document-folder="project"]').click();
  const shared = () => reader.page.locator('[data-document-folder="shared"]').click();
  const grant = async role => {
    const result = await owner.context.request.patch(endpoint+'/'+id+'/collaborators',{
      headers:owner.headers,data:{user_id:3,role}
    });
    assert.equal(result.status(),200,await result.text());
  };
  const route = '**/api/v1/projects/1/documents?library=1';
  let mixedResponseLoaded = false;
  await reader.page.route(route, async interception => {
    const response = await interception.fetch();
    const library = await response.json();
    library.documents.push(
      {id:90001,file_name:'无权限字段的文件.docx',document_path:'project',uploaded_by:2},
      {id:90002,file_name:'没有阅读权限的文件.docx',document_path:'project',uploaded_by:2,access:{can_read:false}}
    );
    library.folders.push(
      {id:90003,path:'project/无权限记录目录',created_by:2},
      {id:90004,path:'project/无阅读权目录',created_by:2,access:{can_read:false}}
    );
    mixedResponseLoaded = true;
    await interception.fulfill({response,json:library});
  });
  await open(reader.page);
  await root();
  await row(own).waitFor();
  assert.ok(mixedResponseLoaded,'expected the browser to receive the mixed-permission response');
  assert.equal(await row(90001).count(),0);
  assert.equal(await row(90002).count(),0);
  assert.equal(await reader.page.locator('[data-document-path="project/无权限记录目录"],[data-document-path="project/无阅读权目录"]').count(),0);
  assert.equal(await row(id).count(),0);
  await reader.page.unroute(route);
  await grant('reader');
  await open(reader.page);
  await root();
  await row(own).waitFor();
  assert.equal(await row(id).count(),0);
  await shared();
  await row(id).waitFor();
  await grant('remove');
  await open(reader.page);
  await root();
  await row(own).waitFor();
  await shared();
  assert.equal(await row(id).count(),0);
}

async function run(origin) {
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});
  try {
    const owner=await account(browser,origin,'alice'), reader=await account(browser,origin,'bob');
    const base=origin+'/api/v1/projects/1';
    const enrolled=await owner.context.request.post(base+'/members',{headers:owner.headers,data:{user_id:3,role:'developer'}});
    assert.ok(enrolled.ok(),await enrolled.text());
    const open=async page=>{
      await page.goto(origin);
      await page.locator('.rail-item[data-view="documents"]').click();
      await page.locator('#documentContentList table').waitFor();
    };
    await open(owner.page);
    await checkFolderCreation(origin,owner,reader);
    await owner.page.locator('[data-document-folder="project"]').hover();
    await owner.page.locator('[data-document-folder-add="project"]').click();
    const creation=owner.page.getByRole('dialog',{name:'新建文件夹'});
    await creation.getByLabel('名称',{exact:true}).fill('权限验收');
    await creation.getByRole('button',{name:'创建',exact:true}).click();
    const folderRow=owner.page.locator('tr[data-document-path="project/权限验收"]');
    await folderRow.waitFor();
    const file=async name=>{
      const result=await owner.context.request.post(base+'/documents/create',{
        headers:owner.headers,data:{name:name+'.docx',kind:'document',folder:'project/权限验收'}});
      assert.equal(result.status(),201,await result.text());return (await result.json()).attachment.id;
    };
    const only=await file('单独授予'),other=await file('同目录文件');
    const share=async(row,page)=>{await row.getByRole('button',{name:'分享',exact:true}).click();return page.locator('dialog.document-collaborators');};
    const invite=async(dialog,role)=>{
      await dialog.getByRole('searchbox').fill('bob');
      await dialog.getByRole('option',{name:/bob/i}).click();
      await dialog.locator('[data-invite-role]').click();
      const labels={reader:'可阅读',editor:'可编辑',manager:'可管理'};
      await dialog.getByRole('menuitemradio',{name:labels[role],exact:true}).click();
      await dialog.getByRole('button',{name:'发送',exact:true}).click();
      await dialog.getByText('已添加协作者').waitFor();
    };
    const listing=async()=>{
      const response=await reader.context.request.get(base+'/documents?library=1',{headers:reader.headers});
      return response.json();
    };
    assert.equal((await listing()).folders.some(f=>f.path.includes('权限验收')),false);
    await open(owner.page);
    await folderRow.getByRole('button',{name:'权限验收',exact:true}).click();
    const fileRow=owner.page.locator('[data-document-id="'+only+'"]');
    const dialog=await share(fileRow,owner.page);await invite(dialog,'reader');
    await owner.page.keyboard.press('Escape');
    await open(reader.page);
    await reader.page.locator('[data-document-folder="shared"]').click();
    const row=reader.page.locator('[data-document-id="'+only+'"]');await row.waitFor();
    assert.equal(await row.getByRole('button',{name:'删除',exact:true}).count(),0);
    assert.equal(await row.getByRole('button',{name:'更新',exact:true}).count(),0);
    assert.equal(await reader.page.locator('[data-document-id="'+other+'"]').count(),0);
    assert.equal(await reader.page.locator('[data-folder-select="project/权限验收"]').count(),0);
    await owner.page.locator('[data-document-folder="project"]').click();
    const folderDialog=await share(folderRow,owner.page);await invite(folderDialog,'editor');
    const deleteGrant=await owner.context.request.patch(base+'/documents/folders/collaborators?folder='+encodeURIComponent('project/权限验收'),{
      headers:owner.headers,data:{user_id:3,role:'editor',can_delete:true},
    });
    assert.ok(deleteGrant.ok(),await deleteGrant.text());
    const link=await folderDialog.getByLabel('分享链接',{exact:true}).inputValue();
    assert.match(link,/documentFolderId=/);
    await reader.page.goto(link);
    await reader.page.locator('[data-document-id="'+other+'"]').waitFor();
    assert.ok(await row.getByRole('button',{name:'更新',exact:true}).isVisible());
    assert.ok(await row.getByRole('button',{name:'删除',exact:true}).isVisible());
    await folderDialog.getByRole('button',{name:'管理协作者'}).click();
    assert.equal(await folderDialog.locator('.share-members-caption').innerText(),'所有可访问此文件夹的用户');
    const folderOwner=folderDialog.locator('.share-member-row').filter({has:owner.page.locator('.share-owner-badge')});
    assert.equal(await folderOwner.locator('.share-owner-badge').innerText(),'所有者');
    assert.ok(await folderOwner.getByText('可管理',{exact:true}).isVisible());
    assert.ok(await folderDialog.getByRole('button',{name:'添加协作者'}).isVisible());
    await folderDialog.locator('.share-member-row').filter({hasText:/bob/i}).getByRole('button').click();
    await folderDialog.getByRole('menuitem',{name:'移除',exact:true}).click();
    await folderDialog.getByText('已更新协作者权限').waitFor();
    await reader.page.reload();
    await reader.page.getByText('文件夹不存在或无访问权限',{exact:true}).waitFor();
    await reader.page.locator('[data-document-folder="shared"]').click();
    await row.waitFor();
    assert.equal(await row.getByRole('button',{name:'删除',exact:true}).count(),0);
    assert.equal(await reader.page.locator('[data-document-id="'+other+'"]').count(),0);
    await owner.page.keyboard.press('Escape');
    await owner.page.keyboard.press('Escape');
    await folderRow.getByRole('button',{name:'权限验收',exact:true}).click();
    const treeFolder=owner.page.locator('[data-folder-select="project/权限验收"]').locator('..');
    await treeFolder.hover();
    await treeFolder.getByRole('button',{name:'文件夹更多操作'}).click();
    await owner.page.locator('#documentFolderMenu').getByRole('menuitem',{name:'新建',exact:true}).click();
    await owner.page.locator('#documentFolderMenu').getByRole('menuitem',{name:'子文件夹',exact:true}).click();
    await creation.getByLabel('名称',{exact:true}).fill('单独授权的子目录');
    await creation.getByRole('button',{name:'创建',exact:true}).click();
    const subRow=owner.page.locator('tr[data-document-path="project/权限验收/单独授权的子目录"]');
    const subDialog=await share(subRow,owner.page);
    await invite(subDialog,'manager');
    await reader.page.goto(await subDialog.getByLabel('分享链接',{exact:true}).inputValue());
    await reader.page.waitForFunction(()=>document.querySelector('#documentFolderTitle')?.textContent==='单独授权的子目录');
    const granted=await listing();
    const sharedFolders=granted.folders.filter(folder=>folder.path.startsWith('shared/'));
    assert.equal(sharedFolders.length,1);
    assert.match(sharedFolders[0].path,/^shared\/@\d+\/单独授权的子目录$/);
    assert.ok(sharedFolders[0].access.can_manage && !sharedFolders[0].access.can_delete);
    await reader.page.locator('[data-document-folder="shared"]').click();
    const nested=reader.page.locator('[data-document-open-folder]').filter({hasText:'单独授权的子目录'}).locator('xpath=ancestor::tr[1]');
    assert.equal(await nested.getByRole('button',{name:'删除',exact:true}).count(),0);
    await share(nested,reader.page);
    await reader.page.locator('dialog.document-collaborators [data-manage]').click();
    const self=reader.page.locator('[data-list] .share-member-row').filter({hasText:/bob/i});
    assert.ok(await self.getByText('可管理',{exact:true}).isVisible());
    assert.equal(await self.getByRole('button').count(),0);
    await checkRootPrivacy(origin,owner,reader,open);
    console.log('PASS two-account UI: private folders, folder inheritance, root file grant/revocation and hidden rows without explicit read access');
  } finally {await browser.close();}
}
withIsolatedApp(run).catch(error=>{console.error(error);process.exitCode=1;});
