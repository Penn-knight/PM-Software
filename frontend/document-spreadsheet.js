import {mountSheetColors} from './document-sheet-colors.js?v=1';
import { loadLibrary } from './attachment-document-preview.js?v=20261125-native';
import {sheetTranslationView} from './document-sheet-translation.js?v=1';
import { openMacConfirm, openMacPrompt } from './mac-dialog.js?v=2';
import {
  emptySpreadsheet, importSpreadsheet, workbookFor, position, address, rowLimit, columnLimit,
  usedRange, inputCell, cellInput, displayedCell, shiftSheet, translateFormula, followCutCells, rmbFormat
} from './document-spreadsheet-model.js?v=9';
import { styleResolver, styledWorkbookBytes } from './document-spreadsheet-styles.js?v=8';
import { sheetAxis, spreadsheetCellMeasure } from './document-spreadsheet-layout.js?v=2';
import { createSheetNotes } from './document-sheet-notes.js?v=4';
import {dropdownAt,dropdownMetaAt,replaceValidations} from './document-sheet-dropdowns.js?v=4';
import {mountSheetDataTools,cellChoices,selectedAreas} from './document-sheet-data-tools.js?v=3';
import {editRangeValidation,changedValueError,valueError} from './document-sheet-validation.js?v=4';
import {mountConditions,conditionalStyle} from './document-sheet-conditions.js?v=3';
import {mountSheetMenu} from './document-sheet-menu.js?v=5';
import {mountSheetRibbon} from './document-sheet-ribbon.js?v=3';
import {mountSheetTabMenu,updateSheetReferences,renameTabInline} from './document-sheet-tab-menu.js?v=2';
import {downloadSheetFile,printWorksheet,openPageSetupDialog} from './document-sheet-file.js?v=5';
import {pickCellPicture} from './document-sheet-pictures.js?v=1';
import {readSheetClipboard} from './document-sheet-clipboard.js?v=1';
import {mountSheetViewTools} from './document-sheet-view-tools.js?v=3';
import {mountSheetCharts} from './document-sheet-charts.js?v=4';
import {mountSheetFilter} from './document-sheet-filter.js?v=5';
import {mountSheetSort} from './document-sheet-sort.js?v=4';
import {mountSheetInsert,showCellLink} from './document-sheet-insert.js?v=5';
import {sheetDataActions} from './document-sheet-cleanup.js?v=1';
import {renderSheetCheckbox} from './document-sheet-checkbox.js?v=1';
import {mountGridMenu,gridCommands} from './document-sheet-grid-menu.js?v=1';
import {shiftGridCells} from './document-sheet-grid-shift.js?v=2';
import {mountBorderPicker,borderChanges,drawBorders,adjustDecimals,validateNumberFormat} from './document-sheet-formatting.js?v=3';
import {openPivotSnapshot} from './document-sheet-pivot.js?v=1';
import {planMerge} from './document-sheet-merges.js?v=1';
import {copySelectionImage,downloadWorksheetImage} from './document-sheet-selection-image.js?v=4';
import {freezeAxis,freezeControl} from './document-sheet-freeze.js?v=3';
import {planAutofill,mountSheetAutofill} from './document-sheet-autofill.js?v=2';
import {mountFormulaAssist,canAcceptCellReference} from './document-sheet-formula-assist.js?v=2';
import {
  openSparklineDialog,renderCellSparkline,pickFloatingImage,mountFloatingImages,
  pickCellAttachment,renderCellAttachment,openCellReminderDialog,renderCellReminder,
  getCellMemo,openCellMemoDialog,mountCellMemoTooltip
} from './document-sheet-extras.js?v=1';
export { mergeSpreadsheetContent } from './document-spreadsheet-model.js?v=9';

const cellWidth = 120, rowHeight = 28, gutter = 48;
const minimumDimension=12;
const dimensionLimit={column:1500,row:546};

function writeDimension(sheet,axis,index,value){
  const key=axis==='column'?'columns':'rows';
  const sizes=sheet[key] ||= [];
  const spec={...sizes[index]};
  if(axis==='column'){delete spec.wch;delete spec.width;spec.wpx=value;}
  else{delete spec.hpt;spec.hpx=value;}
  sizes[index]=spec;
}
const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const copy = value => structuredClone(value);
const customNumberFormat='__custom_number_format__';
const formatChoices=[
  ['General','常规'],['@','纯文本'],['0','整数'],['0.00','数字（两位小数）'],['#,##0','千分位整数'],['#,##0.00','千分位小数'],
  ['0%','百分比'],['0.00%','百分比（两位小数）'],['0.00E+00','科学计数'],
  ['[$¥-804]#,##0','人民币'],[rmbFormat,'人民币（两位小数）'],['[$$-409]#,##0','美元'],['[$$-409]#,##0.00','美元（两位小数）'],
  ['yyyy/mm/dd','日期（年/月/日）'],['yyyy-mm-dd','日期（年-月-日）'],['hh:mm:ss','时间'],['yyyy-mm-dd hh:mm:ss','日期时间'],
  [customNumberFormat,'自定义格式…']
];
const clamp = (number, min, max) => Math.min(max, Math.max(min, number));

function ensureStyle() {
  const existing = document.querySelector('link[data-sheet-style]');
  if (existing?.sheet) return;
  const link = existing || document.createElement('link');
  return new Promise((resolve,reject) => {
    link.addEventListener('load',resolve,{once:true});
    link.addEventListener('error',() => {
      link.remove();
      reject(new Error('表格样式加载失败，请重试。'));
    },{once:true});
    if (!existing) {
      link.rel = 'stylesheet'; link.href = new URL('./document-spreadsheet.css?v=20', import.meta.url);
      link.dataset.sheetStyle = ''; document.head.append(link);
    }
  });
}

function locked(sheet,p){
  return Boolean(sheet?.protected) || !!sheet.entryLocks?.some(r=>p.row>=r.top&&p.row<=r.bottom&&p.column>=r.left&&p.column<=r.right);
}

function bounds(a, b) {
  return { top: Math.min(a.row,b.row), bottom: Math.max(a.row,b.row),
    left: Math.min(a.column,b.column), right: Math.max(a.column,b.column) };
}

function toTSV(rows) {
  return rows.map(row => row.map(value => /["\t\r\n]/.test(value) ? '"' + value.replaceAll('"','""') + '"' : value).join('\t')).join('\n');
}

function fromTSV(text) {
  const rows = [[]]; let value = '', quoted = false;
  text = text.replaceAll('\r\n','\n');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted && ch === '"' && text[i + 1] === '"') { value += '"'; i++; }
    else if (ch === '"' && (quoted || !value)) quoted = !quoted;
    else if (!quoted && (ch === '\t' || ch === '\n')) {
      rows.at(-1).push(value); value = '';
      if (ch === '\n') rows.push([]);
    } else value += ch;
  }
  rows.at(-1).push(value);
  if (text.endsWith('\n') && rows.at(-1).length === 1 && !rows.at(-1)[0]) rows.pop();
  return rows;
}

export async function createSpreadsheetEditor(options) {
  const {content,blob}=options;
  const [XLSX, calc] = await Promise.all([
    loadLibrary('XLSX','/vendor/xlsx.full.min.js'), loadLibrary('XLSX_CALC','/vendor/xlsx-calc.js'), ensureStyle()
  ]);
  if (!Object.hasOwn(calc.xlsx_Fx,'COUNT')) calc.set_fx('COUNT', (...values) => values.flat(Infinity).filter(v => typeof v === 'number').length);
  const model = content?.order?.length ? copy(content) : blob ? await importSpreadsheet(blob,XLSX) : emptySpreadsheet();
  const session={...options,XLSX,calc,undo:[],redo:[],filterSessions:new Map()};
  if(options.initialSheetName) {
    const sheetId=model.order.find(id=>model.sheets[id].name===options.initialSheetName);
    if(sheetId)session.initialSelection={sheetId,range:'A1'};
  }
  return mountSpreadsheetView(session,model,Boolean(options.readOnly),{});
}

// Both modes use the same workbook and history. Mounting the role-specific controls
// keeps every editing surface (including clipboard, dialogs and shortcuts) in sync.
function mountSpreadsheetView(session,model,readOnly,controller,previous={}) {
  const {root,XLSX,calc,undo,redo,filterSessions,onChange=()=>{},author,onFind,fileName,onHistory,
    selectionLink,cellHistory,canManageProtection=()=>!readOnly,initialSelection}=session;
  const visibleSheetIds=()=>model.order.filter(id=>!model.sheets[id].hidden);
  let sheetId = previous.sheetId || visibleSheetIds()[0] || model.order[0];
  let active = previous.active || {row:0,column:0}, anchor = previous.anchor || {...active}, focus = previous.focus || {...active};
  let axisSelection=previous.axisSelection || null, destroyed=false;
  function selectionRect(visual=false) {
    if(!axisSelection)return bounds(anchor,focus);
    const {axis,first,last}=axisSelection,low=Math.min(first,last),high=Math.max(first,last);
    const used=visual?{lastRow:rowLimit-1,lastColumn:columnLimit-1}:usedRange(current());
    return axis==='row'?{top:low,bottom:high,left:0,right:Math.max(active.column,used.lastColumn)}:
      {top:0,bottom:Math.max(active.row,used.lastRow),left:low,right:high};
  }
  function visualSelectionRect() {
    const rect=selectionRect(true);
    if(!axisSelection && !rowsVisible && rect.top===rect.bottom && rect.left===rect.right){
      const m=current().merges?.find(r=>r.s.r<=rect.top && rect.top<=r.e.r && r.s.c<=rect.left && rect.left<=r.e.c);
      if(m)return {top:m.s.r,bottom:m.e.r,left:m.s.c,right:m.e.c};
    }
    return rect;
  }
  function selectAxis(axis,index,extend=false) {
    const first=extend && axisSelection?.axis===axis?axisSelection.first:index;
    axisSelection={axis,first,last:index};
    active=axis==='row'?{row:first,column:0}:{row:rowsVisible?.[0]??0,column:first};
    anchor={...active};
    focus=axis==='row'?{row:index,column:0}:{row:rowsVisible?.[0]??0,column:index};
    syncSelection();draw();
  }
  const viewOptions={highlightRowColumn:false,gridlines:true};
  let workbook, rowsVisible, dimensions, edit = null, pointerDown = false, raf = 0;
  let dimensionDrag=null;
  let resolveStyle = styleResolver(model);
  const textMeasure = spreadsheetCellMeasure();
  let clipboard = null;
  let paintFormat = null;
  const editor = document.createElement('section');
  editor.className = 'document-spreadsheet';
  editor.setAttribute('aria-label','电子表格');
  editor.innerHTML = `
    <header class="sheet-footer">
      <label class="sheet-tab-icon sheet-tab-picker" title="工作表列表">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m3 6 7-4 7 4-7 4zM3 10l7 4 7-4M3 14l7 4 7-4"/></svg>
        <select aria-label="工作表列表" data-sheet-picker></select>
      </label>
      <button type="button" class="sheet-tab-icon sheet-tab-search-btn" data-sheet-list-search aria-label="查找工作表" title="查找工作表" aria-haspopup="dialog" aria-expanded="false"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.8" cy="8.8" r="5"/><path d="m12.8 12.8 4 4"/></svg></button>
      <div class="sheet-tab-navigation">
        <nav role="tablist" aria-label="工作表"></nav>
        <button type="button" class="sheet-tab-icon" data-action="add-sheet" aria-label="新建工作表" title="新建工作表"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg></button>
        <button type="button" class="sheet-tab-icon" data-tab-scroll="back" aria-label="向左滚动工作表标签" title="向左滚动" hidden><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5"/></svg></button>
        <button type="button" class="sheet-tab-icon" data-tab-scroll="forward" aria-label="向右滚动工作表标签" title="向右滚动" hidden><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg></button>
      </div>
      <span role="status" data-sheet-status></span>
      <button type="button" class="sheet-tab-icon" data-tab-fullscreen aria-label="全屏模式" title="全屏模式"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg></button>
      <button type="button" class="sheet-tab-icon sheet-ribbon-collapse" data-ribbon-collapse aria-pressed="false" aria-label="收起工具栏" title="收起/展开工具栏"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg></button>
    </header>
    <div class="sheet-toolbar" role="toolbar" aria-label="工作表工具">
      <div class="sheet-edit-tools">
        <div class="sheet-tool-group sheet-ribbon-commands" role="group" aria-label="编辑与格式">
          <button type="button" data-action="undo" aria-label="撤销" title="撤销（Ctrl+Z）"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7 3-4 4 4 4M3 7h8a5 5 0 0 1 0 10H8"/></svg>撤销</button>
          <button type="button" data-action="redo" aria-label="重做" title="重做（Ctrl+Shift+Z）"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m13 3 4 4-4 4m4-4H9a5 5 0 0 0 0 10h3"/></svg>重做</button>
          <button type="button" data-action="paint-format" aria-pressed="false" title="复制当前单元格样式到下一次选区"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="5" rx="1.3"/><path d="M13.5 5H16v5l-7 2v2"/><rect x="7.7" y="13.5" width="2.6" height="4.4" rx="1"/></svg>格式刷</button>
          <button type="button" data-action="clear-format" title="清除格式并保留内容"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m3.5 11 8.7-8.7 5.3 5.3-8.7 8.7H7.9zM7 7.5l5.4 5.4M9 16.5h8"/></svg>清除格式</button>
        </div>
        <div class="sheet-tool-group sheet-font-tools" role="group" aria-label="单元格样式">
          <div class="sheet-tool-row"><select aria-label="字体" data-sheet-font><option value="">默认字体</option><option>微软雅黑</option><option>Microsoft YaHei UI</option><option>等线</option><option>宋体</option><option>新宋体</option><option>黑体</option><option>仿宋</option><option>楷体</option><option>方正舒体</option><option>隶书</option><option>幼圆</option><option>思源黑体</option><option>思源宋体</option><option>Microsoft JhengHei</option><option>Aptos</option><option>Arial</option><option>Arial Black</option><option>Arial Narrow</option><option>Calibri</option><option>Cambria</option><option>Consolas</option><option>Courier New</option><option>Comic Sans MS</option><option>Georgia</option><option>Impact</option><option>Segoe UI</option><option>Tahoma</option><option>Times New Roman</option><option>Trebuchet MS</option><option>Verdana</option><option>Yu Gothic</option><option>MS Gothic</option></select><select aria-label="字号" data-sheet-size><option value="">字号</option><option>8</option><option>9</option><option>10</option><option>11</option><option>12</option><option>14</option><option>16</option><option>18</option><option>20</option><option>24</option><option>28</option><option>30</option><option>32</option><option>36</option><option>48</option><option>72</option><option value="__custom_size__">自定义字号…</option></select><span data-sheet-border-picker></span></div>
          <div class="sheet-tool-row">
          <button type="button" data-style="bold" aria-label="加粗" title="加粗（Ctrl+B）"><svg class="sheet-format-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.5h4.5a3 3 0 0 1 0 6H5m0 0h5a2.6 2.6 0 0 1 0 5.2H5zM5 8.5v-6"/></svg></button>
          <button type="button" data-style="strike" aria-label="删除线" title="删除线"><svg class="sheet-format-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.8 4.5c-.5-2.3-6.8-2.6-7 .4 0 1.4 1.2 2 3.5 2.7m3 2.6c.5 3.4-6.3 3.8-7.2.9M2 8h12"/></svg></button>
          <button type="button" data-style="italic" aria-label="斜体" title="斜体（Ctrl+I）"><svg class="sheet-format-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 3h6M3 13h6M10 3 6 13"/></svg></button>
          <button type="button" data-style="underline" aria-label="下划线" title="下划线（Ctrl+U）"><svg class="sheet-format-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v5.2a4 4 0 0 0 8 0V2.5M2 14h12"/></svg></button>
          <span class="sheet-color" data-color="color"><button type="button" class="sheet-color-apply" aria-label="文字颜色" title="文字颜色"><svg class="sheet-format-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 11.5 7.4 2h1.2l4.4 9.5M5 8h6"/></svg></button><button type="button" class="sheet-color-open" aria-label="选择文字颜色" title="选择文字颜色" aria-haspopup="dialog" aria-expanded="false"></button></span>
          <span class="sheet-color" data-color="fill"><button type="button" class="sheet-color-apply" aria-label="填充颜色" title="填充颜色"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 6-6 6 6-5 5H9Zm4-8 5 5m2 6s2 2 2 3a1.5 1.5 0 0 1-3 0c0-1 1-3 1-3"/></svg></button><button type="button" class="sheet-color-open" aria-label="选择填充颜色" title="选择填充颜色" aria-haspopup="dialog" aria-expanded="false"></button></span></div>
        </div>
        <div class="sheet-tool-group sheet-alignment-tools" role="group" aria-label="单元格布局">
          <div class="sheet-tool-row" role="group" aria-label="垂直对齐">
            <button type="button" data-vertical="top" aria-label="顶端对齐" title="顶端对齐"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3.5h14M10 16V7m-3 3 3-3 3 3"/></svg></button>
            <button type="button" data-vertical="center" aria-label="垂直居中" title="垂直居中"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h14M10 2v5m-2-2 2 2 2-2m-2 13v-5m-2 2 2-2 2 2"/></svg></button>
            <button type="button" data-vertical="bottom" aria-label="底端对齐" title="底端对齐"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 16.5h14M10 4v9m-3-3 3 3 3-3"/></svg></button>
          </div>
          <div class="sheet-tool-row" role="group" aria-label="水平对齐" data-horizontal-tools></div>
        </div>
        <div class="sheet-tool-group sheet-flow-tools" role="group" aria-label="文本和合并">
          <div class="sheet-tool-row" role="group" aria-label="文本显示方式">
            <button type="button" data-flow="overflow" aria-label="溢出" title="溢出"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3v14m10-13v3m0 6v3M5 10h12m-3-3 3 3-3 3"/></svg></button>
            <button type="button" data-flow="clip" aria-label="截断" title="截断"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3v14m13-14v14M6 10h7"/></svg></button>
            <button type="button" data-flow="wrap" aria-label="自动换行" title="自动换行"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3v14m13-14v14M6 6h4a3 3 0 0 1 0 6H6m2-2-2 2 2 2"/></svg></button>
          </div>
          <label class="sheet-merge-picker" title="合并单元格"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4H3v12h4m6-12h4v12h-4M1 10h6m-2-2 2 2-2 2m14-2h-6m2-2-2 2 2 2"/></svg><span aria-hidden="true">合并单元格</span><select aria-label="合并单元格" data-sheet-merge><option value="">合并单元格</option><option value="merge">合并选区</option><option value="across">按行横向合并</option><option value="down">按列纵向合并</option><option value="split">拆分单元格</option></select></label>
        </div>
        <div class="sheet-tool-group sheet-number-tools" role="group" aria-label="数字格式"><div class="sheet-tool-row"><select aria-label="单元格格式" data-sheet-format></select></div><div class="sheet-tool-row">
          <button type="button" data-number="${rmbFormat}" aria-label="人民币格式" title="人民币格式">¥</button><button type="button" data-number="0%" aria-label="百分比" title="百分比">%</button>
          <button type="button" data-decimals="1" aria-label="增加小数位数" title="增加小数位数"><svg class="sheet-format-glyph" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.7" cy="7.2" r=".8" fill="currentColor" stroke="none"/><path d="M6 4c0-2.7 3.1-2.7 3.1 0v2c0 2.7-3.1 2.7-3.1 0zm5 0c0-2.7 3.1-2.7 3.1 0v2c0 2.7-3.1 2.7-3.1 0zm3 8H7m2.3-2.1L7 12l2.3 2.1"/></svg></button>
          <button type="button" data-decimals="-1" aria-label="减少小数位数" title="减少小数位数"><svg class="sheet-format-glyph" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.7" cy="7.2" r=".8" fill="currentColor" stroke="none"/><path d="M7 4c0-2.7 3.1-2.7 3.1 0v2c0 2.7-3.1 2.7-3.1 0zM2 12h7m-2.2-2.1L9 12l-2.2 2.1"/></svg></button></div></div>
        <div class="sheet-tool-group" role="group" aria-label="行列与排序">

          <div class="sheet-tool-row"><select aria-label="排序" data-sheet-sort><option value="">排序</option><option value="asc">按当前列升序</option><option value="desc">按当前列降序</option></select><button type="button" data-sheet-conditions aria-expanded="false">条件格式</button></div>
        </div>
        <div data-sheet-data-tools class="sheet-tool-group" role="group" aria-label="公式与下拉列表"></div>
      </div>
      <div class="sheet-tool-group sheet-view-tools"><label class="sheet-filter-field"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 4h15l-6 6.7V16l-3 1v-6.3z"/></svg><input type="search" aria-label="筛选行" placeholder="筛选行" data-sheet-filter></label><div class="sheet-tool-row"><select data-sheet-freeze aria-label="冻结窗格"></select><button type="button" data-sheet-notes>批注</button></div></div>
    </div>
    <div class="sheet-formula-bar"><input aria-label="单元格位置" data-sheet-address autocomplete="off" spellcheck="false"><span aria-hidden="true">ƒx</span><textarea aria-label="单元格内容或公式" data-sheet-formula rows="1" autocomplete="off" spellcheck="false"></textarea><button type="button" class="sheet-formula-expand" data-formula-expand aria-pressed="false" aria-label="展开编辑栏" title="展开/收起编辑栏"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></button></div>
    <div class="sheet-grid" tabindex="0" role="grid" aria-label="工作表单元格"><div class="sheet-plane"><div class="sheet-window"></div></div></div>
    <footer class="sheet-statusbar" role="contentinfo" aria-label="工作表状态栏">
      <div class="sheet-statusbar-left">
        <div class="sheet-append-rows" data-sheet-append-rows>
          <button type="button" data-append-rows-btn title="在底部增加空白行">+ 添加</button>
          <input type="number" data-append-rows-count min="1" max="1000" value="50" aria-label="追加行数" />
          <span>行</span>
        </div>
        <span class="sheet-protected-badge" data-sheet-protected-badge hidden>已保护</span>
        <span class="sheet-selection-statistics" aria-label="选区统计" hidden></span>
      </div>
      <div class="sheet-statusbar-right">
        <button type="button" class="sheet-status-btn" data-status-gridlines aria-pressed="true" title="显示/隐藏网格线" aria-label="网格线"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.5"/><path d="M6 2v12M10 2v12M2 6h12M2 10h12"/></svg></button>
        <span class="sheet-highlight-control">
          <button type="button" class="sheet-status-btn" data-status-highlight aria-pressed="false" title="高亮所在行列" aria-label="高亮所在行列"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.5"/><path d="M2 8h12M8 2v12"/></svg></button>
          <button type="button" class="sheet-status-btn sheet-highlight-color-btn" data-status-highlight-color aria-haspopup="menu" aria-expanded="false" title="高亮所在行列颜色" aria-label="高亮所在行列颜色"><i class="sheet-highlight-dot" aria-hidden="true"></i></button>
        </span>
        <div class="sheet-zoom-bar" role="group" aria-label="缩放控制">
          <button type="button" class="sheet-status-btn" data-status-zoom="out" aria-label="缩小" title="缩小">−</button>
          <button type="button" class="sheet-status-zoom-val" data-status-zoom="reset" aria-label="重置缩放为 100%" title="点击重置为 100%">100%</button>
          <button type="button" class="sheet-status-btn" data-status-zoom="in" aria-label="放大" title="放大">+</button>
        </div>
        <button type="button" class="sheet-status-btn" data-status-help aria-label="键盘快捷键" title="键盘快捷键">?</button>
      </div>
    </footer>
`;
  root.replaceChildren(editor);
  const find = selector => editor.querySelector(selector);
  const grid = find('[role=grid]'), plane = find('.sheet-plane'), windowCells = find('.sheet-window'), tabs = find('[role=tablist]');
  const picker = find('[data-sheet-picker]'), scrollBack = find('[data-tab-scroll=back]'), scrollForward = find('[data-tab-scroll=forward]');
  const dimensionGuide=document.createElement('div');
  dimensionGuide.className='sheet-dimension-guide';dimensionGuide.setAttribute('aria-hidden','true');dimensionGuide.hidden=true;
  const selectionBox=document.createElement('div');
  selectionBox.className='sheet-selection-box';selectionBox.setAttribute('aria-hidden','true');selectionBox.hidden=true;
  plane.append(selectionBox,dimensionGuide);
  function computeSelectionBoxPx() {
    if(!dimensions)return null;
    const rect=visualSelectionRect();
    const {rowCount,columnCount,rows,cols,frozenRows,frozenColumns}=dimensions;
    const scrollTop=grid.scrollTop,scrollLeft=grid.scrollLeft;
    const vertical=freezeAxis(rows,rowCount,frozenRows,scrollTop,Math.max(0,grid.clientHeight-rowHeight));
    const horizontal=freezeAxis(cols,columnCount,frozenColumns,scrollLeft,Math.max(0,grid.clientWidth-gutter));
    let r1,r2;
    if(rowsVisible){
      r1=-1;r2=-1;
      for(let i=0;i<rowsVisible.length;i++){
        const r=rowsVisible[i];
        if(r>=rect.top && r<=rect.bottom){if(r1<0)r1=i;r2=i;}
      }
      if(r1<0 || r2<0)return null;
    }else{
      r1=clamp(rect.top,0,Math.max(0,rowCount-1));
      r2=clamp(rect.bottom,0,Math.max(0,rowCount-1));
    }
    const c1=clamp(rect.left,0,Math.max(0,columnCount-1));
    const c2=clamp(rect.right,0,Math.max(0,columnCount-1));
    const x1=gutter+horizontal.start(c1);
    const x2=gutter+horizontal.start(c2)+cols.size(c2);
    const y1=rowHeight+vertical.start(r1);
    const y2=rowHeight+vertical.start(r2)+rows.size(r2);
    if(x2<=x1 || y2<=y1)return null;
    const boxLeft=c1===0?x1:x1-1;
    const boxTop=r1===0?y1:y1-1;
    const boxWidth=x2-boxLeft;
    const boxHeight=y2-boxTop;
    const minVisX=scrollLeft+gutter+(c1<horizontal.frozen?0:horizontal.split);
    const minVisY=scrollTop+rowHeight+(r1<vertical.frozen?0:vertical.split);
    const clipLeft=Math.max(0,minVisX-boxLeft);
    const clipTop=Math.max(0,minVisY-boxTop);
    const handleMinX=scrollLeft+gutter+(c2<horizontal.frozen?0:horizontal.split);
    const handleMinY=scrollTop+rowHeight+(r2<vertical.frozen?0:vertical.split);
    const handleHidden=x2<=handleMinX+2 || y2<=handleMinY+2;
    return {left:boxLeft,top:boxTop,width:boxWidth,height:boxHeight,right:x2,bottom:y2,clipLeft,clipTop,handleHidden};
  }
  const formulaAssist=mountFormulaAssist({editor});
  let formulaRefDrag=null;
  const autofill=mountSheetAutofill({
    grid,plane,readOnly,
    getSheet:()=>current(),
    getSelection:()=>visualSelectionRect(),
    getSelectionBox:computeSelectionBoxPx,
    getDimensions:()=>dimensions,
    getVisibleRows:()=>rowsVisible,
    getZoom:()=>viewTools.getZoom(),
    isEditing:()=>Boolean(edit),
    hasAxisSelection:()=>Boolean(axisSelection),
    gutter,headerHeight:rowHeight,
    onFill(sourceRect,targetRect,incrementSingleNumber){
      if(readOnly)return;
      const updates=planAutofill(current(),sourceRect,targetRect,{translateFormula,incrementSingleNumber});
      if(!updates.length)return;
      if(updates.length>100000){notify('单次自动填充最多支持 100000 个单元格');return;}
      const ok=change(()=>{
        const cells=current().cells;
        for(const {key,cell} of updates){
          if(cell)cells[key]=cell;
          else delete cells[key];
        }
      });
      if(ok){
        active={row:targetRect.top,column:targetRect.left};
        anchor={...active};
        focus={row:targetRect.bottom,column:targetRect.right};
        syncSelection();draw();
        notify('已填充 '+updates.length+' 个单元格');
      }
    }
  });
  function syncSelectionOverlay() {
    const box=computeSelectionBoxPx();
    if(!box || box.clipLeft>=box.width || box.clipTop>=box.height){
      selectionBox.hidden=true;
    }else{
      selectionBox.hidden=false;
      Object.assign(selectionBox.style,{
        left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px',
        clipPath:box.clipTop||box.clipLeft?`inset(${box.clipTop}px 0 0 ${box.clipLeft}px)`:''
      });
    }
    autofill.sync();
  }
  const formula = find('[data-sheet-formula]'), coordinate = find('[data-sheet-address]'), filter = find('[data-sheet-filter]');
  const format = find('[data-sheet-format]'), status = find('[data-sheet-status]');
  const statistics = find('.sheet-selection-statistics');
  const formatStatistic=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6});
  const toolbar = find('.sheet-toolbar');
  let extraRows = 0;
  const zoomLabel = find('[data-status-zoom="reset"]');
  const gridlinesStatusBtn = find('[data-status-gridlines]');
  const highlightStatusBtn = find('[data-status-highlight]');
  const protectedBadge = find('[data-sheet-protected-badge]');
  const appendRowsWrap = find('[data-sheet-append-rows]');
  const appendRowsInput = find('[data-append-rows-count]');
  const syncStatusBar = () => {
    if(zoomLabel)zoomLabel.textContent = viewTools.getZoom() + '%';
    if(gridlinesStatusBtn)gridlinesStatusBtn.setAttribute('aria-pressed', String(viewOptions.gridlines));
    if(highlightStatusBtn)highlightStatusBtn.setAttribute('aria-pressed', String(viewOptions.highlightRowColumn));
    if(appendRowsWrap)appendRowsWrap.hidden = readOnly || Boolean(rowsVisible);
    if(protectedBadge)protectedBadge.hidden = !current().protected;
  };
  const viewTools=mountSheetViewTools({editor,grid,readOnly,initialZoom:previous.zoom,canFind:!!onFind,notify,
    onZoom:()=>{endDimensionDrag(false,false);measure();reveal();draw();syncStatusBar();}});
  gridlinesStatusBtn.onclick=()=>setViewOption('gridlines',!viewOptions.gridlines);
  highlightStatusBtn.onclick=()=>setViewOption('highlightRowColumn',!viewOptions.highlightRowColumn);
  const highlightColorBtn = find('[data-status-highlight-color]');
  const highlightColorPopover = document.createElement('div');
  highlightColorPopover.className = 'sheet-highlight-palette';
  highlightColorPopover.popover = 'auto';
  highlightColorPopover.setAttribute('role', 'menu');
  highlightColorPopover.setAttribute('aria-label', '高亮所在行列颜色');
  const highlightSwatches = [
    ['主题默认', ''], ['飞书蓝', '#3370ff'], ['清翠绿', '#2ea121'], ['柠檬黄', '#dc9b04'],
    ['活力橙', '#de7802'], ['珊瑚红', '#d83931'], ['薰衣紫', '#7954ec'], ['薄荷青', '#00a896'],
    ['靛蓝', '#4f46e5'], ['琥珀棕', '#b45309'], ['樱桃粉', '#db2777'], ['石墨灰', '#64748b']
  ];
  const highlightGrid = document.createElement('div');
  highlightGrid.className = 'sheet-highlight-swatches';
  for (const [label, color] of highlightSwatches) {
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.setAttribute('role', 'menuitemradio');
    sw.title = label;
    sw.setAttribute('aria-label', '高亮颜色 · ' + label);
    sw.style.setProperty('--swatch', color || 'var(--sheet-accent)');
    sw.onclick = () => {
      if (color) editor.style.setProperty('--sheet-highlight-color', color);
      else editor.style.removeProperty('--sheet-highlight-color');
      const dot = highlightColorBtn.querySelector('.sheet-highlight-dot');
      if (dot) dot.style.background = color || '';
      if (!viewOptions.highlightRowColumn) setViewOption('highlightRowColumn', true);
      if (highlightColorPopover.matches(':popover-open')) highlightColorPopover.hidePopover();
    };
    highlightGrid.append(sw);
  }
  highlightColorPopover.append(highlightGrid);
  editor.append(highlightColorPopover);
  highlightColorBtn.onclick = e => {
    e.preventDefault();
    if (highlightColorPopover.matches(':popover-open')) { highlightColorPopover.hidePopover(); return; }
    highlightColorPopover.showPopover({source: highlightColorBtn});
    const r = highlightColorBtn.getBoundingClientRect();
    const w = highlightColorPopover.offsetWidth || 180;
    highlightColorPopover.style.left = Math.max(6, Math.min(r.right - w, document.documentElement.clientWidth - w - 6)) + 'px';
    highlightColorPopover.style.top = 'auto';
    highlightColorPopover.style.bottom = Math.max(6, document.documentElement.clientHeight - r.top + 6) + 'px';
  };
  highlightColorPopover.ontoggle = e => highlightColorBtn.setAttribute('aria-expanded', String(e.newState === 'open'));

  const formulaBarEl = find('.sheet-formula-bar');
  const formulaExpandBtn = find('[data-formula-expand]');
  if (formulaExpandBtn) {
    formulaExpandBtn.onclick = () => {
      const expanded = formulaBarEl.classList.toggle('sheet-formula-expanded');
      formulaExpandBtn.setAttribute('aria-pressed', String(expanded));
      formulaExpandBtn.setAttribute('aria-label', expanded ? '收起编辑栏' : '展开编辑栏');
    };
  }
  const tabFullscreenBtn = find('[data-tab-fullscreen]');
  if (tabFullscreenBtn) tabFullscreenBtn.onclick = () => viewTools.runView('fullscreen');
  const ribbonCollapseBtn = find('[data-ribbon-collapse]');
  if (ribbonCollapseBtn) {
    ribbonCollapseBtn.onclick = () => {
      const collapsed = editor.classList.toggle('sheet-ribbon-collapsed');
      ribbonCollapseBtn.setAttribute('aria-pressed', String(collapsed));
      ribbonCollapseBtn.setAttribute('aria-label', collapsed ? '展开工具栏' : '收起工具栏');
      draw();
    };
  }
  find('[data-status-zoom="out"]').onclick=()=>viewTools.runView('zoomOut');
  find('[data-status-zoom="in"]').onclick=()=>viewTools.runView('zoomIn');
  zoomLabel.onclick=()=>viewTools.runView('zoomReset');
  find('[data-status-help]').onclick=()=>viewTools.runView('shortcuts');
  find('[data-append-rows-btn]').onclick=()=>{
    if(readOnly || rowsVisible)return;
    const add = clamp(Math.round(Number(appendRowsInput.value) || 50), 1, 1000);
    appendRowsInput.value = String(add);
    extraRows = Math.min(rowLimit - 100, extraRows + add);
    measure();
    draw();
    grid.scrollTop = Math.max(0, plane.offsetHeight - grid.clientHeight);
    notify('已增加 ' + add + ' 行');
  };
  const commands = document.createElement('div');
  commands.className = 'sheet-ribbon-commands';
  const findLabel = readOnly ? '查找' : '查找和替换';
  commands.innerHTML = `<button type="button" data-sheet-find aria-expanded="false" title="${findLabel}（Ctrl/⌘+F）"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="4.8"/><path d="m12 12 4.6 4.6"/></svg>${findLabel}</button>`;
  const findButton = commands.firstElementChild;
  findButton.hidden = !onFind;
  findButton.onclick = () => onFind?.(findButton);
  const noteButton = find('[data-sheet-notes]');
  noteButton.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3.5h14v10H9l-4.3 3v-3H3z"/><path d="M6.5 7h7m-7 3h4"/></svg>评论';
  noteButton.title='单元格评论（Excel 批注）';
  commands.append(noteButton);
  toolbar.append(commands);
  toolbar.id='sheet-tools-'+Math.random().toString(36).slice(2);
  mountSheetMenu({editor,toolbar,readOnly,getViewOptions:()=>getViewOptions(),setViewOption:(key,enabled)=>setViewOption(key,enabled),
    runFile,runClipboard,runStructure,runView:viewTools.runView,runChart:()=>chartTools.open(),hasHistory:!!onHistory,
    runDataAction:action=>{
      if(action==='quick-filter')return columnFilter.quickSearch();
      if(action==='filter-view')return columnFilter.createFilterView();
      if(action==='align-auto')return applyStyle('align','');
      if(action==='validation')return editRangeValidation({editor,current,areas:selectedAreas(selectionRect(),rowsVisible),change,date1904:model.date1904,XLSX,notify,readOnly});
      if(!readOnly)return runDataAction(action);
    },runInsertAction:label=>sheetInsert?.run(label)});
  for (const [value,text] of formatChoices) format.add(new Option(text,value));
  for(const [value,label,x] of [['left','左对齐',3],['center','水平居中',6],['right','右对齐',9]]){
    const button=document.createElement('button');
    button.type='button';button.dataset.horizontal=value;button.title=label;button.setAttribute('aria-label',label);
    button.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M'+x+' 10h8M3 15h14"/></svg>';
    find('[data-horizontal-tools]').append(button);
    button.onclick=()=>applyStyle('align',value);
  }
  if (readOnly) {
    editor.classList.add('sheet-readonly');
    find('.sheet-edit-tools').hidden = true;
    find('[data-action=add-sheet]').hidden = true;
    formula.readOnly = true;
    const roBadge=document.createElement('span');
    roBadge.className='sheet-readonly-pill';
    roBadge.textContent='只能阅读';
    commands.append(roBadge);
  }
  grid.setAttribute('aria-readonly', String(readOnly));
  grid.setAttribute('aria-multiselectable','true');
  if (model.hasAdvancedObjects) {
    const note = document.createElement('p'); note.className = 'sheet-object-notice';
    note.textContent = '此文件含图表、透视表或其他高级对象。保存会生成单元格版本，可在版本历史下载原件。';
    editor.prepend(note);
  }

  const current = () => model.sheets[sheetId];
  const syncFreeze = freezeControl(find('[data-sheet-freeze]'),current,change,readOnly,()=>active);
  let filterMatches = 0;
  const keyAt = () => address(active.row,active.column);
  function inheritedCell(sheet,p){
    const row=sheet.rows?.[p.row]?.cellFormat,col=sheet.columns?.[p.column]?.cellFormat;
    if(!row)return col;
    if(!col)return row;
    return {xf:row.xf||col.xf,style:{...col.style,...row.style}};
  }
  const translation=sheetTranslationView({getModel:()=>model,teamContext:session.teamContext,refresh:paint,notify});
  const textAt = key => displayedCell(workbook.Sheets[current().name]?.[key],XLSX,model.date1904);
  const viewTextAt = key => translation.display(current().cells[key],textAt(key));
  const rawAt=key=>workbook.Sheets[current().name]?.[key]?.v;
  const chartTools=mountSheetCharts({editor,grid,plane,sheet:current,selection:()=>selectionRect(),readOnly,textAt,
    cellAt:key=>workbook.Sheets[current().name]?.[key],change});
  const floatingImages=mountFloatingImages({plane,getSheet:current,readOnly,change});
  const memoTooltip=mountCellMemoTooltip({editor,grid,getSheet:current});
  filter.value=previous.filter || '';
  const columnFilter=mountSheetFilter({editor,input:filter,sessions:filterSessions,sheet:current,id:()=>sheetId,activeColumn:()=>active.column,textAt,rawAt,update:filterChanged,change,readOnly,notify});
  const sorting=mountSheetSort({editor,select:find('[data-sheet-sort]'),sheet:current,active:()=>active.column,selection:()=>selectionRect(),
    filtered:()=>rowsVisible!==null,rawAt,textAt,readOnly,change,notify,focusGrid:()=>grid.focus({preventScroll:true})});
  function calculate() { workbook = workbookFor(model,XLSX,calc); }
  function exportSheetImage(id) {
    if(id!==sheetId)return;
    const sheet=current(),{lastRow,lastColumn}=usedRange(sheet);
    const charts=Array.from(plane.querySelectorAll('.sheet-grid-chart'),node=>({
      node:node.cloneNode(true),x:node.offsetLeft-gutter,y:node.offsetTop-rowHeight,
      width:node.offsetWidth,height:node.offsetHeight
    }));
    const computed=workbook.Sheets[sheet.name],date1904=model.date1904;
    return downloadWorksheetImage({sheet,computed,styleAt:key=>resolveStyle(sheet.cells[key]),
      textAt:key=>displayedCell(computed[key],XLSX,date1904),area:{top:0,left:0,bottom:lastRow,right:lastColumn},
      visible:rowsVisible,dimensions,gridlines:viewOptions.gridlines,charts,notify});
  }
  function notify(message) { delete status.dataset.validationError;status.textContent = message; }
  async function runFile(action) {
    try {
      if(action==='history'){onHistory?.();return;}
      if(action==='comments'||action==='edits'){void controller.showSheetActivity(action);return;}
      if(action==='png'){await exportSheetImage(sheetId);return;}
      if(action==='print'){await printWorksheet({editor,sheet:current(),textAt,resolveStyle,visibleRows:rowsVisible,appendCharts:chartTools.appendPrintCharts,notify});return;}
      if(action==='page-setup'){
        openPageSetupDialog({
          editor, sheet:current(), readOnly,
          onSave(setup){
            if(!readOnly) change(()=>{ current().pageSetup = setup; });
            else current().pageSetup = setup;
            notify('已更新页面设置');
          },
          onPrint(setup){
            void printWorksheet({editor,sheet:current(),textAt,resolveStyle,visibleRows:rowsVisible,appendCharts:chartTools.appendPrintCharts,notify,pageSetup:setup});
          }
        });
        return;
      }
      if(action==='csv'){
        const csv=XLSX.utils.sheet_to_csv(workbook.Sheets[current().name],{blankrows:false});
        downloadSheetFile(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}),current().name+'.csv');
      }else if(action==='xlsx'){
        downloadSheetFile(await exportFile(),fileName || current().name+'.xlsx');
      }
    }catch{notify('导出失败，请重试');}
  }
  let refreshActivity;
  const notes = createSheetNotes({
    editor, button:find('[data-sheet-notes]'), readOnly, author,
    getAddress:()=>current().name+'!'+keyAt(), getNotes:()=>current().cells[keyAt()]?.c || [],
    setNotes(value) { return change(()=>{
      const key=keyAt(), cell=current().cells[key] ||= {t:'z'};
      if(value.length)cell.c=value; else {delete cell.c;if(Object.keys(cell).length===1&&cell.t==='z')delete current().cells[key];}
    }); }
  });

  const conditions=readOnly?null:mountConditions({editor,button:find('[data-sheet-conditions]'),sheet:current,selection:()=>selectionRect(),visible:()=>rowsVisible,change});
  const runDataAction=sheetDataActions({editor,current,selection:()=>({rect:selectionRect(),visible:rowsVisible}),change,write,notify});
  const sheetInsert=readOnly?null:mountSheetInsert({editor,grid,current,keyAt,change,selectedKeys,notify,date1904:()=>model.date1904,insertAxis,onPivot:openPivot,onChart:chartTools.open,
    onPicture(){
      const key=keyAt();
      pickCellPicture({editor,current,key,model:()=>model,notify,apply:picture=>change(()=>{
        const sheet=current(),point=position(key),cell=sheet.cells[key] ||= {t:'z'};
        cell.picture=picture;
        const existingRow=sheet.rows?.[point.row],existingCol=sheet.columns?.[point.column];
        const width=existingCol?.wpx??((existingCol?.width||existingCol?.wch)?Math.round((existingCol.width||existingCol.wch)*7):cellWidth);
        if(width<picture.width)writeDimension(sheet,'column',point.column,picture.width);
        if((existingRow?.hpx||existingRow?.hpt*4/3||rowHeight)<picture.height)writeDimension(sheet,'row',point.row,picture.height);
      })});
    },
    onFloatingPicture:()=>pickFloatingImage({sheet:current(),activePos:active,dimensions,gutter,headerHeight:rowHeight,change,notify}),
    onSparkline:()=>openSparklineDialog({editor,sheet:current(),key:keyAt(),selection:selectionRect(),change,notify}),
    onAttachment:()=>pickCellAttachment({sheet:current(),key:keyAt(),change,notify}),
    onDateReminder:()=>openCellReminderDialog({editor,sheet:current(),key:keyAt(),change}),
    onMemo:()=>openCellMemoDialog({editor,sheet:current(),key:keyAt(),change,grid}),
    notes:()=>{if(noteButton.getAttribute('aria-expanded')!=='true')noteButton.click();}});
  if (!readOnly) mountSheetDataTools({
    editor,container:find('[data-sheet-data-tools]'),current,allSheets:()=>model.sheets,change,write,select,notify,
    selection:()=>({active:{...active},rect:selectionRect(),visible:rowsVisible})
  });

  function gridCounts(used) {
    return {
      rowCount: rowsVisible ? rowsVisible.length : Math.min(rowLimit,
        Math.max(100 + extraRows, Math.max(active.row, anchor.row, focus.row, used.lastRow) + 16)),
      columnCount: Math.min(columnLimit, Math.max(26,
        Math.max(active.column, anchor.column, focus.column, used.lastColumn) + 6)),
    };
  }

  function measure() {
    const used = usedRange(current(), true);
    const filtered=columnFilter.visible();
    rowsVisible=filtered?.rows??null;filterMatches=filtered?.count??0;
    columnFilter.sync();
    const {rowCount,columnCount} = gridCounts(used);
    const sheet=current(), widths=new Map(), heights=new Map(), occupiedByRow=new Map();
    (sheet.columns||[]).forEach((col,i)=>{
      if(!col)return;
      if(col.hidden)widths.set(i,0);
      else if(col.wpx||col.wch||col.width)widths.set(i,Math.max(8,col.wpx||Math.round((col.wch||col.width)*7+5)));
    });
    const cols=sheetAxis(columnCount,cellWidth,widths);
    (sheet.rows||[]).forEach((row,i)=>{
      if(row && (row.hidden||row.hpx||row.hpt))heights.set(i,row.hidden?0:Math.max(6,row.hpx||Math.round(row.hpt*4/3)));
    });
    for(const [key,cell] of Object.entries(sheet.cells)){
      const p=position(key);
      if(!p)continue;
      if(!occupiedByRow.has(p.row))occupiedByRow.set(p.row,[]);
      occupiedByRow.get(p.row).push(p.column);
      const style=resolveStyle(cell);
      if(!style.wrap && !(typeof cell.v==='string' && /[\r\n]/.test(cell.v)))continue;
      const spec=sheet.rows?.[p.row];
      if(spec?.hidden||spec?.hpx||spec?.hpt)continue;
      const merge=sheet.merges?.find(m=>m.s.r===p.row&&m.s.c===p.column);
      if(merge && merge.s.r!==merge.e.r)continue;
      const width=cols.start((merge?.e.c??p.column)+1)-cols.start(p.column);
      heights.set(p.row,Math.max(heights.get(p.row)||rowHeight,textMeasure.height(viewTextAt(key),style,width)));
    }
    const visibleHeights=rowsVisible?new Map(rowsVisible.map((r,i)=>[i,heights.get(r)??rowHeight])):heights;
    const rows=sheetAxis(rowCount,rowHeight,visibleHeights);
    const freeze = sheet.freeze || {};
    const frozenRows = rowsVisible ? rowsVisible.filter(r => r < (freeze.rows || 0)).length : freeze.rows;
    for(const entries of occupiedByRow.values())entries.sort((a,b)=>a-b);
    dimensions = {used,rowCount,columnCount,rows,cols,widths,heights:visibleHeights,frozenRows,frozenColumns:freeze.columns,occupiedByRow};
    if(dimensionDrag)dimensionDrag.rendered=undefined;
    plane.style.height = rowHeight+rows.start(rowCount)+'px';
    plane.style.width = gutter+cols.start(columnCount)+'px';
    grid.setAttribute('aria-rowcount',String(rowCount)); grid.setAttribute('aria-colcount',String(columnCount));
  }

  // Moving the selection can extend or shrink the empty scrolling margin.
  // Cell contents, filter results and measured row/column sizes are unchanged.
  function fitGridToSelection() {
    const {rowCount,columnCount} = gridCounts(dimensions.used);
    if (rowCount !== dimensions.rowCount) {
      dimensions.rowCount = rowCount;
      dimensions.rows = sheetAxis(rowCount,rowHeight,dimensions.heights);
      plane.style.height = rowHeight + dimensions.rows.start(rowCount) + 'px';
      grid.setAttribute('aria-rowcount',String(rowCount));
    }
    if (columnCount !== dimensions.columnCount) {
      dimensions.columnCount = columnCount;
      dimensions.cols = sheetAxis(columnCount,cellWidth,dimensions.widths);
      plane.style.width = gutter + dimensions.cols.start(columnCount) + 'px';
      grid.setAttribute('aria-colcount',String(columnCount));
    }
  }

  function syncSelection() {
    syncFreeze();
    const key = keyAt(), cell = current().cells[key];
    const axisLabel=i=>axisSelection.axis==='row'?String(i+1):address(0,i).slice(0,-1);
    formula.readOnly=readOnly||locked(current(),active);
    coordinate.value=axisSelection?[Math.min(axisSelection.first,axisSelection.last),Math.max(axisSelection.first,axisSelection.last)].map(axisLabel).join(':'):key;
    if (document.activeElement !== formula) formula.value = edit?.key===key ? edit.input.value : cellInput(cell,XLSX,model.date1904);
    const cellFormat = workbook.Sheets[current().name]?.[key]?.z || 'General';
    if (![...format.options].some(option => option.value === cellFormat)) format.add(new Option(cellFormat,cellFormat));
    format.value = cellFormat;
    const style=resolveStyle(cell||inheritedCell(current(),active));
    for(const button of editor.querySelectorAll('[data-style]'))button.setAttribute('aria-pressed',String(!!style[button.dataset.style]));
    for(const button of editor.querySelectorAll('[data-vertical]'))button.setAttribute('aria-pressed',String(style.vertical === button.dataset.vertical));
    for(const button of editor.querySelectorAll('[data-horizontal]'))button.setAttribute('aria-pressed',String(style.align===button.dataset.horizontal));
    const flow=style.wrap?'wrap':style.wrapMode==='clip'?'clip':'overflow';
    for(const button of editor.querySelectorAll('[data-flow]'))button.setAttribute('aria-pressed',String(button.dataset.flow===flow));
    const rect=selectionRect();
    const canMerge=rect.top!==rect.bottom || rect.left!==rect.right || current().merges?.some(m=>m.s.r<=active.row && m.e.r>=active.row && m.s.c<=active.column && m.e.c>=active.column);
    find('[data-sheet-merge]').disabled=!canMerge || readOnly;
    for(const [select,value] of [[find('[data-sheet-font]'),style.fontName],[find('[data-sheet-size]'),style.fontSize]]){
      const text=String(value||(select.hasAttribute('data-sheet-size')?10:''));
      if(![...select.options].some(o=>o.value===text))select.add(new Option(text,text));
      select.value=text;
    }
    notes.refresh();
    conditions?.refresh();
    updateStatistics();
    grid.setAttribute('aria-activedescendant', editorId + '-' + key);
    find('[data-action=undo]').disabled = !undo.length;
    find('[data-action=redo]').disabled = !redo.length;
  }

  function updateStatistics() {
    const rect=selectionRect();
    statistics.hidden=rect.top===rect.bottom&&rect.left===rect.right;
    if(statistics.hidden)return;
    let count=0,numbers=0,sum=0;
    const cells=workbook.Sheets[current().name];
    function addValue(key) {
      const cell=cells[key];
      if(!cell || cell.t==='z' || cell.v==null&&!cell.f)return;
      count++;
      if(cell.t==='n'&&Number.isFinite(cell.v)){numbers++;sum+=cell.v;}
    }
    const size=(rect.right-rect.left+1)*(rect.bottom-rect.top+1);
    if(size<=2048){
      for(let row=rect.top;row<=rect.bottom;row++){
        if(rowsVisible && !rowsVisible.includes(row))continue;
        for(let col=rect.left;col<=rect.right;col++)addValue(address(row,col));
      }
    } else {
      const visible=rowsVisible&&new Set(rowsVisible);
      for(const key of Object.keys(current().cells)){
        const point=position(key);
        if(point.row>=rect.top&&point.row<=rect.bottom&&point.column>=rect.left&&point.column<=rect.right
          &&(!visible||visible.has(point.row)))addValue(key);
      }
    }
    statistics.textContent='计数 '+count+(numbers?' · 求和 '+formatStatistic.format(sum)+' · 平均值 '+formatStatistic.format(sum/numbers):'');
  }

  const editorId = 'sheet-' + Math.random().toString(36).slice(2);
  function getViewOptions(){return {...viewOptions};}
  function highlightCell(cell,row,column,rowSpan=1,columnSpan=1){
    cell.classList.toggle('sheet-highlight-row',row<=active.row && active.row<row+rowSpan);
    cell.classList.toggle('sheet-highlight-column',column<=active.column && active.column<column+columnSpan);
  }
  function highlightHeaders(){
    for(const header of windowCells.querySelectorAll('[role="columnheader"],[role="rowheader"]')){
      const column=header.hasAttribute('aria-colindex');
      const index=Number(header.getAttribute(column?'aria-colindex':'aria-rowindex'))-1;
      header.classList.toggle('sheet-highlight-heading',index===(column?active.column:active.row));
    }
  }
  function syncHeaderSelection(rect){
    for(const header of windowCells.querySelectorAll('[role="columnheader"],[role="rowheader"]')){
      const column=header.hasAttribute('aria-colindex');
      const index=Number(header.getAttribute(column?'aria-colindex':'aria-rowindex'))-1;
      const inRange=!axisSelection && (column ? (index>=rect.left && index<=rect.right) : (index>=rect.top && index<=rect.bottom));
      header.classList.toggle('sheet-heading-in-range',inRange);
    }
  }
  function setViewOption(key,enabled){
    if(!Object.hasOwn(viewOptions,key))return false;
    const value=Boolean(enabled);
    if(value===viewOptions[key])return value;
    viewOptions[key]=value;
    if(key==='gridlines'){
      grid.classList.toggle('sheet-without-gridlines',!value);
    }else{
      grid.classList.toggle('sheet-highlight-axes',value);
      if(value){
        highlightHeaders();
        for(const cell of windowCells.querySelectorAll('[data-address]')){
          const {row,column}=position(cell.dataset.address);
          highlightCell(cell,row,column,Number(cell.getAttribute('aria-rowspan'))||1,Number(cell.getAttribute('aria-colspan'))||1);
        }
      }
    }
    syncStatusBar();
    return value;
  }
  let viewportWidth, viewportHeight;
  function draw() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    previewDimension();
    const {rowCount,columnCount,rows,cols,frozenRows,frozenColumns} = dimensions;
    const top = grid.scrollTop, left = grid.scrollLeft;
    viewportWidth = grid.clientWidth; viewportHeight = grid.clientHeight;
    const vertical = freezeAxis(rows,rowCount,frozenRows,top,viewportHeight-rowHeight);
    const horizontal = freezeAxis(cols,columnCount,frozenColumns,left,viewportWidth-gutter);
    grid.classList.toggle('sheet-with-freeze',!!(vertical.frozen || horizontal.frozen));
    const rect = visualSelectionRect();
    const fragment = document.createDocumentFragment();
    function tile(role, cls, text, x, y, width, height=rowHeight) {
      const node = document.createElement('div');
      node.setAttribute('role',role); node.className = cls; node.textContent = text;
      Object.assign(node.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'});
      // Imported dimensions can be smaller than the normal cell padding and dropdown gutter.
      if(width<32)node.style.paddingInline='0';
      if(height<7)node.style.paddingBlock='0';
      return node;
    }
    const header = document.createElement('div'); header.setAttribute('role','row');
    for (const c of horizontal.visible) {
      const heading = tile('columnheader','sheet-heading',address(0,c).slice(0,-1),gutter+horizontal.start(c),top,cols.size(c));
      heading.setAttribute('aria-colindex',String(c+1));
      if(viewOptions.highlightRowColumn && c===active.column)heading.classList.add('sheet-highlight-heading');
      if(!axisSelection && c>=rect.left && c<=rect.right)heading.classList.add('sheet-heading-in-range');
      heading.classList.toggle('sheet-fixed-heading', c < horizontal.frozen);
      addDimensionHandle(heading,'column',c);
      header.append(heading);
    }
    fragment.append(header);
    const drawnMerges = new Set();
    for (const i of vertical.visible) {
      const r = rowsVisible ? rowsVisible[i] : i;
      const y=rowHeight+vertical.start(i);
      const row = document.createElement('div'); row.setAttribute('role','row'); row.setAttribute('aria-rowindex',String(r+1));
      const heading = tile('rowheader','sheet-heading',String(r+1),left,y,gutter,rows.size(i));
      heading.setAttribute('aria-rowindex',String(r+1));
      if(viewOptions.highlightRowColumn && r===active.row)heading.classList.add('sheet-highlight-heading');
      if(!axisSelection && r>=rect.top && r<=rect.bottom)heading.classList.add('sheet-heading-in-range');
      heading.classList.toggle('sheet-fixed-heading',i < vertical.frozen);
      addDimensionHandle(heading,'row',r);
      row.append(heading);
      const merges=rowsVisible?[]:(current().merges||[]).filter(m=>m.s.r<=r&&m.e.r>=r);
      const occupied=dimensions.occupiedByRow.get(r)||[];
      const firstScrollable=horizontal.visible.find(c=>c>=horizontal.frozen);
      const prior=occupied.findLast(c=>c<firstScrollable && c>=horizontal.frozen);
      const following=occupied.find(c=>c>horizontal.visible.at(-1));
      // An empty visible area can display left-, center- or right-aligned text from outside it.
      const neighbors=[prior,following].filter(c=>c!=null && cols.size(c));
      const visible=neighbors.length?[...neighbors,...horizontal.visible].sort((a,b)=>a-b):horizontal.visible;
      let nextIndex=0;
      for (const c of visible) {
        const merge=merges.find(m=>m.s.c<=c&&m.e.c>=c);
        if (merge && drawnMerges.has(merge)) continue;
        if (merge) drawnMerges.add(merge);
        const key=address(merge?.s.r??r,merge?.s.c??c);
        const value = viewTextAt(key);
        const startCol=merge?.s.c??c, startRow=merge?.s.r??i;
        const cell=tile('gridcell','sheet-cell',value,gutter+horizontal.start(startCol),rowHeight+vertical.start(startRow),
          horizontal.size(startCol,merge?.e.c??c),vertical.size(startRow,merge?.e.r??i));
        cell.classList.toggle('sheet-frozen-column',startCol < horizontal.frozen);
        cell.classList.toggle('sheet-frozen-row',startRow < vertical.frozen);
        if(startRow<vertical.frozen && (merge?.e.r??i)>=vertical.frozen-1)cell.classList.add('sheet-row-freeze-edge');
        if(startCol<horizontal.frozen && (merge?.e.c??c)>=horizontal.frozen-1)cell.classList.add('sheet-column-freeze-edge');
        if(viewOptions.highlightRowColumn){
          const rowSpan=merge?merge.e.r-merge.s.r+1:1, columnSpan=merge?merge.e.c-merge.s.c+1:1;
          highlightCell(cell,merge?.s.r??r,startCol,rowSpan,columnSpan);
        }
        const source=current().cells[key],style=resolveStyle(source||inheritedCell(current(),{row:r,column:c}));
        if(style.border || merge)drawBorders(cell,style.border,merge,
          (rr,cc)=>resolveStyle(current().cells[address(rr,cc)]).border,
          rowsVisible ? rowsVisible[i-1] ?? -1 : startRow-1,merge?.s.r??r,startCol);
        if(source?.c?.some(note=>!note.resolvedAt && note.a!=='备注'))cell.classList.add('has-note');
        if(getCellMemo(source))cell.classList.add('has-memo');
        if(style.bold)cell.style.fontWeight='700';
        if(style.italic)cell.style.fontStyle='italic';
        if(style.underline || style.strike)cell.style.textDecorationLine=[style.underline && 'underline',style.strike && 'line-through'].filter(Boolean).join(' ');
        if(style.vertical==='center'||style.vertical==='bottom'){
          cell.classList.add('sheet-valigned');
          cell.style.alignContent=style.vertical==='center'?'center':'end';
        }
        if(style.color)cell.style.color=style.color;
        if(style.fill)cell.style.backgroundColor=style.fill;
        const computed=workbook.Sheets[current().name];
        const rule=conditionalStyle(current(),{row:merge?.s.r??r,column:startCol},computed[key],computed);
        if(rule?.ink)cell.style.color=rule.ink;
        if(rule?.fill)cell.style.backgroundColor=rule.fill;
        if(rule?.bar){
          const {left,right,color,gradient}=rule.bar;
          if(right>left){
            cell.style.backgroundImage = gradient === false
              ? 'linear-gradient(to right,transparent '+left+'%, '+color+'44 '+left+'%, '+color+'44 '+right+'%, transparent '+right+'%)'
              : 'linear-gradient(to right,transparent '+left+'%, '+color+'52 '+left+'%, '+color+'1e '+right+'%, transparent '+right+'%)';
          }
          cell.classList.add('sheet-explicit-fill');
        }
        if(rule?.icon){
          const cfIcon=document.createElement('span');
          cfIcon.className='sheet-cf-icon';
          cfIcon.textContent=rule.icon.symbol;
          cfIcon.style.color=rule.icon.color;
          cell.prepend(cfIcon);
        }
        if(cell.style.backgroundColor)cell.classList.add('sheet-explicit-fill');
        if(style.align)cell.style.textAlign=style.align;
        if(style.fontSize)cell.style.fontSize=style.fontSize+'pt';
        if(style.fontName)cell.style.fontFamily=style.fontName;
        if(style.wrap)cell.classList.add('sheet-wrap');
        else if(!merge && computed[key]?.t==='s' && !source?.l && !source?.picture && !source?.sparkline && !source?.attachment && !source?.reminder && value){
          while(nextIndex<occupied.length && occupied[nextIndex]<=c)nextIndex++;
          if(style.wrapMode==='clip')cell.classList.add('sheet-clip-text');
          else {
            const width=cols.size(c),textWidth=textMeasure.width(value,style)-15;
            if(textWidth>width-15){
              let low=(occupied[nextIndex-2]??-1)+1,high=occupied[nextIndex]??columnCount;
              for(const span of merges){
                if(span.e.c<c)low=Math.max(low,span.e.c+1);
                if(span.s.c>c)high=Math.min(high,span.s.c);
              }
              if(c<horizontal.frozen)high=Math.min(high,horizontal.frozen);else low=Math.max(low,horizontal.frozen);
              const start=cols.start(c);
              const desired=style.align==='right'?width-8-textWidth:style.align==='center'?(width-textWidth)/2:7;
              const left=Math.max(desired,cols.start(low)-start+1),right=Math.min(desired+textWidth,cols.start(high)-start-1);
              const spill=document.createElement('span');
              spill.className='sheet-spill-text';spill.textContent=value;
              spill.style.left=left+'px';spill.style.width=Math.max(0,right-left)+'px';spill.style.textIndent=(desired-left)+'px';
              cell.classList.add('sheet-has-spill');cell.replaceChildren(spill);
            }
          }
        }
        if(merge){cell.setAttribute('aria-rowspan',String(merge.e.r-merge.s.r+1));cell.setAttribute('aria-colspan',String(merge.e.c-merge.s.c+1));}
        cell.dataset.address = key; cell.id = editorId + '-' + key;
        if(source?.l)showCellLink(cell,source,value);
        if(source?.picture?.data?.startsWith('data:image/')){
          const image=document.createElement('img');image.className='sheet-cell-picture';
          image.src=source.picture.data;image.alt=source.picture.name;image.draggable=false;
          cell.append(image);
        }
        if(source?.checkbox && source.t==='b')renderSheetCheckbox(cell,source,readOnly,checked=>{
          if(readOnly)return;
          select(position(key),false,false);
          change(()=>{source.v=checked;});grid.focus({preventScroll:true});
        });
        if(source?.sparkline)renderCellSparkline(cell,source.sparkline,current(),computed);
        if(source?.attachment)renderCellAttachment(cell,source.attachment,{readOnly,onRemove:()=>change(()=>{if(current().cells[key])delete current().cells[key].attachment;})});
        if(source?.reminder)renderCellReminder(cell,source.reminder,{
          readOnly,
          onToggle:()=>change(()=>{const targetCell=current().cells[key];if(targetCell?.reminder)targetCell.reminder.done=!targetCell.reminder.done;}),
          onEdit:()=>openCellReminderDialog({editor,sheet:current(),key,change})
        });
        if (current().validations?.length) {
          const point = position(key);
          const ddMeta = dropdownMetaAt(current(), point, model.sheets);
          if (ddMeta?.options?.length) {
            cellChoices(cell, ddMeta, value, picked => {
              select(point);
              change(()=>write(key, picked ? "'"+picked : ''));
              grid.focus({preventScroll:true});
            }, {readOnly});
          }
        }
        cell.setAttribute('aria-colindex',String(c+1));
        if (value) cell.title = value;
        const cellTop=merge?.s.r??r,cellBottom=merge?.e.r??r,cellLeft=merge?.s.c??c,cellRight=merge?.e.c??c;
        if (cellBottom>=rect.top && cellTop<=rect.bottom && cellRight>=rect.left && cellLeft<=rect.right) cell.setAttribute('aria-selected','true');
        if (cellTop<=active.row && active.row<=cellBottom && cellLeft<=active.column && active.column<=cellRight) cell.classList.add('sheet-active');
        if (workbook.Sheets[current().name]?.[key]?.t === 'n') cell.classList.add('sheet-number');
        row.append(cell);
      }
      fragment.append(row);
    }
    const corner = tile('presentation','sheet-corner','',left,top,gutter); fragment.append(corner);
    windowCells.replaceChildren(fragment);
    chartTools.draw(workbook,dimensions,rowsVisible,gutter,rowHeight);
    floatingImages.draw();
    if(dimensionDrag && dimensionDrag.size!==dimensionDrag.original){
      const {axis,visual,size}=dimensionDrag;
      const column=axis==='column';
      Object.assign(dimensionGuide.style,{
        left:(column?gutter+horizontal.start(visual)+size-1:left)+'px',
        top:(column?top:rowHeight+vertical.start(visual)+size-1)+'px',
        width:(column?1:grid.clientWidth)+'px',height:(column?grid.clientHeight:1)+'px'
      });
      dimensionGuide.dataset.axis=axis;dimensionGuide.dataset.size=Math.round(size)+' px';dimensionGuide.hidden=false;
    }else dimensionGuide.hidden=true;
    if (edit) {
      const cell = find('[data-address="'+edit.key+'"]');
      const inputStyle = edit.input.style;
      const {row,column} = position(edit.key);
      const index = rowsVisible ? rowsVisible.indexOf(row) : row;
      if (cell) Object.assign(inputStyle,{left:cell.style.left,top:cell.style.top,width:cell.style.width,minHeight:cell.style.height});
      else {
        inputStyle.left = gutter+horizontal.start(column)+'px';
        inputStyle.top = rowHeight+vertical.start(index)+'px';
      }
      const clipLeft = Math.max(0,left+gutter+(column<horizontal.frozen?0:horizontal.split)-parseFloat(inputStyle.left));
      const clipTop = Math.max(0,top+rowHeight+(index<vertical.frozen?0:vertical.split)-parseFloat(inputStyle.top));
      inputStyle.clipPath = clipTop || clipLeft ? 'inset('+clipTop+'px 0 0 '+clipLeft+'px)' : '';
    }
    syncSelectionOverlay();
  }
  function scheduleDraw() { if (!raf) raf = requestAnimationFrame(draw); }
  grid.addEventListener('scroll',scheduleDraw,{passive:true});
  const resize = new ResizeObserver(() => {
    if (grid.clientWidth !== viewportWidth || grid.clientHeight !== viewportHeight) scheduleDraw();
  });
  resize.observe(grid);
  function paint() { measure(); syncSelection(); draw(); syncStatusBar(); }
  let lastActiveTab,cancelTabRename;
  function syncTabScroll() {
    const overflow = tabs.scrollWidth > tabs.clientWidth + scrollBack.offsetWidth + scrollForward.offsetWidth + 1;
    scrollBack.hidden = scrollForward.hidden = !overflow;
    scrollBack.disabled = tabs.scrollLeft <= 1;
    scrollForward.disabled = tabs.scrollLeft + tabs.clientWidth >= tabs.scrollWidth - 1;
  }
  function revealTab(tab) {
    if (!tab) return;
    const viewport = tabs.getBoundingClientRect(), item = tab.getBoundingClientRect();
    if (item.left < viewport.left) tabs.scrollLeft -= viewport.left - item.left;
    else if (item.right > viewport.right) tabs.scrollLeft += item.right - viewport.right;
    syncTabScroll();
  }
  const tabResize = new ResizeObserver(() => {
    syncTabScroll();
    revealTab(tabs.querySelector('[aria-selected=true]'));
  });
  tabResize.observe(tabs);
  tabs.addEventListener('scroll',syncTabScroll,{passive:true});
  for (const [button,direction] of [[scrollBack,-1],[scrollForward,1]]) {
    button.onclick = () => {
      tabs.scrollLeft += direction * Math.max(55,tabs.clientWidth * 0.8);
      syncTabScroll();
    };
  }
  function showTabs() {
    const visible=visibleSheetIds();
    const hidden=readOnly?[]:model.order.filter(id=>model.sheets[id].hidden===1);
    const navIds=[...visible,...hidden];
    const changed = picker.length !== navIds.length || tabs.childElementCount!==visible.length ||
      navIds.some((id,i)=>picker.options[i].value!==id || picker.options[i].textContent!==model.sheets[id].name);
    if (changed) {
      const focused = tabs.contains(document.activeElement);
      tabs.replaceChildren(...visible.map(id => {
        const tab = document.createElement('button');
        tab.type='button'; tab.setAttribute('role','tab'); tab.dataset.sheet=id;
        tab.draggable = !readOnly;
        tab.setAttribute('aria-haspopup','menu');tab.setAttribute('aria-expanded','false');tab.setAttribute('aria-controls',tabMenu.id);
        tab.textContent = tab.title = model.sheets[id].name;
        return tab;
      }));
      picker.replaceChildren(...visible.map(id => new Option(model.sheets[id].name,id)));
      if(hidden.length){
        const group=document.createElement('optgroup');group.label='取消隐藏工作表';
        group.append(...hidden.map(id => new Option(model.sheets[id].name,id)));picker.append(group);
      }
      if (focused) tabs.children[visible.indexOf(sheetId)]?.focus({preventScroll:true});
    }
    for(const tab of tabs.children){
      const sheetObj=model.sheets[tab.dataset.sheet];
      const color=sheetObj.tabColor;
      if(/^#[\da-f]{6}$/i.test(color))tab.style.setProperty('--sheet-tab-color',color);else tab.style.removeProperty('--sheet-tab-color');
      tab.classList.toggle('is-sheet-protected', Boolean(sheetObj.protected));
    }
    if (changed || lastActiveTab !== sheetId) {
      lastActiveTab = sheetId;
      for (const tab of tabs.children) {
        const active = tab.dataset.sheet === sheetId;
        tab.tabIndex = active ? 0 : -1;
        tab.setAttribute('aria-selected',String(active));
      }
      picker.value = sheetId;
      syncTabScroll();
      revealTab(tabs.children[visible.indexOf(sheetId)]);
    }
  }
  function reveal(target = active) {
    const index = rowsVisible ? rowsVisible.indexOf(target.row) : target.row;
    if (index < 0) return;
    const {rows,cols,rowCount,columnCount,frozenRows,frozenColumns}=dimensions;
    function scrollToCell(axis,count,frozen,which,scroll,viewport) {
      const pane = freezeAxis(axis,count,frozen,scroll,viewport);
      if (which < pane.frozen) return scroll;
      const start = axis.start(which), end = start+axis.size(which);
      if (start < scroll+pane.split) return start-pane.split;
      if (end > scroll+viewport) return end-viewport;
      return scroll;
    }
    grid.scrollLeft = scrollToCell(cols,columnCount,frozenColumns,target.column,grid.scrollLeft,grid.clientWidth-gutter);
    grid.scrollTop = scrollToCell(rows,rowCount,frozenRows,index,grid.scrollTop,grid.clientHeight-rowHeight);
  }
  function select(point,extend=false,scroll=true) {
    if(axisSelection){
      axisSelection=null;
      for(const node of grid.querySelectorAll('.sheet-heading[aria-selected]'))node.removeAttribute('aria-selected');
    }
    if(!extend&&!rowsVisible){
      const range=current().merges?.find(m=>m.s.r<=point.row&&point.row<=m.e.r&&m.s.c<=point.column&&point.column<=m.e.c);
      if(range)point={row:range.s.r,column:range.s.c};
    }
    const clamped = {row:clamp(point.row,0,rowLimit-1), column:clamp(point.column,0,columnLimit-1)};
    if (extend) {
      focus = clamped;
      active = {...anchor};
    } else {
      active = clamped;
      anchor = {...active};
      focus = {...active};
    }
    syncSelection();
    if (scroll) { fitGridToSelection(); reveal(extend ? focus : active); draw(); return; }
    // Keep the cell under the pointer mounted through pointerup/click/dblclick.
    const rect = visualSelectionRect();
    if(viewOptions.highlightRowColumn)highlightHeaders();
    syncHeaderSelection(rect);
    for (const cell of windowCells.querySelectorAll('[data-address]')) {
      const {row,column} = position(cell.dataset.address);
      const rowSpan = Number(cell.getAttribute('aria-rowspan')) || 1;
      const colSpan = Number(cell.getAttribute('aria-colspan')) || 1;
      const cellBottom = row + rowSpan - 1, cellRight = column + colSpan - 1;
      if(viewOptions.highlightRowColumn)highlightCell(cell,row,column,rowSpan,colSpan);
      cell.classList.toggle('sheet-active', row <= active.row && active.row <= cellBottom && column <= active.column && active.column <= cellRight);
      const selected = cellBottom >= rect.top && row <= rect.bottom && cellRight >= rect.left && column <= rect.right;
      if (selected) cell.setAttribute('aria-selected','true');
      else cell.removeAttribute('aria-selected');
    }
    syncSelectionOverlay();
  }
  function stepWithinSelection(rowStep,colStep) {
    if(axisSelection)return false;
    const rect=selectionRect();
    if(rect.top===rect.bottom && rect.left===rect.right)return false;
    let r=active.row,c=active.column;
    if(colStep){
      c+=colStep;
      if(c>rect.right){c=rect.left;r=r+1>rect.bottom?rect.top:r+1;}
      else if(c<rect.left){c=rect.right;r=r-1<rect.top?rect.bottom:r-1;}
    }else if(rowStep){
      r+=rowStep;
      if(r>rect.bottom){r=rect.top;c=c+1>rect.right?rect.left:c+1;}
      else if(r<rect.top){r=rect.bottom;c=c-1<rect.left?rect.right:c-1;}
    }
    active={row:r,column:c};
    syncSelection();
    reveal(active);
    draw();
    return true;
  }
  function move(rowStep,colStep,extend=false) {
    const base = extend ? focus : active;
    const merge=!extend&&!rowsVisible&&current().merges?.find(m=>m.s.r===base.row&&m.s.c===base.column);
    if(merge&&rowStep>0)rowStep+=merge.e.r-merge.s.r;
    if(merge&&colStep>0)colStep+=merge.e.c-merge.s.c;
    let row = base.row+rowStep;
    if (rowsVisible && rowStep) row = rowsVisible[clamp(rowsVisible.indexOf(base.row)+rowStep,0,rowsVisible.length-1)] ?? base.row;
    const column=base.column+colStep;
    const target=!extend&&!rowsVisible&&current().merges?.find(m=>m.s.r<=row&&row<=m.e.r&&m.s.c<=column&&column<=m.e.c);
    select(target?{row:target.s.r,column:target.s.c}:{row,column},extend);
  }
  function change(action,validateValues=true) {
    if (readOnly || destroyed) return;
    if(dimensionDrag)endDimensionDrag(false,false);
    const before = copy(model), previousSheet=sheetId, previousWorkbook=workbook;
    action();
    for(const [id,oldSheet] of Object.entries(before.sheets)){
      const next=model.sheets[id];
      if(oldSheet.protected && next?.protected){
        const keys=new Set([...Object.keys(oldSheet.cells),...Object.keys(next.cells||{})]);
        const altered=Array.from(keys).some(key=>JSON.stringify(oldSheet.cells[key])!==JSON.stringify(next.cells[key]));
        if(altered){model=before;sheetId=previousSheet;showTabs();paint();notify('当前工作表已受保护，请先取消工作表保护');return false;}
      }
      const locks=oldSheet.entryLocks;
      if(!locks?.length)continue;
      const keys=new Set([...Object.keys(oldSheet.cells),...Object.keys(next?.cells||{})]);
      const altered=!next||Array.from(keys).some(key=>{
        const p=position(key);
        return p&&locks.some(r=>p.row>=r.top&&p.row<=r.bottom&&p.column>=r.left&&p.column<=r.right)
          &&JSON.stringify(oldSheet.cells[key])!==JSON.stringify(next.cells[key]);
      });
      if(altered){model=before;sheetId=previousSheet;showTabs();paint();notify('修改涉及受保护的单元格，请先解除选区保护');return false;}
    }
    calculate();
    const invalid=validateValues && changedValueError(before,model,workbook);
    if(invalid){
      model=before;sheetId=previousSheet;workbook=previousWorkbook;
      showTabs();paint();notify(invalid);status.dataset.validationError='';return false;
    }
    if(status.hasAttribute('data-validation-error'))notify('');
    undo.push(before); if (undo.length > 35) undo.shift();
    redo.length=0;
    showTabs(); paint(); refreshActivity?.(); onChange();return true;
  }
  function undoOrRedo(from,to) {
    if (readOnly || destroyed || !from.length) return;
    if(dimensionDrag)endDimensionDrag(false,false);
    to.push(model); model=from.pop();
    if (!model.sheets[sheetId] || model.sheets[sheetId].hidden) sheetId=visibleSheetIds()[0]||model.order[0];
    calculate(); showTabs(); paint(); refreshActivity?.(); onChange();
  }
  function write(key,text) {
    const cell=inputCell(text,current().cells[key]||inheritedCell(current(),position(key)),model.date1904);
    if (cell) current().cells[key]=cell; else delete current().cells[key];
  }
  function selectedKeys(action) {
    const rect=selectionRect();
    if ((rect.bottom-rect.top+1)*(rect.right-rect.left+1)>100000) {notify('请缩小选区后重试');return;}
    for (let r=rect.top;r<=rect.bottom;r++) {
      if (rowsVisible && !rowsVisible.includes(r)) continue;
      for(let c=rect.left;c<=rect.right;c++) action(address(r,c));
    }
  }
  function finishEdit(save=true) {
    if (!edit) return;
    formulaAssist.hide();
    formulaRefDrag=null;
    const {key,initial,input}=edit; edit=null;
    const value=input.value; input.remove();
    if (save && value!==initial && !change(()=>write(key,value)))return false;
    syncSelection();autofill.sync();
  }
  function lineBreak(event) {
    if(event.key!=='Enter' || !event.altKey)return false;
    event.preventDefault();event.stopPropagation();
    const field=event.currentTarget;
    // Use the browser editing operation so the break can be undone while typing.
    if(!document.execCommand('insertText',false,'\n')){
      field.setRangeText('\n',field.selectionStart,field.selectionEnd,'end');
      field.dispatchEvent(new Event('input',{bubbles:true}));
    }
    return true;
  }
  function beginEdit(initialText) {
    if (readOnly || edit) return;
    const key=keyAt();
    if(locked(current(),active)){notify('该单元格受到保护');return;}
    const cell=find('[data-address="'+key+'"]'); if (!cell) return;
    const input=document.createElement('textarea');
    input.className='sheet-cell-input';input.rows=1;input.spellcheck=false;input.setAttribute('aria-label','编辑 '+key);
    input.value=cellInput(current().cells[key],XLSX,model.date1904);
    const initial=input.value;
    if(initialText!=null)input.value=initialText;
    const appearance=getComputedStyle(cell);
    Object.assign(input.style,{left:cell.style.left,top:cell.style.top,width:cell.style.width,minHeight:cell.style.height,
      maxHeight:Math.max(rowHeight,grid.clientHeight-rowHeight)+'px',fontFamily:appearance.fontFamily,fontSize:appearance.fontSize,
      fontWeight:appearance.fontWeight,fontStyle:appearance.fontStyle,color:appearance.color,textAlign:appearance.textAlign});
    edit={key,initial,input}; plane.append(input); input.focus({preventScroll:true});
    input.setSelectionRange(input.value.length,input.value.length);
    formula.value=input.value;
    function alignEditor(){
      if(appearance.alignContent!=='center'&&appearance.alignContent!=='end')return;
      input.style.lineHeight=appearance.lineHeight;
      input.style.paddingBlock='0px';
      const min=input.style.minHeight;
      input.style.minHeight='0px';
      const content=input.scrollHeight;input.style.minHeight=min;
      const free=Math.max(0,parseFloat(min)-2-content);
      input.style.paddingTop=(appearance.alignContent==='center'?free/2:free)+'px';
    }
    alignEditor();autofill.sync();
    input.oninput=()=>{alignEditor();formula.value=input.value;formulaAssist.update(input);onChange();};
    if (initialText != null && initialText !== initial) { formulaAssist.update(input); onChange(); }
    input.onblur=()=>{formulaAssist.hide();finishEdit();};
    input.onkeydown=e=>{
      if(e.isComposing || e.keyCode===229 || lineBreak(e)) return;
      if(formulaAssist.handleKeydown(e)) return;
      if(!['Escape','Enter','Tab'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      const cancelled=e.key==='Escape' && input.value!==initial;
      if(finishEdit(e.key!=='Escape')===false){grid.focus({preventScroll:true});return;}
      if(cancelled)onChange();
      if(e.key==='Enter'){if(!stepWithinSelection(e.shiftKey?-1:1,0))move(e.shiftKey?-1:1,0);}
      if(e.key==='Tab'){if(!stepWithinSelection(0,e.shiftKey?-1:1))move(0,e.shiftKey?-1:1);}
      grid.focus({preventScroll:true});
    };
  }
  let formulaBase = '';
  formula.onfocus=()=>{formulaBase=formula.value;};
  formula.oninput=()=>{if(!readOnly){formulaAssist.update(formula);onChange();}};
  function commitFormula() {
    if(!readOnly && formula.value!==formulaBase) {
      const value=formula.value;
      if(change(()=>write(keyAt(),value)))formulaBase=value;
      else formula.value=formulaBase=cellInput(current().cells[keyAt()],XLSX,model.date1904);
    }
  }
  formula.onblur=()=>{formulaAssist.hide();formulaRefDrag=null;commitFormula();formula.scrollTop=0;formula.scrollLeft=0;};
  formula.onkeydown=e=>{
    if(e.isComposing || e.keyCode===229 || (!readOnly && lineBreak(e))) return;
    if(!readOnly && formulaAssist.handleKeydown(e)) return;
    if(!['Enter','Escape'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    if(e.key==='Escape') {
      const cancelled=formula.value!==formulaBase;
      formula.value=formulaBase;
      if(cancelled)onChange();
    }
    else commitFormula();
    grid.focus({preventScroll:true});
  };
  coordinate.onfocus=()=>coordinate.select();
  coordinate.onkeydown=e=>{
    if(e.key!=='Enter') return;
    e.preventDefault(); const target=position(coordinate.value.trim().toUpperCase());
    if(target) { if(rowsVisible && !rowsVisible.includes(target.row)){columnFilter.clear();measure();notify('');} select(target); grid.focus({preventScroll:true}); }
    else {notify('请输入有效的单元格地址，例如 A1');coordinate.select();}
  };
  function addDimensionHandle(heading,axis,index){
    heading.dataset.sheetIndex=String(index);
    if(axisSelection?.axis===axis && index>=Math.min(axisSelection.first,axisSelection.last) && index<=Math.max(axisSelection.first,axisSelection.last))heading.setAttribute('aria-selected','true');
    if(readOnly)return;
    const specs=current()[axis==='row'?'rows':'columns']||[];
    if(specs[index]?.level && !specs[index-1]?.level){
      const toggle=document.createElement('button'),collapsed=!!specs[index].collapsed;
      toggle.type='button';toggle.className='sheet-outline-toggle';toggle.textContent=collapsed?'+':'−';
      toggle.setAttribute('aria-label',(collapsed?'展开':'折叠')+(axis==='row'?'行':'列')+'分组');
      toggle.onpointerdown=e=>e.stopPropagation();
      toggle.onclick=e=>{e.stopPropagation();change(()=>{
        const first=specs[index];first.collapsed=!collapsed;
        for(let i=index+1;specs[i]?.level;i++){
          if(!collapsed&&!specs[i].hidden){specs[i].hidden=true;specs[i].outlineHidden=true;}
          else if(collapsed&&specs[i].outlineHidden){delete specs[i].hidden;delete specs[i].outlineHidden;}
        }
      });};heading.append(toggle);
    }
    const handle=document.createElement('span');
    handle.dataset.sheetResize=axis;handle.dataset.sheetIndex=String(index);
    handle.setAttribute('aria-hidden','true');
    handle.title=axis==='column'?'拖动调整列宽，双击按内容自适应':'拖动调整行高，双击按内容自适应';
    heading.append(handle);
  }
  function previewDimension(){
    const drag=dimensionDrag;
    if(!drag || drag.rendered===drag.size || (drag.rendered===undefined && drag.size===drag.original))return;
    const {visual,size}=drag;
    if(drag.axis==='column'){
      dimensions.widths.set(visual,size);
      dimensions.cols=sheetAxis(dimensions.columnCount,cellWidth,dimensions.widths);
      plane.style.width=gutter+dimensions.cols.start(dimensions.columnCount)+'px';
    }else{
      dimensions.heights.set(visual,size);
      dimensions.rows=sheetAxis(dimensions.rowCount,rowHeight,dimensions.heights);
      plane.style.height=rowHeight+dimensions.rows.start(dimensions.rowCount)+'px';
    }
    drag.rendered=size;
  }
  function onDimensionEdge(event,header,axis) {
    const box=header.getBoundingClientRect();
    const distance=axis==='column'?box.right-event.clientX:box.bottom-event.clientY;
    return !!event.target.closest('[data-sheet-resize]') || (distance>=0 && distance<=7*viewTools.getZoom()/100);
  }
  function startDimensionDrag(event){
    if(readOnly || event.button!==0 || event.isPrimary===false)return false;
    const header=event.target.closest('.sheet-heading[data-sheet-index]');
    if(!header)return false;
    const axis=header.getAttribute('role')==='columnheader'?'column':'row';
    const column=axis==='column', coordinate=column?event.clientX:event.clientY;
    if(!onDimensionEdge(event,header,axis))return false;
    event.preventDefault();event.stopPropagation();
    const index=Number(header.dataset.sheetIndex);
    finishEdit();grid.focus({preventScroll:true});
    const visual=column || !rowsVisible?index:rowsVisible.indexOf(index);
    if(visual<0)return true;
    const original=(column?dimensions.cols:dimensions.rows).size(visual);
    try{grid.setPointerCapture(event.pointerId);}catch{return true;}
    dimensionDrag={pointerId:event.pointerId,sheet:current(),axis,index,visual,coordinate,original,size:original};
    grid.dataset.resizing=axis;pointerDown=false;
    window.addEventListener('blur',cancelDimensionDrag);
    return true;
  }
  function updateDimensionDrag(event){
    const drag=dimensionDrag;
    const delta=Math.round(((drag.axis==='column'?event.clientX:event.clientY)-drag.coordinate)*100/viewTools.getZoom());
    const size=delta===0?drag.original:clamp(Math.round(drag.original+delta),minimumDimension,dimensionLimit[drag.axis]);
    if(size!==drag.size){drag.size=size;scheduleDraw();}
  }
  function cancelDimensionDrag(){endDimensionDrag(false);}
  function endDimensionDrag(commit,repaint=true){
    const drag=dimensionDrag;
    if(!drag)return;
    dimensionDrag=null;
    delete grid.dataset.resizing;dimensionGuide.hidden=true;
    window.removeEventListener('blur',cancelDimensionDrag);
    if(grid.hasPointerCapture(drag.pointerId))grid.releasePointerCapture(drag.pointerId);
    if(commit && current()===drag.sheet && drag.size!==drag.original){
      change(()=>writeDimension(drag.sheet,drag.axis,drag.index,drag.size));
    }else if(repaint && drag.rendered!==undefined){paint();}
  }
  let dragScrollRaf = 0, lastDragClient = null;
  function findAxisIndex(axisHelper, count, offset) {
    if (offset <= 0 || count <= 1) return 0;
    let lo = 0, hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (axisHelper.start(mid + 1) <= offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function pointFromClient(clientX, clientY) {
    const hit = document.elementFromPoint(clientX, clientY)?.closest?.('[data-address]');
    if (hit && grid.contains(hit)) return position(hit.dataset.address);
    if (!dimensions) return null;
    const zoom = viewTools.getZoom() / 100;
    const rect = grid.getBoundingClientRect();
    const localX = (clientX - rect.left) / zoom;
    const localY = (clientY - rect.top) / zoom;
    const { rowCount, columnCount, rows, cols, frozenRows, frozenColumns } = dimensions;
    const horiz = freezeAxis(cols, columnCount, frozenColumns, grid.scrollLeft, Math.max(0, grid.clientWidth - gutter));
    const vert = freezeAxis(rows, rowCount, frozenRows, grid.scrollTop, Math.max(0, grid.clientHeight - rowHeight));
    const xInPane = localX - gutter;
    const colOffset = xInPane < horiz.split ? Math.max(0, xInPane) : Math.max(0, xInPane + grid.scrollLeft);
    const yInPane = localY - rowHeight;
    const rowOffset = yInPane < vert.split ? Math.max(0, yInPane) : Math.max(0, yInPane + grid.scrollTop);
    const col = clamp(findAxisIndex(cols, columnCount, colOffset), 0, columnLimit - 1);
    const visRow = clamp(findAxisIndex(rows, rowCount, rowOffset), 0, Math.max(0, rowCount - 1));
    const row = rowsVisible ? (rowsVisible[visRow] ?? active.row) : visRow;
    return { row, column: col };
  }
  function extendSelectionAtClient(clientX, clientY) {
    if (axisSelection) {
      const hit = document.elementFromPoint(clientX, clientY)?.closest?.('[role=' + axisSelection.axis + 'header]');
      if (hit && grid.contains(hit) && Number(hit.dataset.sheetIndex) !== axisSelection.last) {
        selectAxis(axisSelection.axis, Number(hit.dataset.sheetIndex), true);
      }
      return;
    }
    const pt = pointFromClient(clientX, clientY);
    if (pt && (pt.row !== focus.row || pt.column !== focus.column)) select(pt, true, false);
  }
  function tickSelectionAutoScroll() {
    dragScrollRaf = 0;
    if (!pointerDown || !lastDragClient) return;
    const zoom = viewTools.getZoom() / 100;
    const rect = grid.getBoundingClientRect();
    const minX = rect.left + gutter * zoom, minY = rect.top + rowHeight * zoom;
    const dx = lastDragClient.x > rect.right - 8 ? Math.min(28, Math.ceil((lastDragClient.x - (rect.right - 8)) * 0.45) + 6)
      : lastDragClient.x < minX ? -Math.min(28, Math.ceil((minX - lastDragClient.x) * 0.45) + 6) : 0;
    const dy = lastDragClient.y > rect.bottom - 8 ? Math.min(28, Math.ceil((lastDragClient.y - (rect.bottom - 8)) * 0.45) + 6)
      : lastDragClient.y < minY ? -Math.min(28, Math.ceil((minY - lastDragClient.y) * 0.45) + 6) : 0;
    if (!dx && !dy) return;
    const prevLeft = grid.scrollLeft, prevTop = grid.scrollTop;
    if (dx) grid.scrollLeft = Math.max(0, grid.scrollLeft + dx);
    if (dy) grid.scrollTop = Math.max(0, grid.scrollTop + dy);
    if (grid.scrollLeft !== prevLeft || grid.scrollTop !== prevTop) {
      draw();
      extendSelectionAtClient(lastDragClient.x, lastDragClient.y);
      dragScrollRaf = requestAnimationFrame(tickSelectionAutoScroll);
    }
  }
  function onWindowDragMove(e) {
    if (!pointerDown) return;
    if (!(e.buttons & 1)) { stopSelectionDrag(true); return; }
    lastDragClient = { x: e.clientX, y: e.clientY };
    extendSelectionAtClient(e.clientX, e.clientY);
    if (!dragScrollRaf) dragScrollRaf = requestAnimationFrame(tickSelectionAutoScroll);
  }
  function onWindowDragEnd() { stopSelectionDrag(true); }
  function onWindowDragCancel() { stopSelectionDrag(false); }
  function stopSelectionDrag(commitPaint = true) {
    if (dragScrollRaf) { cancelAnimationFrame(dragScrollRaf); dragScrollRaf = 0; }
    lastDragClient = null;
    window.removeEventListener('pointermove', onWindowDragMove);
    window.removeEventListener('pointerup', onWindowDragEnd);
    window.removeEventListener('pointercancel', onWindowDragCancel);
    window.removeEventListener('blur', onWindowDragCancel);
    if (pointerDown && commitPaint && paintFormat) finishPaint();
    pointerDown = false;
  }
  function startSelectionDrag() {
    pointerDown = true;
    window.addEventListener('pointermove', onWindowDragMove);
    window.addEventListener('pointerup', onWindowDragEnd);
    window.addEventListener('pointercancel', onWindowDragCancel);
    window.addEventListener('blur', onWindowDragCancel);
  }
  grid.onpointerdown=e=>{
    if(autofill.isDragging() || e.target.closest('.sheet-fill-handle'))return;
    if(dimensionDrag || startDimensionDrag(e))return;
    const target=e.target.closest('[data-address]');
    const formulaInput=!readOnly && (edit?.input || (document.activeElement===formula ? formula : null));
    if(target && e.button===0 && formulaInput && canAcceptCellReference(formulaInput.value,formulaInput.selectionStart ?? formulaInput.value.length)){
      e.preventDefault();
      const start=formulaInput.selectionStart ?? formulaInput.value.length;
      const end=formulaInput.selectionEnd ?? start;
      const addr=target.dataset.address;
      formulaInput.setRangeText(addr,start,end,'end');
      if(edit && formulaInput===edit.input)formula.value=edit.input.value;
      formulaAssist.hide();
      formulaRefDrag={input:formulaInput,start,end:start+addr.length,anchorAddr:addr};
      onChange();
      return;
    }
    const head=e.target.closest('.sheet-heading[data-sheet-index]');
    if(head && e.button===0){
      e.preventDefault();finishEdit();grid.focus({preventScroll:true});startSelectionDrag();
      selectAxis(head.getAttribute('role')==='rowheader'?'row':'column',Number(head.dataset.sheetIndex),e.shiftKey);
      return;
    }
    if(!target||e.button!==0) return;
    e.preventDefault(); finishEdit(); grid.focus({preventScroll:true}); startSelectionDrag();
    select(position(target.dataset.address),e.shiftKey,false);
  };
  grid.onpointermove=e=>{
    if(formulaRefDrag && (e.buttons&1)){
      const target=e.target.closest('[data-address]');
      if(target){
        const a=position(formulaRefDrag.anchorAddr),b=position(target.dataset.address);
        if(a && b){
          const r=bounds(a,b);
          const ref=r.top===r.bottom && r.left===r.right ? address(r.top,r.left) : address(r.top,r.left)+':'+address(r.bottom,r.right);
          formulaRefDrag.input.setRangeText(ref,formulaRefDrag.start,formulaRefDrag.end,'end');
          formulaRefDrag.end=formulaRefDrag.start+ref.length;
          if(edit && formulaRefDrag.input===edit.input)formula.value=edit.input.value;
        }
      }
      return;
    }
    if(dimensionDrag){
      if(e.pointerId===dimensionDrag.pointerId)updateDimensionDrag(e);
      return;
    }
  };
  grid.onpointerup=e=>{
    if(formulaRefDrag){formulaRefDrag.input.focus({preventScroll:true});formulaRefDrag=null;return;}
    if(dimensionDrag){if(e.pointerId===dimensionDrag.pointerId){updateDimensionDrag(e);endDimensionDrag(true);}return;}
    stopSelectionDrag(true);
  };
  grid.onpointercancel=e=>{if(e.pointerId===dimensionDrag?.pointerId)endDimensionDrag(false);stopSelectionDrag(false);};
  grid.addEventListener('lostpointercapture',e=>{
    if(e.pointerId===dimensionDrag?.pointerId && !grid.hasPointerCapture(e.pointerId))endDimensionDrag(false);
  });
  grid.ondblclick=e=>{
    if(readOnly)return;
    // Pointer capture while resizing can retarget the click to the grid itself.
    const hit=e.target===grid?document.elementFromPoint(e.clientX,e.clientY):e.target;
    const heading=hit?.closest('.sheet-heading[data-sheet-index]');
    if(heading){
      const axis=heading.getAttribute('role')==='columnheader'?'column':'row';
      if(onDimensionEdge(e,heading,axis)){
        e.preventDefault();
        fitDimension(axis,Number(heading.dataset.sheetIndex));
      }
    }else if(e.target.closest('[data-address]'))beginEdit();
  };
  grid.onkeydown=e=>{
    if (e.target!==grid || e.isComposing) return;
    if(dimensionDrag){
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();endDimensionDrag(false);}
      return;
    }
    if (paintFormat && ['Enter','Escape'].includes(e.key)) {e.preventDefault();finishPaint(e.key==='Enter');return;}
    const mod=e.ctrlKey||e.metaKey;
    if(e.key===' ' && (mod||e.shiftKey)){
      e.preventDefault();selectAxis(mod?'column':'row',mod?active.column:active.row);return;
    }
    if(!readOnly && (e.shiftKey&&e.key==='F2'||mod&&e.altKey&&e.key.toLowerCase()==='m')){
      e.preventDefault();runGridCommand(e.shiftKey?'note':'comment');return;
    }
    if(!readOnly && !mod && e.key===' ' && current().cells[keyAt()]?.checkbox){
      e.preventDefault();change(()=>{const c=current().cells[keyAt()];c.v=!c.v;});return;
    }
    if(mod&&!readOnly&&e.key.toLowerCase()==='v'&&(e.altKey||e.shiftKey)){
      e.preventDefault();void runClipboard(e.altKey?'formats':'values');return;
    }
    if (mod) {
      const key=e.key.toLowerCase();
      if(key==='z'||key==='y') {e.preventDefault();(key==='y'||e.shiftKey)?undoOrRedo(redo,undo):undoOrRedo(undo,redo);}
      if(key==='a') {e.preventDefault(); const used=usedRange(current());active={row:0,column:0};anchor={...active};select({row:used.lastRow,column:used.lastColumn},true);}
      if(!readOnly && ['b','i','u'].includes(key)) { e.preventDefault();toggleStyle({b:'bold',i:'italic',u:'underline'}[key]); }
      return;
    }
    const steps={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1],Tab:[0,e.shiftKey?-1:1]};
    if(steps[e.key]) {
      e.preventDefault();
      if(e.key==='Tab' && stepWithinSelection(...steps[e.key]))return;
      move(...steps[e.key],e.key!=='Tab'&&e.shiftKey);return;
    }
    if(e.key==='Delete'||e.key==='Backspace') {e.preventDefault();change(()=>selectedKeys(key=>write(key,'')));return;}
    if(e.key==='Enter'||e.key==='F2') {e.preventDefault();beginEdit();return;}
    if(!readOnly && (e.key.length===1||e.key==='Process')) {
      if(e.key!=='Process')e.preventDefault();
      beginEdit(e.key==='Process'?'':e.key);
    }
  };
  grid.oncopy=e=>{
    if(e.target!==grid || !e.clipboardData) return;
    const rect=selectionRect(), rows=[];
    if((rect.bottom-rect.top+1)*(rect.right-rect.left+1)>100000) {notify('请缩小复制选区');return;}
    for(let r=rect.top;r<=rect.bottom;r++) {
      if(rowsVisible && !rowsVisible.includes(r)) continue;
      const row=[]; for(let c=rect.left;c<=rect.right;c++)row.push(textAt(address(r,c))); rows.push(row);
    }
    const tsv=toTSV(rows);
    e.clipboardData.setData('text/plain',tsv);
    // A custom MIME marker avoids interpreting an unrelated plaintext paste
    // with identical displayed text as a formula copied inside this workbook.
    const marker=globalThis.crypto?.randomUUID?.() || Math.random().toString(36);
    const cells=[];
    for(let r=rect.top;r<=rect.bottom;r++){
      if(rowsVisible&&!rowsVisible.includes(r))continue;
      const full=[],values=[];
      for(let c=rect.left;c<=rect.right;c++){
        const key=address(r,c),computed=workbook.Sheets[current().name][key];
        full.push(copy(current().cells[key]??null));
        values.push(computed?.v==null?null:{t:computed.t,v:computed.v});
      }
      cells.push({row:r,cells:full,values});
    }
    clipboard={marker,rect,cells,sheetId,cut:false,validations:copy(current().validations||[])};
    const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const table=rows.map(row=>'<tr>'+row.map(value=>'<td>'+escape(value)+'</td>').join('')+'</tr>').join('');
    e.clipboardData.setData('text/html','<table data-pm-selection="'+marker+'">'+table+'</table>');
    e.clipboardData.setData('application/x-pm-sheet-selection',marker);e.preventDefault();
  };
  function clearCutSource(){
    clipboard.cut=change(()=>selectedKeys(key=>{delete current().cells[key];}))===true;
  }
  grid.oncut=e=>{
    if(readOnly||e.target!==grid)return;
    const previous=clipboard;
    grid.oncopy(e);
    if(clipboard!==previous)clearCutSource();
  };
  function pasteRows(rows,internal,valuesOnly=false){
    if(rows.reduce((sum,row)=>sum+row.length,0)>100000) {notify('单次最多粘贴 100000 个单元格');return;}
    const origin=selectionRect();
    const firstVisible=rowsVisible?.findIndex(r=>r>=origin.top);
    if(rowsVisible && (firstVisible<0 || rowsVisible.length-firstVisible<rows.length)){notify('可见行不足，请缩小粘贴范围或清除筛选');return;}
    if(origin.top+rows.length>rowLimit || rows.some(row=>origin.left+row.length>columnLimit)){notify('粘贴内容超过工作表边界');return;}
    const moving=internal && clipboard.cut && !valuesOnly && model.sheets[clipboard.sheetId];
    const moved=new Map(),movedFormulas=new Set();
    const saved=change(()=>{
      rows.forEach((row,i)=>row.forEach((value,j)=>{
        const r=rowsVisible?rowsVisible[firstVisible+i]:origin.top+i,c=origin.left+j;
        const key=address(r,c);
        if(moving){
          moved.set(address(clipboard.cells[i].row,clipboard.rect.left+j),{row:r,column:c});
          if(value?.f)movedFormulas.add(key);
        }
        if(internal && valuesOnly){
          write(key,'');
          if(value){
            const target=current().cells[key] ||= {};
            Object.assign(target,{t:value.t,v:value.v});
          }
        }else if(!internal)write(key,valuesOnly&&value.startsWith('=')?"'"+value:value);
        else if(!value)delete current().cells[key];
        else {
          const cell=copy(value);
          if(cell.f && !moving)cell.f=translateFormula(cell.f,r-clipboard.cells[i].row,c-clipboard.rect.left-j);
          current().cells[key]=cell;
        }
      }));
      if(moving){
        const source=moving.name,target=current().name;
        for(const sheet of Object.values(model.sheets))for(const [key,cell] of Object.entries(sheet.cells)){
          if(cell.f)cell.f=followCutCells(cell.f,sheet===current()&&movedFormulas.has(key)?source:sheet.name,sheet.name,source,target,moved);
        }
      }
    });
    if(saved&&internal&&clipboard.cut)clipboard.cut=false;
  }
  function fromThisGrid(html){
    return !!clipboard && html.includes('data-pm-selection="'+clipboard.marker+'"');
  }
  grid.onpaste=e=>{
    if(readOnly||e.target!==grid||!e.clipboardData)return;
    e.preventDefault();
    const internal=clipboard && (e.clipboardData.getData('application/x-pm-sheet-selection')===clipboard.marker || fromThisGrid(e.clipboardData.getData('text/html')));
    pasteRows(internal?clipboard.cells.map(row=>row.cells):fromTSV(e.clipboardData.getData('text/plain')),internal);
  };
  async function runClipboard(action) {
    if(readOnly && action!=='copy' && action!=='image')return;
    grid.focus({preventScroll:true});
    if(action==='image'){
      const sheet=current();
      await copySelectionImage({editor,sheet,computed:workbook.Sheets[sheet.name],styleAt:key=>resolveStyle(sheet.cells[key]),textAt,
        area:selectionRect(),visible:rowsVisible,dimensions,gridlines:viewOptions.gridlines,notify,
        stillCurrent:()=>editor.isConnected&&current()===sheet});
      return;
    }
    if(action==='copy'||action==='cut'){
      const previous=clipboard;
      if(!document.execCommand('copy')||previous===clipboard){notify('请按 Ctrl / ⌘ + C 复制所选单元格');return;}
      if(action==='cut')clearCutSource();
      return;
    }
    const target=current(),key=keyAt(),start=address(anchor.row,anchor.column),end=address(focus.row,focus.column);
    const valuesOnly=action==='values',payload=await readSheetClipboard(editor,valuesOnly);
    if(!payload || !editor.isConnected || current()!==target || keyAt()!==key || address(anchor.row,anchor.column)!==start || address(focus.row,focus.column)!==end)return;
    const internal=fromThisGrid(payload.html);
    if(!internal&&!payload.text){notify('剪贴板中没有表格或文本');return;}
    const rows=internal?clipboard.cells.map(row=>valuesOnly?row.values:row.cells):fromTSV(payload.text);
    if(!['formats','formulas','validations','transpose'].includes(action))return pasteRows(rows,internal,valuesOnly);
    const origin=selectionRect(),visible=rowsVisible?.filter(r=>r>=origin.top);
    if(!internal && ['formats','validations'].includes(action)){notify('请先在本工作簿复制需要的格式或数据验证');return;}
    const width=rows.reduce((n,row)=>Math.max(n,row.length),0),transpose=action==='transpose';
    const h=transpose?width:rows.length,w=transpose?rows.length:width;
    if(h*w>100000 || origin.top+h>rowLimit || origin.left+w>columnLimit || visible&&visible.length<h){notify('粘贴区域超出范围');return;}
    change(()=>{
      rows.forEach((row,i)=>row.forEach((value,j)=>{
        const dr=transpose?j:i,dc=transpose?i:j,r=visible?visible[dr]:origin.top+dr,c=origin.left+dc,key=address(r,c);
        const sr=internal?clipboard.cells[i].row:0,sc=internal?clipboard.rect.left+j:0;
        if(action==='formats'){
          const cell=target.cells[key]||={t:'z'};
          for(const field of ['xf','style','z']){if(value?.[field]!=null)cell[field]=copy(value[field]);else delete cell[field];}
        }else if(action==='validations'){
          const rules=clipboard.validations.filter(rule=>rule.ranges.some(a=>sr>=a.top&&sr<=a.bottom&&sc>=a.left&&sc<=a.right));
          const areas=[{top:r,bottom:r,left:c,right:c}];
          replaceValidations(target,areas,null);
          for(const rule of rules)replaceValidations(target,areas,copy(rule),()=>false);
        }else if(action==='formulas'){
          if(internal&&value?.f)write(key,'='+translateFormula(value.f,r-sr,c-sc));
          if(!internal&&value.startsWith('='))write(key,value);
        }else if(!internal)write(key,value);
        else if(value){
          const cell=copy(value);if(cell.f)cell.f=translateFormula(cell.f,r-sr,c-sc);target.cells[key]=cell;
        }else delete target.cells[key];
      }));
    });
  }
  format.onchange=async()=>{
    if(readOnly)return;
    let value=format.value;
    if(value===customNumberFormat){
      const sheet=current();
      value=await openMacPrompt({title:'自定义数字格式',label:'格式代码',message:'例如 #,##0.00 或 0.0%。',
        defaultValue:sheet.cells[keyAt()]?.z || 'General',confirmText:'应用',validate:input=>validateNumberFormat(input,XLSX.SSF)});
      if(!editor.isConnected || current()!==sheet)return;
      if(value===null){syncSelection();grid.focus({preventScroll:true});return;}
    }
    change(()=>selectedKeys(key=>{const cell=current().cells[key]||{t:'z'};cell.z=value;current().cells[key]=cell;}));
    grid.focus({preventScroll:true});
  };
  const painter=find('[data-action=paint-format]');
  function finishPaint(apply=true) {
    const source=paintFormat;
    paintFormat=null;painter.setAttribute('aria-pressed','false');grid.classList.remove('sheet-painting');notify('');
    if(!apply||!source)return;
    change(()=>selectedKeys(key=>{
      const cell=current().cells[key] ||= {t:'z'};
      for(const field of ['xf','style','z']){
        if(source[field]===undefined)delete cell[field];else cell[field]=copy(source[field]);
      }
    }));
  }
  painter.onclick=()=>{
    if(paintFormat){finishPaint(false);return;}
    const source=current().cells[keyAt()] || {};
    paintFormat={xf:source.xf,style:source.style,z:source.z};
    painter.setAttribute('aria-pressed','true');grid.classList.add('sheet-painting');notify('请选择要应用格式的单元格');
    grid.focus({preventScroll:true});
  };
  find('[data-action=clear-format]').onclick=()=>{
    change(()=>{
      clearAxisFormat();
      selectedKeys(key=>{
      const cell=current().cells[key];
      if(cell){delete cell.xf;delete cell.style;delete cell.z;if(cell.t==='z'&&Object.keys(cell).length===1)delete current().cells[key];}
      });});grid.focus({preventScroll:true});
  };
  for(const button of editor.querySelectorAll('[data-number]'))button.onclick=()=>{
    format.value=button.dataset.number;format.onchange();
  };
  if(!readOnly)mountBorderPicker({group:find('[data-sheet-border-picker]'),editor,
    focusGrid:()=>grid.focus({preventScroll:true}),apply(mode,stroke){
      const patches=borderChanges(current(),selectionRect(),rowsVisible,mode,stroke,resolveStyle);
      if(!patches){notify('请缩小选区后重试');return;}
      if(!patches.size)return;
      change(()=>{
        for(const [key,patch] of patches){
          const cell=current().cells[key] ||= {t:'z'};
          cell.style={...cell.style,border:{...cell.style?.border,...patch}};
        }
      });
    }});
  for(const button of editor.querySelectorAll('[data-decimals]'))button.onclick=()=>{
    if(readOnly)return;
    const patches=new Map();
    selectedKeys(key=>{
      const source=workbook.Sheets[current().name]?.[key],format=source?.z || 'General';
      const next=adjustDecimals(format,Number(button.dataset.decimals),source?.v,XLSX.SSF.is_date);
      if(next!==format)patches.set(key,next);
    });
    if(patches.size)change(()=>{
      for(const [key,z] of patches)(current().cells[key] ||= {t:'z'}).z=z;
    });
    grid.focus({preventScroll:true});
  };
  function clearAxisFormat(){
    if(!axisSelection)return;
    const {axis,first,last}=axisSelection,specs=current()[axis==='row'?'rows':'columns'];
    for(let i=Math.min(first,last);i<=Math.max(first,last);i++)if(specs?.[i])delete specs[i].cellFormat;
  }
  function applyStyle(key,value,focusGrid=true) {
    const sheet=current();
    change(()=>{
      function apply(address){
        const cell=sheet.cells[address] ||= {t:'z',...inheritedCell(sheet,position(address))};
        cell.style={...cell.style,[key]:value};
      }
      if(!axisSelection){selectedKeys(apply);return;}
      const {axis,first,last}=axisSelection,lo=Math.min(first,last),hi=Math.max(first,last);
      const specs=sheet[axis==='row'?'rows':'columns']||=[];
      for(let i=lo;i<=hi;i++){
        const spec=specs[i]||={},base=spec.cellFormat||={};
        base.style={...base.style,[key]:value};
      }
      for(const address of Object.keys(sheet.cells)){const index=position(address)[axis];if(index>=lo&&index<=hi)apply(address);}
    });
    if(focusGrid) grid.focus({preventScroll:true});
  }
  function toggleStyle(key) { applyStyle(key,!resolveStyle(current().cells[keyAt()]||inheritedCell(current(),active))[key]); }
  for(const button of editor.querySelectorAll('[data-style]'))button.onclick=()=>toggleStyle(button.dataset.style);
  for(const button of editor.querySelectorAll('[data-vertical]'))button.onclick=()=>applyStyle('vertical',button.dataset.vertical);
  if (!readOnly) mountSheetColors(editor,applyStyle);
  for(const button of editor.querySelectorAll('[data-flow]'))button.onclick=()=>{
    const mode=button.dataset.flow;
    if(readOnly)return;
    change(()=>selectedKeys(key=>{
      const cell=current().cells[key] ||= {t:'z'};
      cell.style={...cell.style,wrap:mode==='wrap',wrapMode:mode};
    }));grid.focus({preventScroll:true});
  };
  find('[data-sheet-font]').onchange=e=>applyStyle('fontName',e.target.value);
  find('[data-sheet-size]').onchange=async e=>{
    if(e.target.value==='__custom_size__'){
      const cur=resolveStyle(current().cells[keyAt()]).fontSize || 10;
      const raw=await openMacPrompt({title:'自定义字号',label:'字号 (6 - 400)',defaultValue:String(cur),inputType:'number',confirmText:'应用',validate:v=>{const n=Number(v);return Number.isFinite(n)&&n>=6&&n<=400?'':'请输入 6 到 400 之间的数字';}});
      if(raw!=null && editor.isConnected){
        const pt=Math.round(Number(raw)*10)/10;
        if(![...e.target.options].some(o=>o.value===String(pt)))e.target.insertBefore(new Option(String(pt),String(pt)),e.target.querySelector('[value="__custom_size__"]'));
        e.target.value=String(pt);
        applyStyle('fontSize',pt);
      }else syncSelection();
      return;
    }
    applyStyle('fontSize',Number(e.target.value)||0);
  };
  find('[data-sheet-merge]').onchange=async e=>{
    const action=e.target.value;e.target.value='';
    if (readOnly || !action) return;
    if (rowsVisible) {notify('请先清除行筛选，再合并或拆分单元格');return;}
    const rect=selectionRect(),sheet=current(),sourceWorkbook=workbook;
    const plan=planMerge(sheet,rect,action);
    if(plan.error){notify(plan.error);grid.focus({preventScroll:true});return;}
    if(!plan.apply){grid.focus({preventScroll:true});return;}
    if(plan.lost){
      const kept=action==='across'?'每行最左侧':action==='down'?'每列最上方':'左上角';
      const message='合并后保留'+kept+'单元格的内容。另有 '+plan.lost+' 个单元格的内容（含图片、链接或批注）将被清除。';
      if(!await openMacConfirm({title:'合并单元格',message,confirmText:'合并'}))return;
      if(!editor.isConnected||current()!==sheet||workbook!==sourceWorkbook)return;
    }
    change(()=>{
      plan.apply();
      if(action!=='split'){
        active={row:rect.top,column:rect.left};
        anchor={...active};
        focus=plan.groupCount>1?{row:rect.bottom,column:rect.right}:{...active};
      }
    });
    grid.focus({preventScroll:true});
  };
  function headerSize(axis,index) {
    if(axis==='column')return dimensions.cols.size(index);
    const visual=rowsVisible?rowsVisible.indexOf(index):index;
    return visual<0 ? rowHeight : dimensions.rows.size(visual);
  }
  function fitDimension(axis,index,batch=false) {
    if(readOnly)return;
    const sheet=current(), isColumn=axis==='column';
    const visible=rowsVisible && isColumn ? new Set(rowsVisible) : null;
    const merges=rowsVisible?[]:(sheet.merges||[]).filter(range=>isColumn?
      range.s.c<=index && index<=range.e.c:range.s.r<=index && index<=range.e.r);
    let size=0;
    for(const [key,cell] of Object.entries(sheet.cells)){
      const p=position(key);
      if(!p || p[axis]!==index || sheet.rows?.[p.row]?.hidden || sheet.columns?.[p.column]?.hidden || (visible && !visible.has(p.row)))continue;
      const merge=merges.find(m=>m.s.r<=p.row&&p.row<=m.e.r&&m.s.c<=p.column&&p.column<=m.e.c);
      if(merge && (merge.s.r!==p.row || merge.s.c!==p.column || (isColumn?merge.s.c!==merge.e.c:merge.s.r!==merge.e.r)))continue;
      const text=textAt(key);
      if(!text)continue;
      const style=resolveStyle(cell);
      if(isColumn){
        const dropdown=sheet.validations?.length && dropdownAt(sheet,p);
        size=Math.max(size,textMeasure.width(text,style)+(dropdown?20:0));
      }else{
        const width=dimensions.cols.start((merge?.e.c??p.column)+1)-dimensions.cols.start(p.column);
        size=Math.max(size,textMeasure.height(text,style,width));
      }
    }
    const value=clamp(size || (isColumn?cellWidth:rowHeight),minimumDimension,dimensionLimit[axis]);
    if(headerSize(axis,index)!==value){if(batch)writeDimension(sheet,axis,index,value);else change(()=>writeDimension(sheet,axis,index,value));}
  }
  async function resizeSelection(action,headerIndex) {
    if(readOnly)return;
    const sheet=current(), rect=selectionRect(), isColumn=action==='column-width';
    const first=headerIndex??(isColumn?rect.left:rect.top), last=headerIndex??(isColumn?rect.right:rect.bottom);
    if(last-first>=10000){notify('请缩小行列选区后重试');return;}
    const axis=isColumn?'column':'row';
    if(action==='auto-height'){
      change(()=>{for(let i=first;i<=last;i++){const spec=sheet.rows?.[i];if(spec){delete spec.hpx;delete spec.hpt;}}});
    } else {
      const title=isColumn?'设置列宽':'设置行高',limit=dimensionLimit[axis];
      const value=await openMacPrompt({title,label:'像素',defaultValue:String(Math.round(headerSize(axis,first))),confirmText:'应用',
        validate:input=>/^\d+$/.test(input)&&Number(input)>=minimumDimension&&Number(input)<=limit?'':'请输入 '+minimumDimension+' 至 '+limit+' 之间的整数'});
      if(!value||!editor.isConnected||current()!==sheet)return;
      change(()=>{
        for(let i=first;i<=last;i++)writeDimension(sheet,axis,i,Number(value));
      });
    }
    grid.focus({preventScroll:true});
  }
  const closeSizeMenu=mountGridMenu({editor,grid,run:runGridCommand,enabled:id=>
    (!readOnly||['copy','image','details','link','history'].includes(id)) &&
    (id!=='protect'||canManageProtection()) && (id!=='link'||!!selectionLink) && (id!=='history'||!!cellHistory),
    prepare(target){
      finishEdit();
      let axis=null,index;
      if(target.hasAttribute('data-sheet-index')){
        axis=target.getAttribute('role')==='rowheader'?'row':'column';index=Number(target.dataset.sheetIndex);
        if(axisSelection?.axis!==axis || index<Math.min(axisSelection.first,axisSelection.last)||index>Math.max(axisSelection.first,axisSelection.last))selectAxis(axis,index);
      }else{
        const p=position(target.dataset.address);
        if(!p)return;
        const r=selectionRect(true);
        if(axisSelection||p.row<r.top||p.row>r.bottom||p.column<r.left||p.column>r.right)select(p,false,false);
      }
      const rect=selectionRect(),first=axis==='row'?rect.top:rect.left,last=axis==='row'?rect.bottom:rect.right;
      const specs=current()[axis==='row'?'rows':'columns']||[];
      return {axis,first,last,label:axis==='row'?'行操作':axis==='column'?'列操作':'单元格操作',
        items:gridCommands(axis,axis?Math.round(headerSize(axis,index)):0,axis?last-first+1:1,
          specs[first-1]?.hidden||specs[last+1]?.hidden||specs.slice(first,last+1).some(s=>s?.hidden),!!specs[index]?.level,rect)};
    }});
  async function runGridCommand(id,ctx={}) {
    const sheet=current(),rect=selectionRect(),{axis,first,last}=ctx;
    if(['copy','image','cut','paste','values','formats','formulas','validations','transpose'].includes(id))return runClipboard(id);
    if(id==='history')return cellHistory?.(sheet.name,keyAt(),XLSX);
    if(id==='link')return selectionLink?.(sheetId,rect);
    if(id==='details'){
      const cell=sheet.cells[keyAt()];
      return openMacConfirm({title:sheet.name+' · '+keyAt(),message:[textAt(keyAt())||'空白单元格',cell?.f&&'公式：='+cell.f,'数字格式：'+(cell?.z||format.value)].filter(Boolean).join('\n'),confirmText:'完成'});
    }
    if(readOnly)return;
    if(id==='protect'){
      if(!canManageProtection())return;
      const area=selectionRect(true),locks=sheet.entryLocks||[];
      const existing=locks.find(r=>r.top<=area.top&&r.bottom>=area.bottom&&r.left<=area.left&&r.right>=area.right);
      const unlock=!!existing;
      if(!await openMacConfirm({title:unlock?'解除选区保护':'设置保护范围',message:'保护范围可防止误改。文件所有者或项目管理者可以解除保护。',confirmText:unlock?'解除保护':'保护选区'})||!editor.isConnected||sheet!==current())return;
      change(()=>{sheet.entryLocks=unlock?locks.filter(r=>r!==existing):[...locks,area];});return;
    }
    if(id==='comment'){if(noteButton.getAttribute('aria-expanded')!=='true')noteButton.click();return;}
    if(id==='note')return openCellMemoDialog({editor,sheet,key:keyAt(),change,grid});
    if(id==='size')return resizeSelection(axis==='row'?'row-height':'column-width');
    if(id==='fit'){change(()=>{for(let i=first;i<=last;i++)fitDimension(axis,i,true);});return;}
    if(['hide','show','group'].includes(id)){
      const specs=sheet[axis==='row'?'rows':'columns']||[],ungroup=!!specs[first]?.level;
      let a=first,b=last;
      if(id==='show'){while(specs[a-1]?.hidden)a--;while(specs[b+1]?.hidden)b++;}
      change(()=>{sheet[axis==='row'?'rows':'columns']=specs;
        for(let i=a;i<=b;i++){const spec=specs[i]||={};if(id==='group'){if(ungroup){delete spec.level;delete spec.collapsed;if(spec.outlineHidden){delete spec.hidden;delete spec.outlineHidden;}}else spec.level=1;}else if(id==='show')delete spec.hidden;else spec.hidden=true;}
      });return;
    }
    if(id.startsWith('insert-')||id.startsWith('delete-')){
      const [,direction,side]=id.split('-'),row=direction==='row',inserting=!!side;
      const a=row?rect.top:rect.left,b=row?rect.bottom:rect.right,count=b-a+1,index=side==='下'||side==='右'?b+1:a;
      const used=usedRange(sheet,true),limit=row?rowLimit:columnLimit;
      if(inserting && (index+count>limit || (row?used.lastRow:used.lastColumn)+count>=limit)){notify('已到工作表边界');return;}
      if(columnFilter.blocksShift(direction,index)||row&&rowsVisible){notify('请先清除筛选，再调整工作表结构');return;}
      change(()=>{for(let i=0;i<count;i++)shiftSheet(model,sheetId,direction,index,inserting?1:-1);},false);return;
    }
    if(['right','left','up','down'].includes(id)){
      if(rowsVisible){notify('请先清除筛选，再移动单元格');return;}
      return shiftGridCells({model,sheet,rect,direction:id,change,notify});
    }
    if(id==='clear-format')return find('[data-action=clear-format]').click();
    if(id.startsWith('clear-')){
      change(()=>{if(id==='clear-validation'||id==='clear-all')replaceValidations(sheet,selectedAreas(rect,rowsVisible),null);
        if(id==='clear-content')selectedKeys(key=>write(key,''));
        if(id==='clear-all'){clearAxisFormat();selectedKeys(key=>delete sheet.cells[key]);}});return;
    }
    if(id==='validation')return editRangeValidation({editor,current,areas:selectedAreas(rect,rowsVisible),change,date1904:model.date1904,XLSX,notify,readOnly});
    if(id==='number'){
      const dialog=document.createElement('dialog');
      dialog.className='sheet-view-dialog';dialog.setAttribute('aria-label','设置单元格数字格式');
      dialog.innerHTML='<form method="dialog"><strong>设置单元格数字格式</strong><label>数字格式<select></select></label><footer><button value="cancel">取消</button><button value="apply">应用</button></footer></form>';
      const select=dialog.querySelector('select');
      for(const option of format.options)select.add(new Option(option.text,option.value));
      select.value=format.value;editor.append(dialog);
      dialog.onclose=()=>{dialog.remove();if(dialog.returnValue==='apply'&&current()===sheet&&editor.isConnected){format.value=select.value;void format.onchange();}};
      dialog.showModal();select.focus();return;
    }
    if(id==='merge'||['asc','desc','custom'].includes(id)){
      const control=find(id==='merge'?'[data-sheet-merge]':'[data-sheet-sort]');control.value=id;control.dispatchEvent(new Event('change'));return;
    }
    if(id==='duplicates'){
      if((rect.bottom-rect.top+1)*(rect.right-rect.left+1)>100000){notify('请将查重选区缩小到 100000 个单元格以内');return;}
      const seen=new Set(),duplicates=[];
      for(let r=rect.top;r<=rect.bottom;r++){
        if(rowsVisible&&!rowsVisible.includes(r))continue;
        const values=Array.from({length:rect.right-rect.left+1},(_,i)=>rawAt(address(r,rect.left+i))??null);
        if(values.every(v=>v===null))continue;
        const key=JSON.stringify(values);if(seen.has(key))duplicates.push(r);else seen.add(key);
      }
      if(!duplicates.length){notify('选区内没有重复行');return;}
      if(!await openMacConfirm({title:'删除重复项',message:'按所选列比较，将删除 '+duplicates.length+' 个重复的整行。保留第一次出现的行。',confirmText:'删除重复行'})||current()!==sheet||!editor.isConnected)return;
      if(duplicates.some(r=>columnFilter.blocksShift('row',r))){notify('请先移除高级筛选');return;}
      change(()=>{for(const r of duplicates.reverse())shiftSheet(model,sheetId,'row',r,-1);},false);
    }
  }
  function insertAxis(axis,after) {
    if(readOnly)return;
    const sheet=current(), rect=selectionRect(), row=axis==='row', limit=row?rowLimit:columnLimit;
    const used=usedRange(sheet,true);
    const range=sheet.merges?.find(m=>m.s.r===active.row && m.s.c===active.column);
    const next=row?Math.max(rect.bottom,range?.e.r??0)+1:Math.max(rect.right,range?.e.c??0)+1;
    const index=after?next:row?rect.top:rect.left;
    if(columnFilter.blocksShift(axis,index)){notify('该操作会移动原文件的高级筛选范围');return;}
    if(index>=limit || (row?used.lastRow:used.lastColumn)>=limit-1){notify(row?'已到工作表行数上限':'已到工作表列数上限');return;}
    change(()=>shiftSheet(model,sheetId,axis,index,1),false);
    grid.focus({preventScroll:true});
  }
  function runStructure(command){
    if(readOnly)return;
    if(['row-height','column-width','auto-height'].includes(command))return resizeSelection(command);
    if(command==='auto-width'){
      const rect=selectionRect();
      change(()=>{for(let c=rect.left;c<=rect.right;c++)fitDimension('column',c,true);});
      grid.focus({preventScroll:true});return;
    }
    if(command==='insert-row-after'){insertAxis('row',true);return;}
    if(command==='insert-column-after'){insertAxis('column',true);return;}
    if(command.startsWith('shift-')){
      void runGridCommand(command.slice(6),{axis:null,first:active.row,last:active.row});return;
    }
    if(['number','protect','duplicates'].includes(command)){
      void runGridCommand(command,{axis:null,first:active.row,last:active.row});return;
    }
    const [action,axis]=command.split('-');
    if(!action)return;
    if(action==='insert'){insertAxis(axis,false);return;}
    const index=active[axis];
    if(columnFilter.blocksShift(axis,index)){notify('该操作会移动原文件的高级筛选范围');return;}
    change(()=>shiftSheet(model,sheetId,axis,index,-1),false);grid.focus({preventScroll:true});
  }
  function filterChanged(){
    axisSelection=null;
    endDimensionDrag(false,false);grid.scrollTop=0;measure();
    if(rowsVisible?.length&&!rowsVisible.includes(active.row)){
      active={row:rowsVisible[0],column:active.column};anchor={...active};focus={...active};
    }
    syncSelection();draw();notify(rowsVisible?'匹配 '+filterMatches+' 行':'');
  }
  filter.oninput=filterChanged;
  function switchSheet(id,focusGrid=true) {
    if(!model.sheets[id] || model.sheets[id].hidden)return;
    tabMenu.close();
    chartTools.close();
    memoTooltip.hide();
    columnFilter.close();sorting.close();
    sheetInsert?.close();
    closeSizeMenu();
    endDimensionDrag(false,false);finishEdit();extraRows=0;sheetId=id; axisSelection=null;filter.value='';active={row:0,column:0};anchor={...active};focus={...active};
    grid.scrollTop=grid.scrollLeft=0; notify('');showTabs();paint();if(focusGrid)grid.focus({preventScroll:true});
  }
  // Drag-and-drop sheet tab reordering (persisted to model.order & undoable)
  let draggingSheetId=null;
  tabs.addEventListener('dragstart',e=>{
    const tab=e.target.closest('[role=tab]');
    if(readOnly || !tab){e.preventDefault();return;}
    draggingSheetId=tab.dataset.sheet;
    tab.classList.add('is-dragging');
    e.dataTransfer.effectAllowed='move';
    try{e.dataTransfer.setData('text/plain',draggingSheetId);}catch{}
  });
  tabs.addEventListener('dragover',e=>{
    if(!draggingSheetId)return;
    const tab=e.target.closest('[role=tab]');
    if(!tab || tab.dataset.sheet===draggingSheetId)return;
    e.preventDefault();
    e.dataTransfer.dropEffect='move';
    const rect=tab.getBoundingClientRect();
    const after=e.clientX > rect.left + rect.width/2;
    for(const node of tabs.children)node.classList.remove('is-drop-before','is-drop-after');
    tab.classList.add(after?'is-drop-after':'is-drop-before');
  });
  tabs.addEventListener('dragleave',e=>{
    const tab=e.target.closest('[role=tab]');
    tab?.classList.remove('is-drop-before','is-drop-after');
  });
  tabs.addEventListener('drop',e=>{
    if(!draggingSheetId)return;
    const tab=e.target.closest('[role=tab]');
    for(const node of tabs.children)node.classList.remove('is-dragging','is-drop-before','is-drop-after');
    const sourceId=draggingSheetId;draggingSheetId=null;
    if(!tab || tab.dataset.sheet===sourceId)return;
    e.preventDefault();
    const targetId=tab.dataset.sheet;
    const rect=tab.getBoundingClientRect();
    const after=e.clientX > rect.left + rect.width/2;
    const fromIdx=model.order.indexOf(sourceId), toIdx=model.order.indexOf(targetId);
    if(fromIdx<0 || toIdx<0 || fromIdx===toIdx)return;
    change(()=>{
      model.order.splice(fromIdx,1);
      const nextIdx=model.order.indexOf(targetId) + (after?1:0);
      model.order.splice(nextIdx,0,sourceId);
    },false);
  });
  tabs.addEventListener('dragend',()=>{
    draggingSheetId=null;
    for(const node of tabs.children)node.classList.remove('is-dragging','is-drop-before','is-drop-after');
  });

  // Searchable all-sheets popover (Feishu-style sheet navigator for large workbooks)
  const sheetSearchBtn=find('[data-sheet-list-search]');
  const sheetSearchPopover=document.createElement('div');
  sheetSearchPopover.className='sheet-list-popover';
  sheetSearchPopover.popover='auto';
  sheetSearchPopover.setAttribute('role','dialog');
  sheetSearchPopover.setAttribute('aria-label','查找工作表');
  sheetSearchPopover.innerHTML='<input type="search" placeholder="查找工作表…" aria-label="查找工作表" /><div class="sheet-list-items" role="listbox"></div>';
  editor.append(sheetSearchPopover);
  const sheetSearchInput=sheetSearchPopover.querySelector('input');
  const sheetSearchList=sheetSearchPopover.querySelector('.sheet-list-items');
  function renderSheetSearchList(){
    const q=sheetSearchInput.value.trim().toLowerCase();
    sheetSearchList.replaceChildren();
    const visible=visibleSheetIds();
    const hidden=readOnly?[]:model.order.filter(id=>model.sheets[id].hidden===1);
    const all=[...visible.map(id=>({id,hidden:false})),...hidden.map(id=>({id,hidden:true}))];
    const matched=all.filter(({id})=>model.sheets[id].name.toLowerCase().includes(q));
    if(!matched.length){
      const empty=document.createElement('p');empty.className='sheet-list-empty';empty.textContent='未找到匹配的工作表';
      sheetSearchList.append(empty);return;
    }
    for(const entry of matched){
      const s=model.sheets[entry.id];
      const btn=document.createElement('button');
      btn.type='button';btn.setAttribute('role','option');
      btn.setAttribute('aria-selected',String(entry.id===sheetId));
      if(s.tabColor){const dot=document.createElement('i');dot.className='sheet-list-dot';dot.style.background=s.tabColor;btn.append(dot);}
      const label=document.createElement('span');label.textContent=s.name;btn.append(label);
      if(entry.hidden){const tag=document.createElement('small');tag.textContent='已隐藏';btn.append(tag);}
      else if(s.protected){const tag=document.createElement('small');tag.textContent='已保护';btn.append(tag);}
      btn.onclick=()=>{
        sheetSearchPopover.hidePopover();
        if(entry.hidden && !readOnly)change(()=>{delete model.sheets[entry.id].hidden;},false);
        if(entry.id!==sheetId)switchSheet(entry.id,true);
      };
      sheetSearchList.append(btn);
    }
  }
  sheetSearchInput.oninput=renderSheetSearchList;
  sheetSearchPopover.addEventListener('beforetoggle',e=>{
    sheetSearchBtn.setAttribute('aria-expanded',String(e.newState==='open'));
  });
  sheetSearchBtn.onclick=e=>{
    e.preventDefault();
    if(sheetSearchPopover.matches(':popover-open')){sheetSearchPopover.hidePopover();return;}
    sheetSearchInput.value='';
    renderSheetSearchList();
    sheetSearchPopover.showPopover({source:sheetSearchBtn});
    const r=sheetSearchBtn.getBoundingClientRect();
    sheetSearchPopover.style.left=Math.max(6,Math.min(r.left,innerWidth-sheetSearchPopover.offsetWidth-6))+'px';
    sheetSearchPopover.style.top=Math.max(6,Math.min(r.bottom+4,innerHeight-sheetSearchPopover.offsetHeight-6))+'px';
    sheetSearchInput.focus();
  };
  tabs.onclick=e=>{const tab=e.target.closest('[data-sheet]');if(tab && tab.dataset.sheet!==sheetId)switchSheet(tab.dataset.sheet,false);};
  tabs.ondblclick=e=>{const tab=e.target.closest('[role=tab]');if(tab&&!readOnly)tabCommand('rename',tab.dataset.sheet);};
  tabs.onkeydown=e=>{
    const visible=visibleSheetIds(),index=visible.indexOf(sheetId), count=visible.length;
    const target={ArrowLeft:(index+count-1)%count,ArrowRight:(index+1)%count,Home:0,End:count-1}[e.key];
    if (target === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    if (target !== index) switchSheet(visible[target],false);
    tabs.children[target].focus({preventScroll:true});
  };
  picker.onchange=()=>{
    const id=picker.value;
    if(!readOnly && model.sheets[id]?.hidden===1)change(()=>{delete model.sheets[id].hidden;},false);
    if (id!==sheetId) switchSheet(id,false);
  };
  function openPivot(){
    if(readOnly || !editor.isConnected)return;
    finishEdit();
    const original=current(),sourceWorkbook=workbook;
    openPivotSnapshot({editor,source:workbook.Sheets[original.name],sourceName:original.name,selection:selectionRect(),
      visibleRows:rowsVisible,display:textAt,notify,insert(output){
        if(!editor.isConnected || current()!==original || workbook!==sourceWorkbook)return false;
        const names=new Set(model.order.map(id=>model.sheets[id].name.toLowerCase()));
        let n=1,name='汇总快照';
        while(names.has(name.toLowerCase()))name='汇总快照 '+(++n);
        const id='sheet-'+(globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2));
        change(()=>{model.order.push(id);model.sheets[id]={name,...output};});
        switchSheet(id);return true;
      }});
  }
  function addSheet(after=undefined,duplicate=false) {
    if(readOnly || (after && !model.sheets[after]))return;
    finishEdit();
    const names=new Set(model.order.map(id=>model.sheets[id].name.toLowerCase()));
    let n=duplicate?2:model.order.length+1;
    const origin=after && model.sheets[after];
    const nameFor=i=>{
      if(!duplicate)return 'Sheet'+i;
      const suffix=' ('+i+')';
      return origin.name.slice(0,31-suffix.length).replace(/[\uD800-\uDBFF]$/,'')+suffix;
    };
    while(names.has(nameFor(n).toLowerCase()))n++;
    const name=nameFor(n),id='sheet-'+(crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint32Array(3))).join('-'));
    const sheet=duplicate?copy(origin):{cells:{}};
    if(duplicate)updateSheetReferences([sheet],origin.name,name);
    sheet.name=name;
    change(()=>{
      model.order.splice(after?model.order.indexOf(after)+1:model.order.length,0,id);
      model.sheets[id]=sheet;
    },false);
    switchSheet(id);
  }
  find('[data-action=add-sheet]').onclick=()=>addSheet();
  function tabActions(id) {
    const single=visibleSheetIds().length<=1,locked=readOnly,isProtected=Boolean(model.sheets[id]?.protected);
    const canProtect=!locked && canManageProtection();
    return [
      {value:'delete',label:'删除',disabled:locked||single||isProtected},
      {value:'rename',label:'重命名',disabled:locked},
      {value:'color',label:'工作表标签颜色',disabled:locked,color:model.sheets[id]?.tabColor},
      {value:'insert',label:'插入工作表',disabled:locked},
      {value:'duplicate',label:'复制工作表',disabled:locked},
      {value:'hide',label:'隐藏工作表',disabled:locked||single},
      {value:'protect',label:isProtected?'取消工作表保护':'保护工作表',disabled:!canProtect,title:canProtect?'':'仅协作者管理员可设置工作表保护'},
      {value:'image',label:'导出为图片'}
    ];
  }
  async function tabCommand(action,id,color) {
    const sheet=model.sheets[id];
    if(!sheet || sheet.hidden)return;
    if(action==='image'){await exportSheetImage(id);return;}
    if(readOnly)return;
    finishEdit();
    const old=sheet.name;
    if(action==='rename'){
      cancelTabRename?.();
      const tab=Array.from(tabs.children).find(node=>node.dataset.sheet===id);
      if(!tab)return;
      cancelTabRename=renameTabInline(tab,()=>model.order.filter(key=>key!==id).map(key=>model.sheets[key]),next=>{
        if(!editor.isConnected||model.sheets[id]?.name!==old)return;
        change(()=>{model.sheets[id].name=next;updateSheetReferences(Object.values(model.sheets),old,next);},false);
      },()=>{cancelTabRename=null;});
    }else if(action==='color'){
      if((sheet.tabColor||'')!==color || sheet.tabColorSource)change(()=>{
        delete sheet.tabColorSource;
        if(color)sheet.tabColor=color;else delete sheet.tabColor;
      },false);
    }else if(action==='insert'||action==='duplicate'){
      addSheet(id,action==='duplicate');
    }else if(action==='protect'){
      if(!canManageProtection())return;
      const enabling=!sheet.protected;
      if(enabling && !await openMacConfirm({title:'保护工作表',message:'开启保护后，“'+old+'”中的单元格将锁定为只读，直到取消保护。',confirmText:'开启保护'}))return;
      if(!editor.isConnected||model.sheets[id]?.name!==old)return;
      change(()=>{
        if(enabling)model.sheets[id].protected=true;
        else delete model.sheets[id].protected;
      },false);
      notify(enabling?'已开启工作表保护':'已取消工作表保护');
    }else if(action==='delete'||action==='hide'){
      if(visibleSheetIds().length<2)return;
      if(action==='delete'&&!await openMacConfirm({title:'删除工作表',message:'删除“'+old+'”及其中的所有单元格？',confirmText:'删除',tone:'danger'}))return;
      if(!editor.isConnected||model.sheets[id]?.name!==old||model.sheets[id]?.hidden)return;
      const visible=visibleSheetIds(),index=visible.indexOf(id);
      if(visible.length<2)return;
      const next=visible[index+1]||visible[index-1],wasActive=sheetId===id;
      change(()=>{
        if(action==='delete'){
          delete model.sheets[id];model.order=model.order.filter(key=>key!==id);
          updateSheetReferences(Object.values(model.sheets),old,null);
        }else model.sheets[id].hidden=1;
        if(wasActive)sheetId=next;
      },false);
      if(wasActive)switchSheet(next);
    }
  }
  const tabMenu=mountSheetTabMenu({editor,tabs,activate:id=>{if(id!==sheetId)switchSheet(id,false);},items:tabActions,run:tabCommand});
  find('[data-action=undo]').onclick=()=>undoOrRedo(undo,redo);
  find('[data-action=redo]').onclick=()=>undoOrRedo(redo,undo);
  const closeRibbon=mountSheetRibbon({toolbar,readOnly,filterButton:columnFilter.button,sortTool:sorting.host});
  calculate();showTabs();paint();
  if(previous.sheetId){
    for(const [key,value] of Object.entries(previous.viewOptions))setViewOption(key,value);
    grid.scrollTop=previous.scrollTop;grid.scrollLeft=previous.scrollLeft;
    draw();
  }else if(initialSelection && model.sheets[initialSelection.sheetId] && !model.sheets[initialSelection.sheetId].hidden){
    const [first,last]=String(initialSelection.range).split(':').map(position);
    if(first){switchSheet(initialSelection.sheetId,false);select(first);if(last){select(last,true);}}
  }
  function snapshot() {
    const result = copy(model);
    const draft = edit || (document.activeElement === formula && !readOnly
      ? { key: keyAt(), initial: formulaBase, input: formula } : null);
    if (draft && !locked(current(),position(draft.key)) && draft.input.value !== draft.initial) {
      const sheet=result.sheets[sheetId], cells = sheet.cells, previous=cells[draft.key];
      const cell = inputCell(draft.input.value,cells[draft.key]||inheritedCell(sheet,position(draft.key)),result.date1904);
      if (cell) cells[draft.key] = cell;
      else delete cells[draft.key];
      if(valueError(sheet,draft.key,cell,()=>workbookFor(result,XLSX,calc).Sheets[sheet.name])){
        if(previous)cells[draft.key]=previous;else delete cells[draft.key];
      }
    }
    return result;
  }
  function searchPattern(query, options) {
    if(!query)return null;
    const literal=String(query).replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&');
    return new RegExp(options.wholeCell?'^(?:'+literal+')$':literal, options.caseSensitive?'gu':'giu');
  }
  function findMatches(query,options={}) {
    const pattern=searchPattern(query,options);
    if(!pattern)return [];
    const scope=options.scope || 'workbook';
    const includeFormulas=options.searchFormulas !== false;
    const targetIds=scope==='workbook' ? visibleSheetIds() : [sheetId];
    const selRect=scope==='selection' ? selectionRect() : null;
    const found=[];
    for(const id of targetIds){
      const sheet=model.sheets[id];
      if(!sheet || sheet.hidden)continue;
      const computedSheet=workbook?.Sheets?.[sheet.name];
      for(const [key,cell] of Object.entries(sheet.cells)){
        if(selRect){
          const pt=position(key);
          if(!pt || pt.row<selRect.top || pt.row>selRect.bottom || pt.column<selRect.left || pt.column>selRect.right)continue;
        }
        const value=(!includeFormulas && cell?.f)
          ? displayedCell(computedSheet?.[key] || cell, XLSX, model.date1904)
          : cellInput(cell,XLSX,model.date1904);
        pattern.lastIndex=0;
        if(pattern.test(value))found.push({sheetId:id,address:key,label:sheet.name+'!'+key,text:value,isFormulaText:Boolean(includeFormulas && cell?.f)});
      }
    }
    return found;
  }
  async function exportFile(value) {
    const data=value??snapshot(),output=workbookFor(data,XLSX,calc);
    return new Blob([styledWorkbookBytes(data,output,XLSX,cell=>displayedCell(cell,XLSX,data.date1904))],{type:excelMime});
  }
  return Object.assign(controller,{
    getContent: snapshot,exportFile,
    translateView:translation.apply,translationLanguage:translation.language,
    isReading:()=>readOnly,
    setMode(value) {
      if(destroyed || !['edit','read'].includes(value) || (value==='edit' && session.readOnly))return;
      const nextReadOnly=value==='read';
      if(nextReadOnly===readOnly)return;
      finishEdit();
      if(document.activeElement===formula)formula.blur();
      const selection={sheetId,active,anchor,focus,axisSelection,filter:filter.value,viewOptions,
        zoom:viewTools.getZoom(),scrollTop:grid.scrollTop,scrollLeft:grid.scrollLeft};
      controller.destroy();
      mountSpreadsheetView(session,model,nextReadOnly,controller,selection);
    },
    getViewOptions, setViewOption, openPivot, runFile,
    async showSheetActivity(type) {
      const {showSheetActivity}=await import('./document-sheet-activity.js?v=1');
      if(destroyed)return;
      refreshActivity=showSheetActivity({editor,type,getModel:()=>model,readOnly,returnFocus:()=>editor.closest('dialog')?.querySelector('[data-office-more]')?.focus(),locate:(id,key)=>{
        if(!model.sheets[id] || model.sheets[id].hidden)return;
        switchSheet(id,false);select(position(key));grid.focus({preventScroll:true});
      },reopen:(id,key,noteId)=>change(()=>{
        const note=model.sheets[id]?.cells[key]?.c?.find(entry=>entry.id===noteId);
        if(note)delete note.resolvedAt;
      })});
    },
    runView:viewTools.runView,getZoom:viewTools.getZoom,runChart:chartTools.open,
    findMatches,
    revealMatch(match) {
      const point=position(match.address);
      if(!point||!model.sheets[match.sheetId]||model.sheets[match.sheetId].hidden)return;
      if(sheetId!==match.sheetId)switchSheet(match.sheetId,false);
      if(rowsVisible&&!rowsVisible.includes(point.row)){columnFilter.clear();measure();notify('');}
      select(point);
    },
    replaceMatches(matches,query,replacement,options={}) {
      const pattern=searchPattern(query,options);
      if(readOnly||!pattern)return 0;
      const includeFormulas=options.searchFormulas !== false;
      const updates=[];
      for(const match of matches){
        const cells=model.sheets[match.sheetId]?.cells, previous=cells?.[match.address];
        if(!previous)continue;
        if(!includeFormulas && previous.f)continue;
        const input=cellInput(previous,XLSX,model.date1904);
        pattern.lastIndex=0;
        if(input!==match.text||!pattern.test(input))continue;
        const next=input.replace(pattern,()=>replacement);
        if(next!==input)updates.push({cells,key:match.address,cell:inputCell(next,previous,model.date1904)});
      }
      if(updates.length && !change(()=>{for(const {cells,key,cell} of updates){if(cell)cells[key]=cell;else delete cells[key];}}))return 0;
      return updates.length;
    },
    setContent(value) {
      cancelTabRename?.();tabMenu.close();chartTools.close();
      columnFilter.close();sorting.close();
      sheetInsert?.close();
      closeSizeMenu();
      endDimensionDrag(false,false);finishEdit(false);model=copy(value);resolveStyle=styleResolver(model);
      if(!model.sheets[sheetId]||model.sheets[sheetId].hidden)sheetId=visibleSheetIds()[0]||model.order[0];
      undo.length=redo.length=0;calculate();showTabs();paint();refreshActivity?.();
    },
    destroy() {destroyed=true;stopSelectionDrag(false);autofill.destroy();formulaAssist.destroy();floatingImages.destroy();memoTooltip.destroy();translation.destroy();cancelTabRename?.();closeRibbon();endDimensionDrag(false,false);viewTools.destroy();conditions?.destroy();notes.destroy();resize.disconnect();tabResize.disconnect();cancelAnimationFrame(raf);finishEdit(false);editor.remove();}
  });
}

