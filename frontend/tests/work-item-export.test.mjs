import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBugExportSheet,
  buildTaskExportSheet,
  exportWorkItemsWorkbook,
  neutralizeSheetCell,
  sanitizeExportFilename,
  sheetToCSV,
  stripExportHTML,
} from '../work-item-export.js';

test('neutralizeSheetCell, stripExportHTML, and sanitizeExportFilename protect exported content', () => {
  assert.equal(neutralizeSheetCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(neutralizeSheetCell('+cmd'), "'+cmd");
  assert.equal(neutralizeSheetCell('-1'), "'-1");
  assert.equal(neutralizeSheetCell('@evil'), "'@evil");
  assert.equal(neutralizeSheetCell('正常标题'), '正常标题');
  assert.equal(stripExportHTML('<p>第一行<br>第二行 &amp; &lt;测试&gt;</p>'), '第一行\n第二行 & <测试>');
  assert.equal(sanitizeExportFilename('传奇:M/测试*版本?'), '传奇_M_测试_版本_');
  assert.equal(sanitizeExportFilename('   ', '默认'), '默认');
});

test('buildBugExportSheet formats human-readable defect columns and custom fields', () => {
  const sheet = buildBugExportSheet(
    [{
      id: 24,
      bug_code: '100024',
      type: 'functional',
      title: '=恶意公式标题',
      status: 'new',
      severity: 'blocker',
      is_reproducible: true,
      priority: 'P2',
      platforms: ['iOS', 'Android', 'PC'],
      found_version_id: 8,
      assignee_id: 2,
      created_by: 1,
      start_date: '2026-12-14',
      due_date: '2026-12-22',
      bug_list_id: 3,
      description: '<p>复现步骤：进入活动界面</p>',
      custom_fields: { cf_env: '测试服' },
    }],
    {
      displayID: b => b.bug_code,
      typeLabel: () => '功能',
      statusLabel: () => '待开始',
      severityLabel: () => '致命',
      priorityLabel: () => '中',
      versionLabel: () => '1.8.0.0',
      userLabel: id => (id === 2 ? '唐硕林' : '惠光奇'),
      listLabel: () => '1.8.0.0',
      customFields: [{ id: 'cf_env', title: '环境' }],
      formatCustomField: (b, f) => b.custom_fields[f.id],
    },
  );
  assert.equal(sheet.sheetName, '全部缺陷');
  assert.deepEqual(sheet.rows[0], [
    'ID', '类型', '缺陷名称', '状态', '严重程度', '是否必现', '优先级',
    '平台', '版本', '负责人', '创建人', '开始时间', '截止时间', '所属清单', '描述', '环境',
  ]);
  assert.deepEqual(sheet.rows[1], [
    '100024', '功能', "'=恶意公式标题", '待开始', '致命', '是', '中',
    'iOS/Android/PC', '1.8.0.0', '唐硕林', '惠光奇', '2026-12-14', '2026-12-22', '1.8.0.0', '复现步骤：进入活动界面', '测试服',
  ]);
  assert.equal(sheet.cols.length, sheet.rows[0].length);
});

test('buildTaskExportSheet formats human-readable task columns with subtask progress', () => {
  const sheet = buildTaskExportSheet(
    [{
      id: 100018,
      title: '【版更】-版本测试',
      status: 'in_progress',
      priority: 'P0',
      assignee_id: 1,
      created_by: 2,
      start_date: '2026-12-15',
      due_date: '2026-12-22',
      created_at: '2026-12-10T08:00:00Z',
      updated_at: '2026-12-20T08:00:00Z',
      task_list_id: 5,
      description: '完成全量回归',
    }],
    {
      statusLabel: () => '进行中',
      priorityLabel: () => '紧急',
      userLabel: id => (id === 1 ? '惠光奇' : '唐硕林'),
      listLabel: () => '1.8 版本',
      subtaskProgress: () => '2/3',
    },
  );
  assert.equal(sheet.sheetName, '全部任务');
  assert.deepEqual(sheet.rows[1], [
    '100018', '【版更】-版本测试', '进行中', '紧急', '惠光奇',
    '2026-12-15', '2026-12-22', '2/3', '1.8 版本', '唐硕林',
    '2026-12-10', '2026-12-20', '完成全量回归',
  ]);
});

test('exportWorkItemsWorkbook writes xlsx when SheetJS loads and falls back to UTF-8 BOM csv otherwise', async () => {
  const calls = [];
  const mockXLSX = {
    utils: {
      book_new: () => ({ sheets: [] }),
      aoa_to_sheet: rows => ({ rows }),
      book_append_sheet: (wb, sheet, name) => wb.sheets.push({ name, sheet }),
    },
    writeFile: (wb, filename) => calls.push({ wb, filename }),
  };

  const xlsxRes = await exportWorkItemsWorkbook({
    kind: 'bug',
    projectName: '传奇-M',
    items: [{ id: 1, bug_code: '100001', title: '测试缺陷' }],
    loadXLSX: async () => mockXLSX,
    today: '2026-12-29',
  });
  assert.deepEqual(xlsxRes, { count: 1, format: 'xlsx', filename: '全部缺陷-传奇-M-2026-12-29.xlsx' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].wb.sheets[0].name, '全部缺陷');
  assert.ok(Array.isArray(calls[0].wb.sheets[0].sheet['!cols']));

  const downloads = [];
  const csvRes = await exportWorkItemsWorkbook({
    kind: 'task',
    projectName: '传奇-M',
    items: [{ id: 10, title: '任务,带逗号' }],
    loadXLSX: async () => { throw new Error('offline'); },
    downloadBlob: async (blob, filename) => downloads.push({
      bytes: Array.from(new Uint8Array(await blob.arrayBuffer()).slice(0, 3)),
      text: await blob.text(),
      filename,
    }),
    today: '2026-12-29',
  });
  assert.deepEqual(csvRes, { count: 1, format: 'csv', filename: '全部任务-传奇-M-2026-12-29.csv' });
  assert.equal(downloads.length, 1);
  assert.deepEqual(downloads[0].bytes, [0xef, 0xbb, 0xbf]);
  assert.ok(downloads[0].text.startsWith('ID,标题,'));
  assert.match(downloads[0].text, /"任务,带逗号"/);
  assert.ok(sheetToCSV([['a', 'b']]).startsWith('\ufeffa,b'));
});
