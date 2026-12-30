import test from 'node:test';
import assert from 'node:assert/strict';
import { createFeishuImportBatch, readInternetShortcut, savedAsFeishuShortcut } from '../document-shortcut.js';

const shortcut = (url, encoding = 'utf8') =>
  new Blob([Buffer.from('\ufeff[InternetShortcut]\r\nURL=' + url + '\r\nIconIndex=0\r\n', encoding)]);

test('Feishu folder shortcuts retain the full online document address', async () => {
  const url = 'https://team.feishu.cn/docx/Doc123?from=folder&x=a%2Fb#part';
  const blob = new Blob(['[InternetShortcut]\nURL=' + url + '\nIconFile=ignored']);
  assert.deepEqual(await readInternetShortcut(blob), {
    href: url, host: 'team.feishu.cn', provider: '飞书', type: '文档',
  });
});

test('Windows Unicode sheets, Lark links and other shortcut sections', async () => {
  for (const encoding of ['utf8', 'utf16le']) {
    const result = await readInternetShortcut(shortcut('https://team.feishu.cn/sheets/AbC?sheet=1', encoding));
    assert.equal(result.provider + result.type, '飞书表格');
  }
  const text = '[Other]\nURL=https://ignore.test\n[internetshortcut]\nUrl = https://team.larksuite.com/wiki/Abc';
  const result = await readInternetShortcut(new Blob([Buffer.from(text, 'utf16le').swap16()]));
  assert.equal(result.provider + result.type, 'Lark知识库');
});

test('unrelated sites cannot claim a Feishu identity', async () => {
  for (const url of ['https://fakefeishu.cn/docs/a', 'https://feishu.cn.example.org/docx/a',
    'https://example.com/?from=feishu.cn', 'http://team.feishu.cn/docx/a', 'https://team.feishu.cn:8443/docx/a']) {
    assert.equal((await readInternetShortcut(shortcut(url))).provider, '');
  }
});

test('an older server saving a Feishu shortcut must not be mistaken for an import', async () => {
  const saved = {attachment:{file_name:'项目.URL'}};
  const file = url => Object.assign(shortcut(url, 'utf16le'), {name:'项目.URL'});
  const link = file('https://team.feishu.cn/sheets/Test123');
  assert.equal(await savedAsFeishuShortcut(link, saved), true);
  assert.equal(await savedAsFeishuShortcut(link, {attachment:{file_name:'项目.xlsx'}}), false);
  assert.equal(await savedAsFeishuShortcut(file('https://example.org/'), saved), false);
  assert.equal(await savedAsFeishuShortcut(file('javascript:wrong()'), saved), false);
});

test('reject missing addresses, unsafe protocols, embedded credentials and oversized shortcuts', async () => {
  for (const url of ['', 'file:///C:/doc', 'javascript:alert(1)', 'data:text/html,test',
    '//example.org', 'https://feishu.cn@other.example/', 'https://test.example/a\u0000b']) {
    await assert.rejects(readInternetShortcut(shortcut(url)));
  }
  await assert.rejects(readInternetShortcut(new Blob(['[Other]\nURL=https://example.org'])));
  await assert.rejects(readInternetShortcut(new Blob(['x'.repeat(65537)])), /过大/);
});

test('a file permission failure or ambiguous legacy response never suppresses the next export', async () => {
  const file = Object.assign(shortcut('https://team.feishu.cn/sheets/Data01'), {name:'页面.url'});
  for (const code of ['feishu_file_access', 'feishu_wiki_access', 'feishu_block_access', 'feishu_copy_forbidden', 'feishu_import_failed', '']) {
    const batch = createFeishuImportBatch();
    const message = code ? '无法导出' : '请为飞书应用开通云文档导出权限，并授权该应用读取和导出此文档';
    const error = {message, status:403, data:{code}};
    assert.equal(batch.record(file, error), true);
    assert.equal(await batch.skip(file), false);
    assert.equal(batch.record({name:'其他.url'}, error), true);
    assert.equal(batch.groups.size, 1);
    assert.deepEqual(batch.groups.get(message).names, ['页面.url','其他.url']);
    assert.equal(batch.groups.get(message).skipped, 0);
    assert.equal(batch.record({name:'文件.xlsx'}, error), false);
  }
});

test('wiki scope failure is confined to this batch and to Feishu wiki links', async () => {
  const batch = createFeishuImportBatch();
  const file = url => Object.assign(shortcut(url, 'utf16le'), {name:'文档.URL'});
  const wiki = file('https://team.feishu.cn/wiki/MyNode?from=folder');
  batch.record(wiki, {message:'无法读取知识库', data:{code:'feishu_wiki_scope'}});
  assert.equal(await batch.skip(wiki), true);
  assert.equal(await createFeishuImportBatch().skip(wiki), false);
  for (const url of ['https://team.feishu.cn/docx/Doc1', 'https://team.feishu.cn/sheets/List',
    'https://example.org/wiki/Test', 'https://team.feishu.cn.example.org/wiki/Test', 'javascript:test()']) {
    assert.equal(await batch.skip(file(url)), false);
  }
});
