const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {withIsolatedApp} = require('./isolated-app.cjs');
const {chromium} = require('playwright');
const JSZip = require('jszip');
const XLSX = require('../vendor/xlsx.full.min.js');

async function createFile(page, kind, name) {
  await page.locator('#documentCreateButton').click();
  await page.locator('[data-document-create-kind="' + kind + '"]').click();
  const dialog = page.getByRole('dialog', {name:kind === 'document' ? '新建文档' : '新建电子表格'});
  await dialog.getByRole('textbox').fill(name);
  const created = page.waitForResponse(r => r.url().endsWith('/documents/create') && r.request().method() === 'POST');
  await dialog.getByRole('button', {name:'创建', exact:true}).click();
  const response = await created;
  assert.equal(response.status(), 201, await response.text());
  return (await response.json()).attachment;
}

async function afterSave(page, edit) {
  const completion = page.waitForResponse(r => r.url().endsWith('/editor') && r.request().method() === 'PUT');
  await edit();
  const response = await completion;
  assert.equal(response.status(), 200, await response.text());
  assert.ok((await response.json()).revision, '保存应返回已持久化的版本');
}

async function testEditors(origin, temp) {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  try {
    const context = await browser.newContext();
    const loginResponse = await context.request.post(origin + '/api/v1/auth/login', {data:{username:'alice',password:'alice123'}});
    const {token,user} = await loginResponse.json();
    assert.ok(token);
    await context.addInitScript(({token,user}) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
    }, {token,user});
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const getFile = async url => {
      const r = await context.request.get(origin + url, {headers:{Authorization:'Bearer ' + token}});
      assert.equal(r.status(), 200);
      return r.body();
    };
    const openDocuments = async () => {
      await page.goto(origin);
      await page.locator('.rail-item[data-view="documents"]').click();
    };
    async function shareURL(attachment) {
      await page.locator('#documentOfficeEditor').getByRole('button', {name:'分享',exact:true}).click();
      const sharing = page.locator('dialog.document-collaborators');
      const link = await sharing.locator('input[aria-label="分享链接"]').inputValue();
      assert.equal(link, origin + '/?documentProject=1&document=' + attachment.id + '&openFile=1');
      await page.keyboard.press('Escape');
      return link;
    }
    await openDocuments();
    await page.locator('#documentCreateButton').click();
    const menu = page.locator('#documentCreateMenu');
    assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['文档', '电子表格', '文件夹']);
    await menu.getByRole('menuitem', {name:'文件夹', exact:true}).click();
    await page.getByRole('dialog', {name:'新建文件夹'}).getByRole('button', {name:'取消'}).click();
    await Promise.all([page.waitForEvent('filechooser'), page.locator('#documentUploadButton').click()]);
    const word = await createFile(page, 'document', '会议纪要');
    const editor = page.getByRole('textbox', {name:'文档正文'});
    await afterSave(page, () => editor.fill('内网协作纪要'));
    const wordPath = '/api/v1/attachments/' + word.id + '/download';
    let archive = await JSZip.loadAsync(await getFile(wordPath));
    assert.match(await archive.file('word/document.xml').async('string'), /内网协作纪要/);
    await page.getByRole('button', {name:'更多', exact:true}).click();
    await page.getByRole('menuitem', {name:'历史记录', exact:true}).click();
    const history = page.getByRole('dialog', {name:'历史版本'});
    const downloadEvent = page.waitForEvent('download');
    await history.getByRole('button', {name:'下载', exact:true}).first().click();
    const originalPath = path.join(temp, 'original.docx');
    await (await downloadEvent).saveAs(originalPath);
    archive = await JSZip.loadAsync(await fs.readFile(originalPath));
    assert.doesNotMatch(await archive.file('word/document.xml').async('string'), /内网协作纪要/);
    await history.getByRole('button', {name:'关闭'}).click();
    await page.getByRole('button', {name:'返回文档列表'}).click();
    await page.locator('[data-document-download="' + word.id + '"]:visible').first().click();
    assert.equal(await editor.innerText(), '内网协作纪要');
    const membership = await context.request.post(origin + '/api/v1/projects/1/members', {
      headers:{Authorization:'Bearer ' + token},data:{user_id:3,role:'developer'}
    });
    assert.ok(membership.ok(), await membership.text());
    const colleague = await browser.newContext();
    const signIn = await colleague.request.post(origin + '/api/v1/auth/login', {data:{username:'bob',password:'bob123'}});
    await colleague.addInitScript(({token,user}) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
    }, await signIn.json());
    const peer = await colleague.newPage();
    const link = await shareURL(word);
    await peer.goto(link);
    await peer.getByText('文件不存在或无访问权限',{exact:true}).waitFor();
    const peerEditor = peer.getByRole('textbox', {name:'文档正文'});
    assert.equal(await peerEditor.count(),0);
    const grantAccess = async (role,initial=false) => {
      await page.locator('#documentOfficeEditor').getByRole('button', {name:'分享',exact:true}).click();
      const sharing = page.locator('dialog.document-collaborators');
      const write = page.waitForResponse(r => r.url().endsWith('/collaborators') && r.request().method() === 'PATCH');
      if (initial) {
        await sharing.getByRole('searchbox').fill('bob');
        await sharing.locator('[data-candidates]').getByRole('option', {name:/bob/i}).click();
        await sharing.locator('[data-invite-role]').click();
        await sharing.locator('.share-invite-role-menu').getByRole('menuitemradio', {name:role === 'reader' ? '可阅读' : '可编辑'}).click();
        await sharing.getByRole('button', {name:'发送',exact:true}).click();
      } else {
        await sharing.getByRole('button',{name:'管理协作者'}).click();
        await sharing.locator('.share-member-row').filter({hasText:/bob/i}).getByRole('button').click();
        if (role==='remove') await sharing.getByRole('menuitem',{name:'移除',exact:true}).click();
        else await sharing.getByRole('menuitemradio',{name:'可编辑'}).click();
      }
      assert.equal((await write).status(), 200);
      if (!initial) await sharing.getByRole('button',{name:'返回分享'}).click();
      await sharing.getByRole('button', {name:'关闭'}).press('Enter');
    };
    await grantAccess('reader',true);
    await peer.reload();
    await peerEditor.waitFor();
    assert.equal(await peerEditor.isEditable(), false);
    await grantAccess('editor');
    await peer.waitForFunction(()=>document.querySelector('[data-word-editor]')?.contentEditable==='true');
    await afterSave(peer, async () => {
      await peerEditor.fill('两人共同完成的纪要');
      await peerEditor.press('Control+s');
    });
    await page.waitForFunction(() => document.querySelector('[data-word-editor]')?.textContent === '两人共同完成的纪要');
    await grantAccess('remove');
    await peerEditor.waitFor({state:'detached'});
    await colleague.close();
    await page.getByRole('button', {name:'返回文档列表'}).click();
    const documentPath = '/api/v1/projects/1/documents';
    const recent = JSON.parse(await getFile(documentPath)).documents.find(item => item.id === word.id);
    assert.ok(Date.parse(recent.updated_at) >= Date.parse(recent.created_at));
    await page.locator('[data-document-download="' + word.id + '"]:visible').first().click({button:'right'});
    await page.getByRole('menuitem', {name:'历史版本'}).click();
    await history.getByRole('button', {name:'恢复',exact:true}).first().click();
    const restored = page.waitForResponse(r => r.url().endsWith('/restore') && r.request().method() === 'POST');
    await page.getByRole('button', {name:'恢复版本',exact:true}).click();
    assert.equal((await restored).status(), 200);
    archive = await JSZip.loadAsync(await getFile(wordPath));
    assert.match(await archive.file('word/document.xml').async('string'), /内网协作纪要/);

    const sheet = await createFile(page, 'spreadsheet', '预算');
    const cell = page.locator('[data-address="A1"]');
    await cell.dblclick();
    const input = page.getByRole('textbox', {name:'编辑 A1', exact:true});
    await input.fill('42');
    await afterSave(page, () => input.press('Enter'));
    const versionsPath=documentPath+'/'+sheet.id+'/versions';
    const firstSheetSave=JSON.parse(await getFile(versionsPath));
    assert.deepEqual(firstSheetSave.changes,[{sheet_id:'sheet-1',sheet:'Sheet1',text:'编辑工作表内容或设置'}]);
    assert.equal(firstSheetSave.versions[0].changes,null);
    await cell.click();
    await page.getByRole('button',{name:'加粗',exact:true}).click();
    await page.locator('[data-address="B2"]').click();
    await page.getByRole('button',{name:'插入',exact:true}).click();
    await page.getByRole('menu',{name:'插入',exact:true}).getByRole('menuitem',{name:'下拉列表',exact:true}).click();
    const choices = page.getByRole('dialog',{name:'设置下拉列表'});
    await choices.getByRole('textbox',{name:'选项 1',exact:true}).fill('待确认，通过');
    await afterSave(page,()=>choices.getByRole('button',{name:'应用'}).click());
    const instructions=page.locator('[data-address="C3"]');
    await instructions.dblclick();
    const multi=page.getByRole('textbox',{name:'编辑 C3',exact:true});
    await afterSave(page,async()=>{
      await multi.fill('1. 进入画质设置');await multi.press('End');await multi.press('Alt+Enter');
      await page.keyboard.insertText('2. 确认画面');
    });
    assert.equal(await multi.inputValue(),'1. 进入画质设置\n2. 确认画面');
    // Cancel after an autosaved draft and then save the final two-line value.
    await afterSave(page,()=>multi.press('Escape'));
    await instructions.dblclick();
    assert.equal(await multi.inputValue(),'');
    await afterSave(page,async()=>{await multi.fill('第一步\n第二步');await multi.press('Enter');});
    const sheetFile = await getFile('/api/v1/attachments/' + sheet.id + '/download');
    const workbook = XLSX.read(sheetFile);
    assert.equal(workbook.Sheets[workbook.SheetNames[0]].A1.v, 42);
    assert.equal(workbook.Sheets[workbook.SheetNames[0]].C3.v,'第一步\n第二步');
    const sheetArchive = await JSZip.loadAsync(sheetFile);
    assert.match(await sheetArchive.file('xl/worksheets/sheet1.xml').async('string'),/待确认,通过/);
    const workbookLink = await shareURL(sheet);
    await page.getByRole('button', {name:'关闭文件'}).click();
    await page.goto(workbookLink);
    await cell.waitFor();
    assert.equal(await cell.innerText(), '42');
    await instructions.dblclick();
    assert.equal(await multi.inputValue(),'第一步\n第二步');
    await multi.press('Escape');
    assert.equal(await cell.evaluate(n=>getComputedStyle(n).fontWeight),'700');
    assert.equal(await page.getByLabel('选择 B2 的值').locator('option').count(),3);

    const editorPath='**/api/v1/projects/1/documents/'+sheet.id+'/editor';
    const attempts=[];
    await page.route(editorPath,async route=>{
      if(route.request().method()!=='PUT') return route.continue();
      attempts.push(route.request().postDataJSON().revision);
      if(attempts.length===1) return route.fulfill({status:503,headers:{'Retry-After':'1'},
        json:{error:'用户信息暂时无法读取，请稍后重试'}});
      await route.continue();
    });
    const unavailable=page.waitForResponse(r=>r.url().endsWith('/editor') && r.status()===503);
    await page.getByRole('button',{name:'新建工作表',exact:true}).click();
    await unavailable;
    await cell.dblclick();
    await page.getByRole('textbox',{name:'编辑 A1',exact:true}).fill('新表保存验证');
    await page.getByRole('button',{name:'关闭文件'}).click();
    await page.locator('#documentOfficeEditor').waitFor({state:'detached'});
    assert.equal(attempts[0],attempts[1]);
    await page.unroute(editorPath);
    const savedBook=XLSX.read(await getFile('/api/v1/attachments/'+sheet.id+'/download'));
    assert.equal(savedBook.SheetNames.length,2);
    assert.equal(savedBook.Sheets.Sheet2.A1.v,'新表保存验证');
    const sheetVersions=JSON.parse(await getFile(versionsPath));
    const allChanges=[sheetVersions,...sheetVersions.versions].flatMap(version=>version.changes || []);
    assert.equal(allChanges.filter(change=>change.sheet==='Sheet2' && change.text==='新建工作表').length,1);
    assert.equal(savedBook.Sheets[savedBook.SheetNames[0]].A1.v,42);
    await page.locator('[data-document-download="'+sheet.id+'"]:visible').first().click();
    await page.getByRole('tab',{name:'Sheet2',exact:true}).click();
    assert.equal(await cell.innerText(),'新表保存验证');

    const rich = await page.evaluate(async () => {
      const {exportDocumentDocx} = await import('/document-docx-export.js');
      const html = '<h1 data-block-id="title">会议</h1><p><strong>正文</strong> <a href="https://example.invalid/">链接</a></p>' +
        '<ol><li>事项</li></ol><table><tr><td>预算</td></tr></table><p><img alt="图" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=="></p>';
      const blob = await exportDocumentDocx({html,comments:[{blockId:'title',author:'测试',text:'请确认'}]});
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    archive = await JSZip.loadAsync(Buffer.from(rich));
    const xml = await archive.file('word/document.xml').async('string');
    for (const tag of ['Heading1','w:b','w:hyperlink','w:numPr','w:tbl','w:drawing','w:commentRangeStart']) assert.ok(xml.includes(tag),tag);
    assert.match(await archive.file('word/comments.xml').async('string'), /请确认/);
    assert.deepEqual(pageErrors, []);
    console.log('PASS real Go server and browser: create, autosave, original download, shared document and spreadsheet links, two-account sharing, revocation, XLSX values, DOCX rich text and comments');
  } finally { await browser.close(); }
}

withIsolatedApp(testEditors).catch(error => { console.error(error); process.exitCode = 1; });
