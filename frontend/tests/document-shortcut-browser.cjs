const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');
const JSZip = require('jszip');
const XLSX = require('../vendor/xlsx.full.min.js');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function documentBytes() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>飞书原文内容</w:t></w:r></w:p></w:body></w:document>');
  return zip.generateAsync({type:'nodebuffer'});
}

async function testShortcuts(origin) {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome', headless:true});
  try {
    const context = await browser.newContext({serviceWorkers:'block'});
    const external = [];
    await context.route(/^https?:\/\//, route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      external.push(url.hostname);
      return route.abort();
    });
    const login = await context.request.post(origin + '/api/v1/auth/login', {data:{username:'alice',password:'alice123'}});
    assert.ok(login.ok());
    const session = await login.json();
    await context.addInitScript(({token,user}) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
    }, session);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const documents = page.locator('.rail-item[data-view="documents"]');
    const preview = page.locator('#documentShortcutPreview');
    const target = 'https://example.org/page?x=1#chapter';
    const content = (url, encoding = 'utf8') => Buffer.from(
      (encoding === 'utf16le' ? '\ufeff' : '') + '[InternetShortcut]\r\nURL=' + url + '\r\n', encoding);
    async function submit(name, buffer) {
      const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#documentUploadButton').click()]);
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/documents')),
        picker.setFiles({name, mimeType:'application/internet-shortcut', buffer}),
      ]);
      return response;
    }
    async function upload(name, buffer, storedName = name) {
      const response = await submit(name, buffer);
      assert.equal(response.status(), 201, await response.text());
      const {attachment} = await response.json();
      assert.equal(attachment.file_name, storedName);
      const row = page.locator('[data-document-download="' + attachment.id + '"]');
      await row.waitFor();
      return {row, tree:page.locator('[data-document-tree-file="' + attachment.id + '"]')};
    }
    async function checkLink(button, href, type) {
      await button.click();
      const link = preview.locator('a[target="_blank"]');
      await link.waitFor();
      assert.equal(await link.innerText(), '打开网页');
      assert.equal(await link.getAttribute('href'), href);
      assert.match(await link.getAttribute('rel'), /\bnoopener\b/);
      assert.match(await link.getAttribute('rel'), /\bnoreferrer\b/);
      assert.ok((await preview.getByRole('status').innerText()).includes(type + ' · ' + new URL(href).hostname));
      assert.equal(await preview.getByLabel('链接地址').inputValue(), href);
    }
    await page.goto(origin);
    await documents.click();
    const {row,tree} = await upload('版本更新内容.url', content(target));
    const root = page.locator('[data-folder-expand="project"]');
    if (await root.getAttribute('aria-expanded') !== 'true') await root.click();
    for (const button of [row,tree]) {
      await button.waitFor();
      assert.equal(await button.locator('span').first().innerText(), '版本更新内容');
      assert.ok(await button.locator('[data-file-kind="link"]').isVisible());
    }
    await checkLink(row, target, '外部网页');
    const [download] = await Promise.all([page.waitForEvent('download'), preview.locator('[data-preview-download]').click()]);
    // Windows Chrome can substitute .download for Internet Shortcut files.
    assert.match(download.suggestedFilename(), /^版本更新内容\.(url|download)$/);
    assert.deepEqual(await fs.readFile(await download.path()), content(target));
    await page.reload();
    await documents.click();
    await checkLink(tree, target, '外部网页');
    await page.keyboard.press('Escape');
    await preview.waitFor({state:'hidden'});

    const invalid = await upload('无效链接.url', content('javascript:window.shortcutExecuted=true'));
    await invalid.row.click();
    await preview.getByRole('status').filter({hasText:'链接无效'}).waitFor();
    assert.equal(await preview.locator('a[href]').count(), 0);
    assert.equal(await page.evaluate(() => window.shortcutExecuted), undefined);
    await page.keyboard.press('Escape');
    await preview.waitFor({state:'hidden'});

    const documentURL = 'https://example.feishu.cn/docx/TestDemo';
    const denied = await submit('无授权.url', content(documentURL));
    assert.ok([403,409].includes(denied.status()), await denied.text());
    const reason = (await denied.json()).error;
    const report = page.locator('dialog.mac-sheet-dialog--feishu-import[open]');
    await report.locator('summary').filter({hasText:reason}).waitFor();
    assert.match(await report.innerText(), /只保存网址.*不含文档/);
    await report.locator('summary').click();
    assert.equal(await report.locator('li').innerText(), '无授权.url');
    const [officePicker] = await Promise.all([page.waitForEvent('filechooser'),
      report.getByRole('button', {name:'选择 Word 或 Excel 文件'}).click()]);
    assert.equal(await officePicker.element().getAttribute('accept'), '.docx,.xlsx');
    await officePicker.setFiles([]);
    await report.waitFor({state:'hidden'});
    assert.equal(await page.locator('[data-document-name="无授权.url"]').count(), 0);
    await page.route('**/documents?folder=*', route => route.fulfill({
      status:201,json:{attachment:{id:9111,file_name:'旧服务.url'}},
    }), {times:1});
    await submit('旧服务.url', content(documentURL));
    const outdated = page.locator('[data-app-toast][data-tone="error"]').filter({hasText:'后端尚未更新'});
    await outdated.waitFor();
    assert.match(await outdated.innerText(), /仅保存了快捷方式.*重启.*无需重新上传/);

    // Simulate only the cloud export. The isolated app persists the returned
    // Office bytes and handles the actual editor reads, saves and reloads.
    async function saveOffice(name, buffer) {
      const response = await context.request.post(origin + '/api/v1/projects/1/documents?folder=project', {
        headers:{Authorization:'Bearer ' + session.token}, multipart:{file:{name,buffer:Buffer.from(buffer),mimeType:'application/octet-stream'}},
      });
      assert.equal(response.status(), 201, await response.text());
      return (await response.json()).attachment;
    }
    async function editAndSave(edit) {
      const persisted = page.waitForResponse(r => r.url().endsWith('/editor') && r.request().method() === 'PUT');
      await edit();
      const response = await persisted;
      assert.ok(response.ok(), await response.text());
    }
    await page.route('**/documents?folder=*', async route => {
      assert.match(route.request().postDataBuffer().toString(), /feishu\.cn\/docx\//);
      const attachment = await saveOffice('需求.docx', await documentBytes());
      await route.fulfill({status:201,json:{attachment,imported_from:'feishu'}});
    }, {times:1});
    const word = await upload('需求.url', content(documentURL), '需求.docx');
    const editor = page.getByRole('textbox', {name:'文档正文'});
    assert.equal(await editor.innerText(), '飞书原文内容');
    assert.equal(await editor.isEditable(), true);
    await editAndSave(() => editor.fill('本地编辑的正文'));
    await page.getByRole('button', {name:'返回文档列表'}).click();
    await word.row.click();
    assert.equal(await editor.innerText(), '本地编辑的正文');
    await page.route('**/documents/*/versions', async route => {
      const response = await route.fetch();
      const json = await response.json();
      json.versions.push({id:90001,file_name:'需求.url',archived_at:new Date().toISOString()});
      await route.fulfill({response,json});
    }, {times:1});
    await page.getByRole('button', {name:'更多', exact:true}).click();
    await page.getByRole('menuitem', {name:'历史记录', exact:true}).click();
    const history = page.getByRole('dialog', {name:'历史版本'});
    const original = history.locator('li').filter({hasText:'原始快捷方式'});
    await original.getByRole('button', {name:'下载'}).waitFor();
    assert.equal(await original.getByRole('button', {name:'恢复'}).count(), 0);
    await history.getByRole('button', {name:'关闭'}).click();
    await page.getByRole('button', {name:'返回文档列表'}).click();

    // An uploader can also replace an existing shortcut using an Office
    // export, even when no cloud application is configured on the server.
    await checkLink(row, target, '外部网页');
    const [updatePicker] = await Promise.all([
      page.waitForEvent('filechooser'), preview.locator('[data-preview-update]').click(),
    ]);
    assert.equal(await updatePicker.element().getAttribute('accept'), '.url,.docx,.xlsx');
    await updatePicker.setFiles({name:'导出原件.docx',mimeType:'application/octet-stream',buffer:await documentBytes()});
    const confirm = page.getByRole('dialog', {name:'更新文档文件'});
    const replacing = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/documents?replace_id='));
    await confirm.getByRole('button', {name:'确认更新'}).click();
    const replaced = await replacing;
    assert.equal(replaced.status(), 200, await replaced.text());
    const result = await replaced.json();
    assert.equal(result.imported_from, 'office');
    assert.equal(result.attachment.file_name, '版本更新内容.docx');
    assert.equal(await editor.innerText(), '飞书原文内容');
    assert.equal(await editor.isEditable(), true);
    await page.getByRole('button', {name:'返回文档列表'}).click();

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['导入的单元格']]), '清单');
    const sheet = await saveOffice('功能总表.xlsx', XLSX.write(workbook, {type:'buffer', bookType:'xlsx'}));
    const sheetURL = 'https://example.feishu.cn/sheets/SampleSheet?sheet=ABC&range=A1:B2';
    let converted = false, attempts = 0;
    await page.route('**/documents?library=1', async route => {
      if (converted) return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      const entry = json.documents.find(item => item.id === sheet.id);
      entry.file_name = '功能总表.URL';
      entry.file_size = content(sheetURL, 'utf16le').length;
      await route.fulfill({response,json});
    });
    await page.route('**/attachments/' + sheet.id + '/download', route => converted ? route.continue() :
      route.fulfill({body:content(sheetURL, 'utf16le')}));
    await page.route('**/documents/' + sheet.id + '/import-feishu', async route => {
      assert.equal(route.request().method(), 'POST');
      if (++attempts === 1) return route.fulfill({status:404,json:{error:'document route not found'}});
      if (attempts === 2) return route.fulfill({status:403,json:{error:'飞书应用无权导出该表格'}});
      converted = true;
      await route.fulfill({json:{attachment:sheet,imported_from:'feishu'}});
    });
    await page.goto(origin + '/?documentProject=1&document=' + sheet.id + '&openFile=1');
    await preview.getByRole('button', {name:'导入并打开'}).waitFor();
    assert.equal(attempts, 0, 'following a share link must not replace a file');
    assert.equal(await preview.locator('a[href]').count(), 0);
    await page.keyboard.press('Escape');
    await page.locator('[data-document-download="' + sheet.id + '"]').click();
    await preview.getByRole('status').filter({hasText:'后端尚未更新'}).waitFor();
    assert.match(await preview.getByRole('status').innerText(), /管理员.*重启.*无需重新上传/);
    await preview.getByRole('button', {name:'重新导入'}).click();
    await preview.getByRole('status').filter({hasText:'飞书应用无权导出该表格'}).waitFor();
    assert.equal(await preview.locator('a[href]').count(), 0);
    await preview.getByRole('button', {name:'重新导入'}).click();
    const cell = page.locator('[data-address="A1"]');
    assert.equal(await cell.innerText(), '导入的单元格');
    await cell.dblclick();
    const input = page.getByRole('textbox', {name:'编辑 A1', exact:true});
    await input.fill('本地编辑的单元格');
    await editAndSave(() => input.press('Enter'));
    await page.reload();
    assert.equal(await cell.innerText(), '本地编辑的单元格');
    assert.equal(attempts, 3);
    assert.equal(context.pages().length, 1);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log('PASS generic shortcuts, automatic Feishu document import, legacy sheet import, errors, local edits and reopen without navigation');
  } finally {
    await browser.close();
  }
}

withIsolatedApp(testShortcuts).catch(error => { console.error(error); process.exitCode = 1; });
