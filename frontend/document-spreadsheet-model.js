import { importSpreadsheetStyles } from './document-spreadsheet-styles.js?v=8';
export const rmbFormat = '[$¥-804]#,##0.00';

import { address, position, rowLimit, columnLimit } from './document-sheet-address.js?v=1';
import { shiftValidations } from './document-sheet-dropdowns.js?v=4';
import { shiftConditions } from './document-sheet-conditions.js?v=3';
import {shiftCharts} from './document-sheet-chart-data.js?v=2';
import {shiftAutoFilter} from './document-sheet-autofilter.js?v=1';
export { address, position, rowLimit, columnLimit } from './document-sheet-address.js?v=1';

export function emptySpreadsheet() {
  return { version: 1, order: ['sheet-1'], sheets: { 'sheet-1': { name: 'Sheet1', cells: {} } } };
}

export function usedRange(sheet, includeDimensions = false) {
  let lastRow = 0, lastColumn = 0;
  for (const key of Object.keys(sheet.cells)) {
    const point = position(key);
    if (!point) continue;
    lastRow = Math.max(lastRow, point.row);
    lastColumn = Math.max(lastColumn, point.column);
  }
  for (const range of sheet.merges || []) {
    lastRow = Math.max(lastRow, range.e.r);
    lastColumn = Math.max(lastColumn, range.e.c);
  }
  if (includeDimensions) {
    // Dimensions affect scrolling, but must never expand the XLSX cell rectangle.
    function lastDimension(sizes, limit, last) {
      for (let i = Math.min(sizes?.length || 0, limit)-1; i > last; i--) {
        if (sizes[i] && Object.keys(sizes[i]).length) return i;
      }
      return last;
    }
    lastRow = lastDimension(sheet.rows,rowLimit,lastRow);
    lastColumn = lastDimension(sheet.columns,columnLimit,lastColumn);
  }
  return { lastRow, lastColumn };
}

export async function importSpreadsheet(blob, XLSX) {
  if (!blob?.size) return emptySpreadsheet();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('无法读取此 XLSX 文件，请检查文件是否损坏或已加密。');
  const workbook = XLSX.read(bytes, { type: 'array', cellNF: true, cellStyles: true, cellText: false, bookFiles: true });
  if (!workbook.SheetNames.length) throw new Error('文件没有可读取的工作表。');
  const model = { version: 1, order: [], sheets: {} };
  if (workbook.Workbook?.WBProps?.date1904) model.date1904 = true;
  workbook.SheetNames.forEach((name, index) => {
    const id = 'sheet-' + (index + 1), source = workbook.Sheets[name];
    const sheet = { name, cells: {} };
    const visibility = workbook.Workbook?.Sheets?.[index]?.Hidden;
    if (visibility === 1 || visibility === 2) sheet.hidden = visibility;
    for (const [key, value] of Object.entries(source)) {
      if (!position(key)) continue;
      const cell = { t: value.t || 'z' };
      for (const field of ['v', 'f', 'F', 'z', 'l', 'c']) {
        if (value[field] != null) cell[field] = value[field];
      }
      if (cell.t !== 'z' || cell.z || cell.c || cell.f) sheet.cells[key] = cell;
    }
    for (const [field, key] of [['merges', '!merges'], ['columns', '!cols'], ['rows', '!rows'], ['autoFilter', '!autofilter']]) {
      if (source[key]) sheet[field] = source[key];
    }
    model.order.push(id);
    model.sheets[id] = sheet;
  });
  importSpreadsheetStyles(model, workbook,cell=>displayedCell(cell,XLSX,model.date1904));
  return model;
}

export function workbookFor(model, XLSX, calculate) {
  const workbook = XLSX.utils.book_new();
  workbook.Sheets = Object.create(null);
  if (model.date1904) workbook.Workbook = { WBProps: { date1904: true } };
  const deferred = [];
  for (const id of model.order) {
    const sheet = model.sheets[id];
    const { lastRow, lastColumn } = usedRange(sheet);
    const output = Object.create(null);
    output['!ref'] = 'A1:' + address(lastRow, lastColumn);
    for (const [key, original] of Object.entries(sheet.cells)) {
      const cell = { ...original };
      if (cell.z === '¥#,##0.00') cell.z = rmbFormat;
      if (cell.f && !canCalculate(cell.f, lastRow, lastColumn, calculate)) {
        deferred.push([cell, cell.f]); delete cell.f;
      }
      output[key] = cell;
    }
    for (const [field, key] of [['merges', '!merges'], ['columns', '!cols'], ['rows', '!rows'], ['autoFilter', '!autofilter']]) {
      if (sheet[field]) {
        let value = sheet[field];
        const limit = field === 'rows' ? rowLimit : field === 'columns' ? columnLimit : 0;
        if (limit && value.length > limit) value = value.slice(0,limit);
        output[key] = structuredClone(value);
      }
    }
    XLSX.utils.book_append_sheet(workbook, output, sheet.name);
    if (sheet.hidden === 1 || sheet.hidden === 2) {
      XLSX.utils.book_set_sheet_visibility(workbook, sheet.name, sheet.hidden);
    }
  }
  calculate(workbook, { continue_after_error: true });
  for (const [cell, formula] of deferred) cell.f = formula;
  return workbook;
}

// Preserve unrecognised Excel functions and their cached values for Excel.
// Very large reference rectangles must not block the browser's UI thread.
function canCalculate(formula, lastRow, lastColumn, calculate) {
  if (formula.length > 4096 || /[\[\]]/.test(formula)) return false;
  const code = formula.replace(/"(?:[^"]|"")*"/g, '""');
  for (const match of code.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g)) {
    const name = match[1].toUpperCase();
    if (!Object.hasOwn(calculate.xlsx_Fx, name) && !['IF','IFERROR','AND','OR','OFFSET','ROW','COLUMN','ISERROR','IFS','CHOOSE'].includes(name)) return false;
  }
  for (const match of code.matchAll(/\$?([A-Z]{1,3})\$?(\d*)\s*:\s*\$?([A-Z]{1,3})\$?(\d*)/gi)) {
    const start = position(match[1].toUpperCase() + (match[2] || '1'));
    const end = position(match[3].toUpperCase() + (match[4] || String(lastRow + 1)));
    if (!start || !end || (Math.abs(end.column - start.column) + 1) * (Math.abs(end.row - start.row) + 1) > 150000) return false;
  }
  return !/\b\d+\s*:\s*\d+\b/.test(code) || (lastColumn + 1) * (lastRow + 1) < 150000;
}

function calendarInput(text,format,date1904){
  const match=text.match(/^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[ T](\d{1,2}):([0-5]\d)(?::([0-5]\d))?)?$/);
  if(!match || Number(match[5])>23)return null;
  const iso=match[1]+'-'+match[3].padStart(2,'0')+'-'+match[4].padStart(2,'0');
  const midnight=new Date(iso+'T00:00:00Z');
  if(!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0,10)!==iso)return null;
  const days=midnight.getTime()/86400000;
  const dateSerial=days+(date1904 ? 24107 : days < -25508 ? 25568 : 25569);
  const seconds=Number(match[5]||0)*3600+Number(match[6]||0)*60+Number(match[7]||0);
  const previousDate=format?.replace(/"[^"]*"|\[[^\]]*\]|\\./g,'');
  const calendar=match[2]==='/'?'yyyy/mm/dd':'yyyy-mm-dd';
  return {t:'n',v:dateSerial+seconds/86400,z:/[yd]/i.test(previousDate||'')?format:calendar+(match[5]?' hh:mm:ss':'')};
}

export function inputCell(input, previous, date1904 = false) {
  const text = String(input);
  const format = previous?.z;
  let cell;
  if (!text) cell = { t: 'z' };
  else if (text.startsWith("'")) cell = { t: 's', v: text.slice(1) };
  else if (text.startsWith('=') && text.length > 1) cell = { t: 'n', f: text.slice(1) };
  else if (format === '@' || /[\r\n]/.test(text)) cell = { t: 's', v: text };
  else if (/^(TRUE|FALSE)$/i.test(text)) cell = { t: 'b', v: text.toUpperCase() === 'TRUE' };
  else if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?%?$/.test(text) && !/^0\d/.test(text) && Number.isFinite(Number(text.replace('%', '')))) {
    cell = text.endsWith('%') ? { t: 'n', v: Number(text.slice(0, -1)) / 100, z: '0.##%' } : { t: 'n', v: Number(text) };
  } else if (format==='hh:mm:ss' && /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(text)) {
    const [hours,minutes,seconds]=text.split(':').map(Number);
    cell={t:'n',v:(hours*3600+minutes*60+seconds)/86400,z:format};
  } else cell=calendarInput(text,format,date1904) || {t:'s',v:text};
  if (format && !cell.z) cell.z = format;
  if (previous?.c) cell.c = previous.c;
  if (previous?.picture) cell.picture=previous.picture;
  if (cell.t==='b' && previous?.checkbox) cell.checkbox=true;
  if (previous?.l) cell.l = previous.l;
  if (previous?.xf) cell.xf = previous.xf;
  if (previous?.style) cell.style = previous.style;
  if (cell.t==='s' && /[\r\n]/.test(cell.v) && !/[\r\n]/.test(previous?.v??''))
    cell.style={...cell.style,wrap:true};
  if (cell.t === 'z' && Object.keys(cell).every(k => k === 't' || (k === 'z' && cell.z === 'General'))) return null;
  return cell;
}

export function cellInput(cell, XLSX, date1904) {
  if (cell?.f) return '=' + cell.f;
  if (cell?.t === 'b') return cell.v ? 'TRUE' : 'FALSE';
  if (cell?.t === 'n' && cell.z && XLSX.SSF.is_date(cell.z)) {
    const time=cell.z==='hh:mm:ss';
    const withTime=!Number.isInteger(cell.v) || /[hs]/i.test(cell.z.replace(/"[^"]*"|\[[^\]]*\]|\\./g,''));
    return XLSX.SSF.format(time?'hh:mm:ss':withTime?'yyyy-mm-dd hh:mm:ss':'yyyy-mm-dd', cell.v, {date1904});
  }
  return String(cell?.v ?? '');
}

export function displayedCell(cell, XLSX, date1904) {
  if (cell?.f && cell.v == null) return '=' + cell.f;
  if (!cell || cell.v == null) return '';
  if (cell.t === 'e') return cell.w || XLSX.utils.format_cell(cell);
  if (cell.t === 'n') {
    try { return XLSX.SSF.format(cell.z || 'General', cell.v, {date1904}); } catch { return String(cell.v); }
  }
  return cell.t === 'b' ? (cell.v ? 'TRUE' : 'FALSE') : String(cell.v);
}

// Sheet order and sheet metadata merge independently; a cell is the editing unit.
export function mergeSpreadsheetContent(base, local, remote) {
  let conflict = false;
  function same(a,b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b,key) && same(a[key],b[key]));
  }
  function merge(original, mine, theirs, depth = 0, parentKey = '') {
    // The API turns sparse array holes into null. Row and column sizes are
    // independent edits, so changes to distinct indices can be kept together.
    if ((parentKey === 'rows' || parentKey === 'columns') &&
        [original,mine,theirs].every(value => value == null || Array.isArray(value))) {
      const result = [];
      const limit = parentKey === 'rows' ? rowLimit : columnLimit;
      const end = Math.min(limit, Math.max(original?.length || 0, mine?.length || 0, theirs?.length || 0));
      for (let i = 0; i < end; i++) {
        const base = original?.[i] ?? undefined, local = mine?.[i] ?? undefined, remote = theirs?.[i] ?? undefined;
        if (!base && !local && !remote) continue;
        const value = merge(base,local,remote,depth+1,'dimension');
        if (value !== undefined) result[i] = value;
      }
      return result.length ? result : undefined;
    }
    if (same(mine, theirs) || same(original, theirs)) return mine;
    if (same(original, mine)) return theirs;
    if (depth < 5 && parentKey !== 'cell' && parentKey !== 'dimension' && [original, mine, theirs].every(v => v && typeof v === 'object' && !Array.isArray(v))) {
      const result = {};
      const keys = new Set([...Object.keys(original), ...Object.keys(mine), ...Object.keys(theirs)]);
      for (const key of keys) {
        const value = merge(original[key], mine[key], theirs[key], depth + 1, parentKey === 'cells' ? 'cell' : key);
        if (value !== undefined) Object.defineProperty(result,key,{value,enumerable:true,writable:true,configurable:true});
      }
      return result;
    }
    conflict = true;
    return mine;
  }
  const merged=merge(base,local,remote);
  // Two valid edits can together hide or delete every visible worksheet.
  if(!merged.order.some(id=>merged.sheets[id] && !merged.sheets[id].hidden)){
    return {content:structuredClone(local),conflict:true};
  }
  return {content:structuredClone(merged),conflict};
}

export function mapReferences(formula, change, qualify) {
  // Match a range as one token so the second endpoint inherits the first
  // endpoint's sheet. Double-quoted Excel text is copied verbatim.
  const token = /"(?:[^"]|"")*"|(?<![\p{L}\p{N}_.])(?:('(?:[^']|'')+'|[\p{L}\p{N}_.]+)!)?(\$?[A-Z]{1,3}\$?[1-9]\d*)(?::(\$?[A-Z]{1,3}\$?[1-9]\d*))?(?![\p{L}\p{N}_]|\s*\()/giu;
  return formula.replace(token, (whole, qualifier, first, last) => {
    if (!first) return whole;
    const sheet = qualifier?.replace(/^'|'$/g, '').replaceAll("''", "'");
    const parse = ref => ref && position(ref.toUpperCase().replaceAll('$',''));
    const start = parse(first), end = parse(last);
    if (!start || (last && !end)) return whole;
    function shifted(ref, point, other) {
      const [,absCol,,absRow] = /^(\$?)([A-Z]+)(\$?)/i.exec(ref);
      const next = change(point,sheet,!!absRow,!!absCol,other);
      if (next === undefined) return ref;
      if (!next || next.row < 0 || next.column < 0 || next.row >= rowLimit || next.column >= columnLimit) return null;
      const [,col,row] = address(next.row,next.column).match(/^([A-Z]+)(\d+)$/);
      return absCol+col+absRow+row;
    }
    const left = shifted(first,start,end), right = last && shifted(last,end,start);
    if (!left || (last && !right)) return '#REF!';
    const prefix=qualify?qualify(sheet,qualifier,start,end):qualifier;
    return (prefix ? prefix+'!' : '')+left+(last ? ':'+right : '');
  });
}

export function translateFormula(formula, rows, columns) {
  return mapReferences(formula, (point, sheet, absoluteRow, absoluteColumn) => ({
    row: point.row + (absoluteRow ? 0 : rows), column: point.column + (absoluteColumn ? 0 : columns)
  }));
}

export function followCutCells(formula,originalOwner,owner,source,target,moved) {
  function included(sheet,point,other){
    return (sheet||originalOwner).toLowerCase()===source.toLowerCase()
      && moved.has(address(point.row,point.column)) && (!other||moved.has(address(other.row,other.column)));
  }
  return mapReferences(formula,(point,sheet,_row,_col,other)=>
    included(sheet,point,other)?moved.get(address(point.row,point.column)):undefined,
  (sheet,qualifier,start,end)=>{
    const destination=included(sheet,start,end)?target:(sheet||originalOwner);
    if(qualifier && destination.toLowerCase()===sheet.toLowerCase())return qualifier;
    if(!qualifier && destination===owner)return '';
    return "'"+destination.replaceAll("'","''")+"'";
  });
}

export function shiftSheet(model, sheetId, axis, index, delta) {
  const target = model.sheets[sheetId];
  const move = point => {
    if (delta < 0 && point[axis] === index) return null;
    return { ...point, [axis]: point[axis] + (point[axis] >= index ? delta : 0) };
  };
  const cells = {};
  for (const [key, cell] of Object.entries(target.cells)) {
    const next = move(position(key));
    if (next && next.row < rowLimit && next.column < columnLimit) cells[address(next.row, next.column)] = cell;
  }
  target.cells = cells;
  shiftValidations(target, axis, index, delta);
  shiftAutoFilter(target,axis,index,delta);
  shiftConditions(target, axis, index, delta);
  shiftCharts(target,axis,index,delta);
  const axisKey = axis === 'row' ? 'r' : 'c';
  if (target.merges) target.merges = target.merges.flatMap(range => {
    const low = range.s[axisKey], high = range.e[axisKey];
    if (delta < 0 && low === index && high === index) return [];
    if (low > index || (delta > 0 && low === index)) range.s[axisKey] += delta;
    if (high >= index) range.e[axisKey] += delta;
    return [range];
  });
  const sizes = axis === 'row' ? target.rows : target.columns;
  if (sizes && index < sizes.length) {
    sizes.splice(index, delta < 0 ? 1 : 0, ...(delta > 0 ? [null] : []));
    const limit = axis === 'row' ? rowLimit : columnLimit;
    if (sizes.length > limit) sizes.length = limit;
  }
  for (const id of model.order) {
    for (const cell of Object.values(model.sheets[id].cells)) {
      if (cell.f) cell.f = mapReferences(cell.f, (point, name, absRow, absCol, other) => {
        if (name ? name.toLowerCase() !== target.name.toLowerCase() : id !== sheetId) return;
        if (delta < 0 && point[axis] === index && other && other[axis] !== index) {
          return { ...point, [axis]: index - Number(other[axis] < index) };
        }
        return move(point);
      });
    }
  }
}

