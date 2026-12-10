import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { prepareTestCaseImport, readGenerationModules, readGenerationSource } from '../test-case-import.js';

const XLSX = createRequire(import.meta.url)('../vendor/xlsx.full.min.js');
globalThis.XLSX = XLSX;
const headers = ['title', 'step_1_action', 'step_1_expected', 'priority', 'step_2_action', 'step_2_expected'];
function workbookFile(rows, secondSheet = false) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), '用例');
  if (secondSheet) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['忽略此页']]), '说明');
  return new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], '测试.XLSX');
}

test('CSV uploads remain byte-for-byte unchanged', async () => {
  const file = new File(['\ufefftitle,step_1_action,step_1_expected\n测试,输入,成功'], 'cases.CSV');
  assert.equal(await prepareTestCaseImport(file), file);
});
test('real XLSX preserves Chinese, quotes, commas, line breaks and multiple steps', async () => {
  const rows = [headers, ['登录,"测试"', '输入\n用户', '成功', 'P1', '退出', '回到首页']];
  const converted = await prepareTestCaseImport(workbookFile(rows, true));
  assert.equal(converted.name, '测试.csv');
  const parsed = XLSX.read(await converted.text(), { type: 'string', raw: true });
  assert.deepEqual(XLSX.utils.sheet_to_json(parsed.Sheets[parsed.SheetNames[0]], { header: 1 }), rows);
});
test('invalid formats, renamed text, empty workbooks and missing headers are rejected', async () => {
  await assert.rejects(prepareTestCaseImport(null), /CSV 或 XLSX/);
  await assert.rejects(prepareTestCaseImport(new File(['x'], 'cases.xls')), /CSV 或 XLSX/);
  await assert.rejects(prepareTestCaseImport(new File(['title,x,y'], 'cases.xlsx')), /有效的 XLSX/);
  await assert.rejects(prepareTestCaseImport(new File(['PKbroken'], 'cases.xlsx')), /有效的 XLSX/);
  await assert.rejects(prepareTestCaseImport(new File([new Uint8Array([80, 75, 3, 4, 0])], 'cases.xlsx')), /无法读取/);
  await assert.rejects(prepareTestCaseImport(workbookFile([])), /工作表为空/);
  await assert.rejects(prepareTestCaseImport(workbookFile([['错误表头'], ['用例']])), /未找到用例表头/);
});

test('Chinese report headers below a banner preserve merged titles and multiline steps for all 12 cases', async () => {
  const book = XLSX.utils.book_new();
  const rows = [['游戏画质测试用例'], ['序号', '模块', '标题', '前提条件', '测试步骤', '预期结果', '测试结果', '备注']];
  for (let index = 0; index < 12; index++) {
    rows.push([index + 1, index === 0 ? 'Android画质' : index === 6 ? 'IOS画质' : '', index % 2 === 0 ? '画质切换' : '',
      index < 6 ? 'Android设备' : 'IOS设备', `1.进入画面设置\n2.切换画质${index + 1}`, '1.正常切换，无崩溃\n2.画质设置合理', '', '']);
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
    { s: { r: 2, c: 1 }, e: { r: 7, c: 1 } }, { s: { r: 8, c: 1 }, e: { r: 13, c: 1 } },
    ...Array.from({ length: 6 }, (_, index) => ({ s: { r: index * 2 + 2, c: 2 }, e: { r: index * 2 + 3, c: 2 } }))];
  XLSX.utils.book_append_sheet(book, sheet, '画质');
  const file = new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], '画质.xlsx');
  assert.deepEqual(await readGenerationModules(file), ['Android画质', 'IOS画质']);
  const converted = await prepareTestCaseImport(file);
  const csvBook = XLSX.read(await converted.text(), { type: 'string', raw: true });
  const records = XLSX.utils.sheet_to_json(csvBook.Sheets[csvBook.SheetNames[0]]);
  assert.equal(records.length, 12);
  records.forEach((record, index) => {
    assert.equal(record.title, '画质切换');
    assert.equal(record.module_name, index < 6 ? 'Android画质' : 'IOS画质');
    assert.equal(record.precondition, index < 6 ? 'Android设备' : 'IOS设备');
    assert.equal(record.step_1_action, rows[index + 2][4]);
    assert.equal(record.step_1_expected, rows[index + 2][5]);
  });
});

test('unmerged missing titles, missing content, duplicate columns and header-only workbooks fail before upload', async () => {
  const chinese = ['标题', '操作步骤', '预期结果'];
  await assert.rejects(prepareTestCaseImport(workbookFile([chinese, ['正常', '操作', '结果'], ['', '操作', '结果']])), /第 3 行缺少标题/);
  await assert.rejects(prepareTestCaseImport(workbookFile([chinese, ['正常', '', '结果']])), /第 2 行缺少测试步骤/);
  await assert.rejects(prepareTestCaseImport(workbookFile([chinese, ['正常', '操作', '']])), /缺少预期结果/);
  await assert.rejects(prepareTestCaseImport(workbookFile([[...chinese, '用例名称'], ['正常', '操作', '结果', '重复']])), /重复字段/);
  await assert.rejects(prepareTestCaseImport(workbookFile([chinese])), /没有可导入的数据/);
});
test('XLSX limits reject oversized input and avoid silently truncating rows', async () => {
  await assert.rejects(prepareTestCaseImport({ name: 'large.xlsx', size: 10 * 1024 * 1024 + 1 }), /10MB/);
  const rows = [headers, ...Array.from({ length: 10001 }, () => ['测试', '操作', '结果'])];
  await assert.rejects(prepareTestCaseImport(workbookFile(rows)), /10000/);
});

test('generation reads distinct CSV modules and reports missing module data', async () => {
  const csv = new File(['\ufeff说明\n模块,标题\n"模块,A",登录\n"模块,A",退出\n模块B,切换'], '需求.csv');
  assert.deepEqual(await readGenerationModules(csv), ['模块,A', '模块B']);
  await assert.rejects(readGenerationModules(workbookFile([['模块', '测试点'], ['', '打开设置']])), /模块.*为空/);
  await assert.rejects(readGenerationModules(workbookFile([['功能', '测试点'], ['画质', '打开设置']])), /未找到.*模块/);
});

test('readGenerationSource supports spreadsheets (with or without module column) and documents (md, txt, pdf, doc, docx)', async () => {
  const md = new File(['# 抽卡系统策划案\n\n保底机制：每10抽必出SR。'], '抽卡策划案.md');
  const mdResult = await readGenerationSource(md);
  assert.equal(mdResult.fileName, '抽卡策划案.md');
  assert.deepEqual(mdResult.modules, []);
  assert.match(mdResult.content, /抽卡系统策划案/);
  assert.equal(mdResult.base64, '');

  const txt = new File(['登录流程说明：支持手机号与游客登录'], '登录说明.txt');
  const txtResult = await readGenerationSource(txt);
  assert.match(txtResult.content, /手机号与游客登录/);

  const noModSheet = workbookFile([['功能点', '规则说明'], ['签到', '每日0点重置']]);
  const sheetRes = await readGenerationSource(noModSheet);
  assert.deepEqual(sheetRes.modules, []);
  assert.match(sheetRes.content, /每日0点重置/);

  const modCsv = new File(['模块,说明\n战斗,技能释放\n背包,道具叠加'], '系统.csv');
  const modRes = await readGenerationSource(modCsv);
  assert.deepEqual(modRes.modules, ['战斗', '背包']);
  assert.match(modRes.content, /技能释放/);

  const pdf = new File(['%PDF-1.4\n1 0 obj\n<<>>\nendobj'], '需求文档.pdf');
  const pdfRes = await readGenerationSource(pdf);
  assert.equal(pdfRes.fileName, '需求文档.pdf');
  assert.ok(pdfRes.base64.length > 0);

  const doc = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x61, 0x00, 0x62, 0x00])], '旧版策划案.doc');
  const docRes = await readGenerationSource(doc);
  assert.equal(docRes.fileName, '旧版策划案.doc');
  assert.ok(docRes.base64.length > 0);

  await assert.rejects(readGenerationSource(new File(['bad'], 'evil.exe')), /仅支持上传表格/);
  await assert.rejects(readGenerationSource(new File(['not a pdf'], 'fake.pdf')), /有效的 PDF/);
});
