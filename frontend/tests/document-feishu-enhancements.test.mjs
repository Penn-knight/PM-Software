import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { planAutofill, findDoubleClickFillEnd } from '../document-sheet-autofill.js';
import { formulaTokenAt, canAcceptCellReference, sheetFunctionCatalog } from '../document-sheet-formula-assist.js';
import { translateFormula } from '../document-spreadsheet-model.js';

test('planAutofill extrapolates arithmetic numeric sequences downward and rightward', () => {
  const sheet = {
    cells: {
      A1: { t: 'n', v: 10, style: { bold: true } },
      A2: { t: 'n', v: 20, style: { bold: true } },
    },
  };
  const updates = planAutofill(sheet, { top: 0, bottom: 1, left: 0, right: 0 }, { top: 0, bottom: 4, left: 0, right: 0 });
  assert.deepEqual(
    updates.map(u => [u.key, u.cell.v, u.cell.style?.bold]),
    [['A3', 30, true], ['A4', 40, true], ['A5', 50, true]],
  );
});

test('planAutofill increments version/prefixed strings and ISO dates', () => {
  const sheet = {
    cells: {
      A1: { t: 's', v: '1.8.0.1' },
      B1: { t: 's', v: '2026-11-28' },
      C1: { t: 's', v: 'Task-01' },
    },
  };
  const updates = planAutofill(sheet, { top: 0, bottom: 0, left: 0, right: 2 }, { top: 0, bottom: 2, left: 0, right: 2 });
  const byKey = new Map(updates.map(u => [u.key, u.cell.v]));
  assert.equal(byKey.get('A2'), '1.8.0.2');
  assert.equal(byKey.get('A3'), '1.8.0.3');
  assert.equal(byKey.get('B2'), '2026-11-29');
  assert.equal(byKey.get('B3'), '2026-11-30');
  assert.equal(byKey.get('C2'), 'Task-02');
  assert.equal(byKey.get('C3'), 'Task-03');
});

test('planAutofill shifts relative formulas via translateFormula', () => {
  const sheet = {
    cells: {
      C1: { f: 'SUM(A1:B1)' },
    },
  };
  const updates = planAutofill(
    sheet,
    { top: 0, bottom: 0, left: 2, right: 2 },
    { top: 0, bottom: 2, left: 2, right: 2 },
    { translateFormula },
  );
  assert.deepEqual(updates.map(u => [u.key, u.cell.f]), [['C2', 'SUM(A2:B2)'], ['C3', 'SUM(A3:B3)']]);
});

test('findDoubleClickFillEnd detects contiguous adjacent column extent', () => {
  const sheet = {
    cells: {
      A1: { t: 's', v: 'Item 1' },
      A2: { t: 's', v: 'Item 2' },
      A3: { t: 's', v: 'Item 3' },
      A4: { t: 's', v: 'Item 4' },
      B1: { t: 'n', v: 100 },
    },
  };
  assert.equal(findDoubleClickFillEnd(sheet, { top: 0, bottom: 0, left: 1, right: 1 }), 3);
});

test('formula assist extracts tokens and detects cell reference insertion points', () => {
  assert.deepEqual(formulaTokenAt('=SU', 3), { token: 'SU', start: 1, end: 3 });
  assert.deepEqual(formulaTokenAt('=IF(A1>0, AV', 12), { token: 'AV', start: 10, end: 12 });
  assert.equal(formulaTokenAt('plain text', 5), null);
  assert.equal(canAcceptCellReference('=SUM(', 5), true);
  assert.equal(canAcceptCellReference('=A1+', 4), true);
  assert.equal(canAcceptCellReference('=A1', 3), false);
  assert.equal(canAcceptCellReference('hello ', 6), false);
  assert.ok(sheetFunctionCatalog.some(([, name]) => name === 'IFERROR'));
  assert.ok(sheetFunctionCatalog.some(([, name]) => name === 'COUNTIF'));
});

test('document library and editor modules include Feishu parity upgrades', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const [teamSrc, wordFileSrc, tableSrc, writingSrc, selectionSrc, blockMenuSrc, chartSrc, sheetSrc, sheetFileSrc] = await Promise.all([
    fs.readFile(path.join(root, 'document-word-team.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-word-file.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-word-table.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-word-writing.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-word-selection.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-word-block-menu.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-sheet-charts.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-spreadsheet.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-sheet-file.js'), 'utf8'),
  ]);
  assert.match(teamSrc, /新建日程/);
  assert.match(wordFileSrc, /openGlossary/);
  assert.match(tableSrc, /merge-right/);
  assert.match(tableSrc, /分栏布局操作/);
  assert.match(tableSrc, /word-table-sel-tools/);
  assert.match(tableSrc, /word-table-row-bar/);
  assert.match(tableSrc, /word-table-col-bar/);
  assert.match(tableSrc, /word-table-insert-dot/);
  assert.match(tableSrc, /设置为标题行/);
  assert.match(tableSrc, /取消标题行/);
  assert.match(tableSrc, /设置为标题列/);
  assert.match(tableSrc, /取消标题列/);
  assert.match(tableSrc, /单元格背景颜色/);
  assert.match(tableSrc, /其他标题/);
  assert.match(tableSrc, /七级标题/);
  assert.match(tableSrc, /文档内搜索/);
  assert.match(tableSrc, /网页搜索/);
  assert.match(tableSrc, /is-delete-hover/);
  assert.match(tableSrc, /word-tsel-color-split/);
  assert.match(tableSrc, /垂直居中/);
  assert.match(tableSrc, /均分列宽/);
  assert.match(tableSrc, /新增分栏/);
  assert.match(writingSrc, /tryMarkdownShortcut/);
  assert.match(writingSrc, /word-table-selecting/);
  assert.match(selectionSrc, /增加缩进/);
  assert.match(selectionSrc, /复制选区链接/);
  assert.match(selectionSrc, /恢复默认/);
  assert.match(blockMenuSrc, /标题行/);
  assert.match(blockMenuSrc, /标题列/);
  assert.match(blockMenuSrc, /均分列宽/);
  assert.match(blockMenuSrc, /word-block-table-icon/);
  assert.match(blockMenuSrc, /word-block-switch/);
  assert.match(blockMenuSrc, /word-table-select-all/);
  assert.match(tableSrc, /word-table-select-all/);
  assert.match(tableSrc, /word-table-clear-selection/);
  assert.match(chartSrc, /value="pie"/);
  assert.match(chartSrc, /value="bar"/);
  assert.match(chartSrc, /value="area"/);
  assert.match(sheetSrc, /sheet-statusbar/);
  assert.match(sheetSrc, /取消工作表保护/);
  assert.match(sheetSrc, /sheet-list-popover/);
  assert.match(sheetSrc, /sheet-highlight-palette/);
  assert.match(sheetSrc, /data-formula-expand/);
  assert.match(sheetSrc, /data-ribbon-collapse/);
  assert.match(sheetFileSrc, /openPageSetupDialog/);
});

test('Feishu Word table constants expose exact 14-item toolbar and 16-swatch palette', async () => {
  const mod = await import('../document-word-table.js');
  assert.equal(mod.FEISHU_TABLE_TOOLBAR_ITEMS.length, 14);
  assert.ok(!mod.FEISHU_TABLE_TOOLBAR_ITEMS.includes('问问豆包'));
  assert.equal(mod.FEISHU_CELL_FILLS.length, 16);
  assert.equal(mod.FEISHU_TEXT_INKS.length, 8);
  assert.equal(mod.FEISHU_TEXT_BG_FILLS.length, 16);
});

test('document folder tree enforces exclusive single selection and renders child files', async () => {
  const appSrc = await fs.readFile(path.resolve(import.meta.dirname, '..', 'app.js'), 'utf8');
  const macCss = await fs.readFile(path.resolve(import.meta.dirname, '..', 'mac-interface.css'), 'utf8');
  assert.doesNotMatch(appSrc, /item === selected \|\| item === parentFolder/);
  assert.match(appSrc, /item\.classList\.toggle\('active', item === selected\)/);
  assert.match(appSrc, /data-document-tree-file=/);
  assert.match(appSrc, /--doc-tree-depth:\$\{depth\}/);
  assert.match(appSrc, /--doc-tree-depth:\$\{depth - 1\}/);
  assert.match(macCss, /\.document-folder-children:not\(\[hidden\]\),\s*body\.ui-a-theme \.side-panel \.document-child-content:not\(\[hidden\]\)\s*\{[\s\S]*?padding-inline-start:\s*0 !important;/);
  assert.match(macCss, /\.document-tree-file-btn\s*\{[\s\S]*?height:\s*var\(--ui-sidebar-row-height\) !important;/);
});

test('Feishu Sheet 10-mode borders support inner-h and inner-v', async () => {
  const { borderModes, borderChanges } = await import('../document-sheet-formatting.js');
  assert.equal(borderModes.length, 10);
  assert.ok(borderModes.some(([id]) => id === 'inner-h'));
  assert.ok(borderModes.some(([id]) => id === 'inner-v'));
  const sheet = { cells: {} };
  const rect = { top: 0, bottom: 1, left: 0, right: 1 };
  const stroke = { style: 'thin', color: '#3370ff' };
  const ih = borderChanges(sheet, rect, null, 'inner-h', stroke, () => ({}));
  assert.ok(ih.get('A1')?.bottom && ih.get('B1')?.bottom);
  assert.ok(ih.get('A2')?.top && ih.get('B2')?.top);
  assert.equal(ih.get('A1')?.right, undefined);
  const iv = borderChanges(sheet, rect, null, 'inner-v', stroke, () => ({}));
  assert.ok(iv.get('A1')?.right && iv.get('A2')?.right);
  assert.ok(iv.get('B1')?.left && iv.get('B2')?.left);
  assert.equal(iv.get('A1')?.bottom, undefined);
});

test('Feishu Sheet dropdowns support multi-select, colored pills, and cell range references', async () => {
  const { DROPDOWN_TAG_PALETTE, resolveDropdownRange, setDropdown, dropdownMetaAt } = await import('../document-sheet-dropdowns.js');
  assert.ok(DROPDOWN_TAG_PALETTE.length >= 8);
  const sheet1 = {
    name: 'Sheet1',
    cells: { A1: { t: 's', v: '待开始' }, A2: { t: 's', v: '进行中' }, A3: { t: 's', v: '已完成' } },
  };
  const sheet2 = {
    name: 'Dict',
    cells: { B1: { t: 's', v: '高' }, B2: { t: 's', v: '中' }, B3: { t: 's', v: '低' } },
  };
  const allSheets = { s1: sheet1, s2: sheet2 };
  assert.deepEqual(resolveDropdownRange(sheet1, 'A1:A3', allSheets), ['待开始', '进行中', '已完成']);
  assert.deepEqual(resolveDropdownRange(sheet1, 'Dict!B1:B3', allSheets), ['高', '中', '低']);

  setDropdown(sheet1, [{ top: 0, bottom: 2, left: 2, right: 2 }], ['P0', 'P1'], {
    multiSelect: true,
    optionColors: { P0: 'red', P1: 'blue' },
    prompt: '请选择优先级',
  });
  const meta = dropdownMetaAt(sheet1, { row: 1, column: 2 }, allSheets);
  assert.deepEqual(meta.options, ['P0', 'P1']);
  assert.equal(meta.multiSelect, true);
  assert.equal(meta.optionColors.P0, 'red');
  assert.equal(meta.prompt, '请选择优先级');
});

test('Feishu Sheet conditional formatting supports between, contains, unique, blank, topPercent, formula, solid bar, and icon sets', async () => {
  const { conditionalStyle } = await import('../document-sheet-conditions.js');
  const computed = {
    A1: { t: 'n', v: 10 },
    A2: { t: 'n', v: 50 },
    A3: { t: 'n', v: 90 },
    A4: { t: 'n', v: 90 },
    B1: { t: 's', v: '紧急阻塞' },
    B2: { t: 's', v: '普通优化' },
  };
  const range = { top: 0, bottom: 3, left: 0, right: 0 };

  const betweenSheet = {
    cells: {},
    conditions: [{ ranges: [range], op: 'between', value: 20, value2: 80, priority: 1, fill: '#ffe8d2', ink: '#854007' }],
  };
  assert.equal(conditionalStyle(betweenSheet, { row: 0, column: 0 }, computed.A1, computed), null);
  assert.equal(conditionalStyle(betweenSheet, { row: 1, column: 0 }, computed.A2, computed)?.fill, '#ffe8d2');

  const containsSheet = {
    cells: {},
    conditions: [{ ranges: [{ top: 0, bottom: 1, left: 1, right: 1 }], op: 'containsText', value: '阻塞', priority: 1, fill: '#ffdedb', ink: '#94211b' }],
  };
  assert.equal(conditionalStyle(containsSheet, { row: 0, column: 1 }, computed.B1, computed)?.fill, '#ffdedb');
  assert.equal(conditionalStyle(containsSheet, { row: 1, column: 1 }, computed.B2, computed), null);

  const uniqueSheet = {
    cells: {},
    conditions: [{ ranges: [range], op: 'uniqueValues', priority: 1, fill: '#dcf5e6', ink: '#145a32' }],
  };
  assert.equal(conditionalStyle(uniqueSheet, { row: 0, column: 0 }, computed.A1, computed)?.fill, '#dcf5e6');
  assert.equal(conditionalStyle(uniqueSheet, { row: 2, column: 0 }, computed.A3, computed), null);

  const blankSheet = {
    cells: {},
    conditions: [{ ranges: [{ top: 0, bottom: 1, left: 2, right: 2 }], op: 'blank', priority: 1, fill: '#f2f3f5', ink: '#555' }],
  };
  assert.equal(conditionalStyle(blankSheet, { row: 0, column: 2 }, undefined, computed)?.fill, '#f2f3f5');

  const topPctSheet = {
    cells: {},
    conditions: [{ ranges: [range], op: 'top', percent: true, value: 30, priority: 1, fill: '#dce8ff', ink: '#174ea6' }],
  };
  assert.equal(conditionalStyle(topPctSheet, { row: 2, column: 0 }, computed.A3, computed)?.fill, '#dce8ff');
  assert.equal(conditionalStyle(topPctSheet, { row: 0, column: 0 }, computed.A1, computed), null);

  const formulaSheet = {
    cells: {},
    conditions: [{ ranges: [range], op: 'formula', value: '=A2>=50', priority: 1, fill: '#eee4ff', ink: '#5b21b6' }],
  };
  assert.equal(conditionalStyle(formulaSheet, { row: 1, column: 0 }, computed.A2, computed)?.fill, '#eee4ff');

  const solidBarSheet = {
    cells: {},
    conditions: [{ ranges: [range], op: 'dataBar', color: '#3370ff', gradient: false, priority: 1, thresholds: [{ type: 'min' }, { type: 'max' }] }],
  };
  const barRes = conditionalStyle(solidBarSheet, { row: 2, column: 0 }, computed.A3, computed);
  assert.equal(barRes?.bar?.gradient, false);
  assert.ok(barRes?.bar?.right >= 90);

  const iconSheet = {
    cells: {},
    conditions: [{ ranges: [range], op: 'iconSet', iconSet: 'arrows', priority: 1 }],
  };
  assert.equal(conditionalStyle(iconSheet, { row: 0, column: 0 }, computed.A1, computed)?.icon?.symbol, '↓');
  assert.equal(conditionalStyle(iconSheet, { row: 2, column: 0 }, computed.A3, computed)?.icon?.symbol, '↑');
});

test('Feishu Sheet extras helpers compute sparkline series, reminder status, file size, and memo', async () => {
  const { sparklineSeries, reminderStatus, formatFileSize, getCellMemo } = await import('../document-sheet-extras.js');
  const sheet = {
    cells: {
      A1: { t: 'n', v: 12 },
      B1: { t: 'n', v: -4 },
      C1: { t: 'n', v: 28 },
      D1: { t: 's', v: 'label' },
      E1: { t: 's', v: '10', memo: '重点核对' },
    },
  };
  assert.deepEqual(sparklineSeries(sheet, 'A1:C1', null), { values: [12, -4, 28], min: -4, max: 28 });
  assert.equal(reminderStatus({ date: '2026-11-29', done: false }, '2026-11-30'), 'overdue');
  assert.equal(reminderStatus({ date: '2026-11-30', done: false }, '2026-11-30'), 'today');
  assert.equal(reminderStatus({ date: '2026-12-02', done: false }, '2026-11-30'), 'upcoming');
  assert.equal(reminderStatus({ date: '2026-11-20', done: true }, '2026-11-30'), 'done');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(getCellMemo(sheet.cells.E1), '重点核对');
});

test('Feishu Sheet formula catalog, find scope, filter views, notes filter/image, and menu parity', async () => {
  assert.ok(sheetFunctionCatalog.length >= 100);
  const categories = new Set(sheetFunctionCatalog.map(([cat]) => cat));
  assert.ok(categories.size >= 10);

  const root = path.resolve(import.meta.dirname, '..');
  const [findSrc, filterSrc, notesSrc, menuSrc, freezeSrc, sheetSrc] = await Promise.all([
    fs.readFile(path.join(root, 'document-find.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-sheet-filter.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-sheet-notes.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-sheet-menu.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-sheet-freeze.js'), 'utf8'),
    fs.readFile(path.join(root, 'document-spreadsheet.js'), 'utf8'),
  ]);
  assert.match(findSrc, /data-find-scope/);
  assert.match(findSrc, /data-find-formulas/);
  assert.match(filterSrc, /createFilterView/);
  assert.match(filterSrc, /筛选视图/);
  assert.match(notesSrc, /data-note-filter/);
  assert.match(notesSrc, /data-note-add-img/);
  assert.match(menuSrc, /新建筛选视图/);
  assert.match(menuSrc, /冻结至当前行/);
  assert.match(menuSrc, /迷你图/);
  assert.match(menuSrc, /浮动图片/);
  assert.match(freezeSrc, /selection-row/);
  assert.match(freezeSrc, /selection-col/);
  assert.match(sheetSrc, /__custom_size__/);
  assert.match(sheetSrc, /data-tab-fullscreen/);
  assert.match(sheetSrc, /renderCellSparkline/);
  assert.match(sheetSrc, /mountFloatingImages/);
  assert.match(sheetSrc, /mountCellMemoTooltip/);
});

test('office editor header title hides extensions and builds valid renamed filenames', async () => {
  const { displayDocumentTitle, buildRenamedDocumentFileName } = await import('../document-office.js');
  assert.equal(displayDocumentTitle('你好呀.docx'), '你好呀');
  assert.equal(displayDocumentTitle('未命名电子表格.xlsx'), '未命名电子表格');
  assert.equal(displayDocumentTitle('项目计划.doc'), '项目计划');
  assert.deepEqual(buildRenamedDocumentFileName('版本验收表', '未命名电子表格.xlsx', '.xlsx'), {
    fileName: '版本验收表.xlsx',
    displayName: '版本验收表',
  });
  assert.deepEqual(buildRenamedDocumentFileName('需求评审.docx', '你好呀.docx', '.docx'), {
    fileName: '需求评审.docx',
    displayName: '需求评审',
  });
  assert.ok(buildRenamedDocumentFileName('非法/名字', '你好呀.docx').error);
  assert.ok(buildRenamedDocumentFileName('   ', '你好呀.docx').error);
});

test('spreadsheet selection uses Feishu outer range border, fixed white anchor cell, range headers, and smooth drag', async () => {
  const sheetSrc = await fs.readFile(path.resolve(import.meta.dirname, '..', 'document-spreadsheet.js'), 'utf8');
  const sheetCss = await fs.readFile(path.resolve(import.meta.dirname, '..', 'document-spreadsheet.css'), 'utf8');
  assert.match(sheetSrc, /selectionBox\.className='sheet-selection-box'/);
  assert.match(sheetSrc, /bounds\(anchor,focus\)/);
  assert.match(sheetSrc, /function stepWithinSelection\(/);
  assert.match(sheetSrc, /function syncHeaderSelection\(/);
  assert.match(sheetSrc, /function tickSelectionAutoScroll\(/);
  assert.match(sheetCss, /\.sheet-selection-box\s*\{[\s\S]*?border:\s*2px solid var\(--sheet-accent\);/);
  assert.match(sheetCss, /\.sheet-cell\.sheet-active:not\(\.sheet-explicit-fill\)\s*\{\s*background-color:/);
  assert.match(sheetCss, /\.sheet-heading\.sheet-heading-in-range:not\(\[aria-selected="true"\]\)/);
});

test('Feishu Word comment UI helpers format relative timestamps, avatar initials, and reactions', async () => {
  const mod = await import('../document-word-comments-ui.js');
  const now = new Date('2026-12-01T15:30:00Z').getTime();
  assert.equal(mod.formatRelativeCommentTime('2026-12-01T15:29:40Z', now), '刚刚');
  assert.equal(mod.formatRelativeCommentTime('2026-12-01T15:25:00Z', now), '5 分钟前');
  assert.equal(mod.formatRelativeCommentTime('2026-12-01T13:30:00Z', now), '2 小时前');
  assert.equal(mod.avatarInitials('惠光奇'), '光奇');
  assert.equal(mod.avatarInitials('Alice'), 'AL');
  assert.ok(mod.FEISHU_COMMENT_REACTIONS.includes('👍'));
  const [wordSrc, commentsUiSrc, fileSrc] = await Promise.all([
    fs.readFile(path.resolve(import.meta.dirname, '..', 'document-word.js'), 'utf8'),
    fs.readFile(path.resolve(import.meta.dirname, '..', 'document-word-comments-ui.js'), 'utf8'),
    fs.readFile(path.resolve(import.meta.dirname, '..', 'document-word-file.js'), 'utf8'),
  ]);
  assert.match(wordSrc, /mountWordCommentsUI/);
  assert.match(wordSrc, /reopenComment/);
  assert.match(commentsUiSrc, /解决并隐藏/);
  assert.match(commentsUiSrc, /真诚点赞，手留余香/);
  assert.match(commentsUiSrc, /word-comment-margin-badge/);
  assert.match(commentsUiSrc, /word-comment-mention-menu/);
  assert.match(fileSrc, /重新打开/);
  assert.match(fileSrc, /已解决此评论/);
});

test('Feishu Word comment @ mention helpers extract tokens, filter members, and highlight mentions', async () => {
  const mod = await import('../document-word-comments-ui.js');
  assert.deepEqual(mod.extractMentionToken('@', 1), { start: 0, end: 1, query: '' });
  assert.deepEqual(mod.extractMentionToken('麻烦@小黑', 5), { start: 2, end: 5, query: '小黑' });
  assert.deepEqual(mod.extractMentionToken('请看 @zhou 确认', 8), { start: 3, end: 8, query: 'zhou' });
  assert.equal(mod.extractMentionToken('test@example.com', 10), null);
  assert.equal(mod.extractMentionToken('@小黑 你好', 6), null);

  const members = [
    { id: 1, name: '小黑', username: 'xiaohei', group: '测试' },
    { id: 2, name: '陈皓龙', username: 'haolong', group: '开发' },
    { id: 3, name: 'Eric', username: 'eric', group: '' },
    { id: 4, name: '周明康', username: 'zhoumk', group: '产品/需求' },
  ];
  assert.equal(mod.filterMentionMembers(members, '').length, 4);
  assert.deepEqual(mod.filterMentionMembers(members, '皓').map(m => m.name), ['陈皓龙']);
  assert.deepEqual(mod.filterMentionMembers(members, 'zhou').map(m => m.name), ['周明康']);
  assert.deepEqual(mod.filterMentionMembers(members, '测试').map(m => m.name), ['小黑']);

  const parts = mod.splitCommentMentionSegments('请 @陈皓龙 和 @Eric 核对一下', ['陈皓龙', 'Eric']);
  assert.deepEqual(parts, [
    { type: 'text', value: '请 ' },
    { type: 'mention', value: '@陈皓龙' },
    { type: 'text', value: ' 和 ' },
    { type: 'mention', value: '@Eric' },
    { type: 'text', value: ' 核对一下' },
  ]);
});
