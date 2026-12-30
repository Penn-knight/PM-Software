import {openMacConfirm} from './mac-dialog.js?v=4';

export const FEISHU_CELL_FILLS = [
  ['无填充', ''],
  ['浅灰', '#f2f3f5'],
  ['浅红', '#fde2e2'],
  ['浅橙', '#feead2'],
  ['浅黄', '#ffffcc'],
  ['浅绿', '#d9f5d6'],
  ['浅蓝', '#e1eaff'],
  ['浅紫', '#ece2fe'],
  ['灰', '#dee0e3'],
  ['深灰', '#c9cdd4'],
  ['深红', '#fbbfbc'],
  ['深橙', '#fed4a4'],
  ['深黄', '#fff67a'],
  ['深绿', '#b7edb1'],
  ['深蓝', '#bacefd'],
  ['深紫', '#cdb2fa']
];

export const FEISHU_TEXT_INKS = [
  ['默认黑', '#1f2329'],
  ['灰', '#8f959e'],
  ['红', '#d83931'],
  ['橙', '#de7802'],
  ['黄', '#dc9b04'],
  ['绿', '#2ea121'],
  ['蓝', '#245bdb'],
  ['紫', '#6425d0']
];

export const FEISHU_TEXT_BG_FILLS = [
  ['无背景', ''],
  ['浅灰', '#eff0f1'],
  ['浅红', '#fbbfbc'],
  ['浅橙', '#fed4a4'],
  ['浅黄', '#fff67a'],
  ['浅绿', '#b7edb1'],
  ['浅蓝', '#bacefd'],
  ['浅紫', '#cdb2fa'],
  ['灰', '#dee0e3'],
  ['深灰', '#bbbfc4'],
  ['红', '#f76964'],
  ['橙', '#ffa53d'],
  ['黄', '#ffe928'],
  ['绿', '#62d256'],
  ['蓝', '#82a7fc'],
  ['紫', '#b794f6']
];

export const FEISHU_TABLE_TOOLBAR_ITEMS = [
  '设置为标题行', '合并单元格', '单元格背景颜色',
  '文字样式', '对齐方式', '粗体', '删除线', '斜体', '下划线', '代码', '字体颜色与背景',
  '更多操作', '分享', '删除行'
];

const tbarIconMarkup = {
  headerRow: '<rect x="2.2" y="2.4" width="11.6" height="3.6" rx="0.8" fill="currentColor" fill-opacity="0.22" stroke="none"/><rect x="2.2" y="2.4" width="11.6" height="11.2" rx="1.6"/><path d="M2.2 6h11.6M2.2 9.8h11.6M6.1 2.4v11.2M9.9 2.4v11.2"/>',
  headerCol: '<rect x="2.2" y="2.4" width="3.9" height="11.2" rx="0.8" fill="currentColor" fill-opacity="0.22" stroke="none"/><rect x="2.2" y="2.4" width="11.6" height="11.2" rx="1.6"/><path d="M6.1 2.4v11.2M9.9 2.4v11.2M2.2 6h11.6M2.2 9.8h11.6"/>',
  merge: '<path d="M5.7 2.8H3.6a1 1 0 0 0-1 1v8.4a1 1 0 0 0 1 1h2.1M10.3 2.8h2.1a1 1 0 0 1 1 1v8.4a1 1 0 0 1-1 1h-2.1M2.6 8h4.1M5.1 6.3 6.8 8l-1.7 1.7M13.4 8H9.3M10.9 6.3 9.2 8l1.7 1.7"/>',
  split: '<path d="M5.7 2.8H3.6a1 1 0 0 0-1 1v8.4a1 1 0 0 0 1 1h2.1M10.3 2.8h2.1a1 1 0 0 1 1 1v8.4a1 1 0 0 1-1 1h-2.1M8 2.8v10.4M6.2 8H3.4M4.8 6.5 3.3 8l1.5 1.5M9.8 8h2.8M11.2 6.5 12.7 8l-1.5 1.5"/>',
  palette: '<path d="M8.3 13.8c-3.4 0-5.9-2.4-5.9-5.8a6 6 0 0 1 6-6c3.2 0 5.4 1.9 5.4 4.3 0 1.6-1 2.7-2.5 2.7h-1.2c-.8 0-1.3.5-1.3 1.2 0 .4.1.8.4 1.2.5.7.2 2.4-.9 2.4z"/><circle cx="5.4" cy="7.2" r="0.75" fill="currentColor" stroke="none"/><circle cx="7.4" cy="5.0" r="0.75" fill="currentColor" stroke="none"/><circle cx="6.7" cy="10.0" r="0.75" fill="currentColor" stroke="none"/><path d="M10.3 7.3 13.7 3.2"/>',
  textT: '<path d="M3.2 3.3h9.6M3.2 3.3v1.6M12.8 3.3v1.6M8 3.3v9.4M5.8 12.7h4.4"/>',
  alignLeftBar: '<path d="M2.2 3.2h11.6M2.2 6.4h8.2M2.2 9.6h11.6M2.2 12.8h8.2"/>',
  alignCenterBar: '<path d="M2.2 3.2h11.6M3.9 6.4h8.2M2.2 9.6h11.6M3.9 12.8h8.2"/>',
  alignRightBar: '<path d="M2.2 3.2h11.6M5.6 6.4h8.2M2.2 9.6h11.6M5.6 12.8h8.2"/>',
  alignLeft: '<path d="M2.5 3.8h11M2.5 8h7.4M2.5 12.2h11"/>',
  alignCenter: '<path d="M2.5 3.8h11M4.3 8h7.4M2.5 12.2h11"/>',
  alignRight: '<path d="M2.5 3.8h11M6.1 8h7.4M2.5 12.2h11"/>',
  vAlignTop: '<path d="M2.8 3.1h10.4M8 13.1V5.6M5.2 8.2 8 5.4l2.8 2.8"/>',
  vAlignMiddle: '<path d="M2.8 8h10.4M8 2.2v3.7M6 4.1 8 6.1l2-2M8 13.8v-3.7M6 11.9 8 9.9l2 2"/>',
  vAlignBottom: '<path d="M2.8 12.9h10.4M8 2.9v7.5M5.2 7.8 8 10.6l2.8-2.8"/>',
  bold: '<path d="M4.6 3.1h4.1a2.4 2.4 0 0 1 0 4.8H4.6zM4.6 7.9h4.6a2.5 2.5 0 0 1 0 5H4.6z"/>',
  strike: '<path d="M3.4 8h9.2M11.1 5.1c-.3-1.2-1.4-2-3.1-2-1.8 0-3 .9-3 2.2 0 1 .6 1.6 1.8 2M4.8 10.7c.4 1.3 1.6 2.2 3.3 2.2 1.9 0 3.2-1 3.2-2.4 0-.7-.3-1.2-.8-1.6"/>',
  italic: '<path d="M6.4 3.2h5.2M4.4 12.8h5.2M9.2 3.2 6.8 12.8"/>',
  underline: '<path d="M4.3 3v4.8a3.7 3.7 0 0 0 7.4 0V3M3.2 13.3h9.6"/>',
  code: '<path d="m4.8 4.8-3.2 3.2 3.2 3.2M11.2 4.8 14.4 8l-3.2 3.2M9.2 2.8 6.8 13.2"/>',
  apps: '<rect x="2.2" y="2.4" width="4.4" height="4.4" rx="1"/><rect x="2.2" y="9.2" width="4.4" height="4.4" rx="1"/><rect x="9.1" y="9.2" width="4.4" height="4.4" rx="1"/><path d="m11.3 2 2.5 2.5-2.5 2.5-2.5-2.5z"/>',
  share: '<path d="M2.2 3.5h11.2M2.2 7.2h7.6M2.2 10.9h4.4M8.2 13.1c.5-2.1 2-3.4 4.8-3.4M11 7.8l2.4 1.9-2.4 2"/>',
  trash: '<path d="M2.4 4.2h11.2M5.8 4.2V2.7a.7.7 0 0 1 .7-.7h3a.7.7 0 0 1 .7.7v1.5M4 4.2l.5 8.6a1 1 0 0 0 1 .9h5a1 1 0 0 0 1-.9l.5-8.6M6.6 6.8v4.3M9.4 6.8v4.3"/>',
  chevronDown: '<path d="M4.2 6.2 8 10l3.8-3.8"/>',
  chevronRight: '<path d="M6.2 4.2 10 8l-3.8 3.8"/>',
  check: '<path d="M3.2 8.2 6.5 11.5 12.8 4.8"/>',
  ol: '<path d="M6.4 4h7.2M6.4 8h7.2M6.4 12h7.2M2.6 3.5h1v2.2M2.4 7.3c.3-.4 1.5-.4 1.5.4 0 .5-.8.9-1.5 1.5h1.6M2.4 11.1c.5-.3 1.5-.2 1.5.5 0 .4-.4.6-.8.6.5 0 .9.3.9.7 0 .6-1 .8-1.6.4"/>',
  ul: '<path d="M6.4 4h7.2M6.4 8h7.2M6.4 12h7.2"/><circle cx="3.2" cy="4" r="0.9" fill="currentColor" stroke="none"/><circle cx="3.2" cy="8" r="0.9" fill="currentColor" stroke="none"/><circle cx="3.2" cy="12" r="0.9" fill="currentColor" stroke="none"/>',
  task: '<rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2"/><path d="m5.5 8.1 1.8 1.9 3.4-3.7"/>',
  codeBlock: '<path d="M6 3.2c-1 0-1.5.6-1.5 1.5v1.9c0 .7-.4 1.4-1.2 1.4.8 0 1.2.7 1.2 1.4v1.9c0 .9.5 1.5 1.5 1.5M10 3.2c1 0 1.5.6 1.5 1.5v1.9c0 .7.4 1.4 1.2 1.4-.8 0-1.2.7-1.2 1.4v1.9c0 .9-.5 1.5-1.5 1.5"/>',
  link: '<path d="M6.8 9.2 9.2 6.8M5.8 10.6 4.7 11.7a2.2 2.2 0 0 1-3.1-3.1l2.1-2.1a2.2 2.2 0 0 1 3.1 0M10.2 5.4l1.1-1.1a2.2 2.2 0 0 1 3.1 3.1l-2.1 2.1a2.2 2.2 0 0 1-3.1 0"/>',
  docSearch: '<circle cx="7.2" cy="7.2" r="4.5"/><path d="m10.6 10.6 3.1 3.1"/>',
  webSearch: '<circle cx="8" cy="8" r="5.6"/><ellipse cx="8" cy="8" rx="2.5" ry="5.6"/><path d="M2.6 8h10.8"/>',
  template: '<path d="M11.6 12.8H5a2.6 2.6 0 0 1-.4-5.2A3.6 3.6 0 0 1 11.4 6a2.8 2.8 0 0 1 2.3 2.7 2.8 2.8 0 0 1-2.1 4.1z"/><path d="M8.5 7.4v3.4M6.8 9.1h3.4"/>'
};

function makeSvg(key, className = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  svg.innerHTML = tbarIconMarkup[key] || '';
  return svg;
}

function makeHeadingGlyph(suffix) {
  const wrap = document.createElement('span');
  wrap.className = 'word-tsel-h-glyph';
  wrap.setAttribute('aria-hidden', 'true');
  const h = document.createElement('span');
  h.textContent = 'H';
  const sub = document.createElement('sub');
  sub.textContent = String(suffix);
  wrap.append(h, sub);
  return wrap;
}

function makeStyleIcon(kind) {
  if (kind === 'p') return makeSvg('textT');
  if (kind === 'hn') return makeHeadingGlyph('n');
  if (/^h[1-9]$/.test(kind)) return makeHeadingGlyph(kind.slice(1));
  if (kind === 'ol') return makeSvg('ol');
  if (kind === 'ul') return makeSvg('ul');
  if (kind === 'task') return makeSvg('task');
  if (kind === 'pre') return makeSvg('codeBlock');
  return makeSvg('textT');
}

function normalizeHexColor(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw || raw === 'transparent' || raw === 'rgba(0, 0, 0, 0)') return '';
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-f]{3}$/.test(raw)) return '#' + raw[1] + raw[1] + raw[2] + raw[2] + raw[3] + raw[3];
  const m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/.exec(raw);
  if (!m) return '';
  return '#' + [m[1], m[2], m[3]].map(n => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')).join('');
}

export function tableLayout(table) {
  const records = [], byCell = new Map(), rows = Array.from(table.rows);
  let activeSection, occupied = [], width = 0;
  for (const [r, row] of rows.entries()) {
    const section = row.parentElement;
    if (section !== activeSection) { occupied = []; activeSection = section; }
    let col = 0;
    const remaining = section.rows.length - row.sectionRowIndex;
    for (const cell of row.cells) {
      while (occupied[col] > r) col++;
      const rec = {
        cell, section, r, col,
        right: col + (cell.colSpan || 1),
        bottom: r + Math.min(cell.rowSpan || remaining, remaining)
      };
      records.push(rec);
      byCell.set(cell, rec);
      for (; col < rec.right; col++) occupied[col] = rec.bottom;
      width = Math.max(width, col);
    }
  }
  return {rows, records, byCell, width, height: rows.length};
}

function blank(row, before) {
  const cell = document.createElement(row.parentElement?.localName === 'thead' ? 'th' : 'td');
  cell.append(document.createElement('br'));
  row.insertBefore(cell, before || null);
  return cell;
}

function appendCellContent(target, source) {
  const sourceText = source.textContent.trim();
  const hasMedia = Boolean(source.querySelector('img,table,input,hr'));
  if (!sourceText && !hasMedia) return;
  if (!target.textContent.trim() && !target.querySelector('img,table,input,hr')) target.replaceChildren();
  else target.append(document.createElement('br'));
  target.append(...source.childNodes);
}

function normalizeRect(info, rect) {
  let {top, bottom, left, right} = rect;
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const rec of info.records) {
      if (rec.bottom - 1 < top || rec.r > bottom || rec.right - 1 < left || rec.col > right) continue;
      if (rec.r < top) { top = rec.r; expanded = true; }
      if (rec.bottom - 1 > bottom) { bottom = rec.bottom - 1; expanded = true; }
      if (rec.col < left) { left = rec.col; expanded = true; }
      if (rec.right - 1 > right) { right = rec.right - 1; expanded = true; }
    }
  }
  return {top, bottom, left, right};
}

function recordsInRect(info, rect) {
  // Dragging across cells includes entire merged cells. A row or column bar
  // selects exactly those grid indices, even when a cell crosses the boundary.
  const norm = rect.mode === 'row' || rect.mode === 'col' ? rect : normalizeRect(info, rect);
  const items = info.records.filter(rec =>
    rec.r <= norm.bottom && rec.bottom > norm.top && rec.col <= norm.right && rec.right > norm.left
  );
  return {rect: norm, items};
}

function canMergeCells(items, rect) {
  return items.length > 1 && items.every(rec => rec.section === items[0].section &&
    rec.r >= rect.top && rec.bottom - 1 <= rect.bottom && rec.col >= rect.left && rec.right - 1 <= rect.right);
}

export function mergeCellRange(table, rect) {
  const info = tableLayout(table);
  const {rect: norm, items} = recordsInRect(info, rect);
  if (items.length <= 1) return items[0]?.cell || null;
  if (!canMergeCells(items, norm)) return null;
  items.sort((a, b) => a.r - b.r || a.col - b.col);
  const anchor = items[0].cell;
  for (let i = 1; i < items.length; i++) {
    appendCellContent(anchor, items[i].cell);
    items[i].cell.remove();
  }
  const cs = norm.right - norm.left + 1;
  const rs = norm.bottom - norm.top + 1;
  if (cs > 1) anchor.colSpan = cs; else anchor.removeAttribute('colspan');
  if (rs > 1) anchor.rowSpan = rs; else anchor.removeAttribute('rowspan');
  return anchor;
}

export function toggleTableHeader(table, axis = 'row') {
  const info = tableLayout(table);
  if (!info.rows.length || !info.width) return false;
  if (axis === 'col') {
    const firstCol = info.records.filter(r => r.col === 0).map(r => r.cell);
    const active = table.dataset.headerCol === '1' || (firstCol.length > 0 && firstCol.every(c => c.style.backgroundColor && c.style.fontWeight));
    if (active) {
      delete table.dataset.headerCol;
      for (const c of firstCol) {
        if (table.dataset.headerRow === '1' && info.byCell.get(c)?.r === 0) continue;
        c.style.backgroundColor = '';
        c.style.fontWeight = '';
      }
      return false;
    }
    table.dataset.headerCol = '1';
    for (const c of firstCol) {
      c.style.backgroundColor = '#f2f3f5';
      c.style.fontWeight = '600';
    }
    return true;
  }
  const firstRow = info.records.filter(r => r.r === 0).map(r => r.cell);
  const active = table.dataset.headerRow === '1' || (firstRow.length > 0 && firstRow.every(c => c.style.backgroundColor && c.style.fontWeight));
  if (active) {
    delete table.dataset.headerRow;
    for (const c of firstRow) {
      if (table.dataset.headerCol === '1' && info.byCell.get(c)?.col === 0) continue;
      c.style.backgroundColor = '';
      c.style.fontWeight = '';
    }
    return false;
  }
  table.dataset.headerRow = '1';
  for (const c of firstRow) {
    c.style.backgroundColor = '#f2f3f5';
    c.style.fontWeight = '600';
  }
  return true;
}

export function distributeTableColumns(table) {
  const info = tableLayout(table);
  if (!info.width) return;
  const pct = (100 / info.width).toFixed(2) + '%';
  for (const rec of info.records) {
    if ((rec.cell.colSpan || 1) === 1) rec.cell.style.width = pct;
    else rec.cell.style.width = ((100 * rec.cell.colSpan) / info.width).toFixed(2) + '%';
  }
}

function mergeCandidate(info, selected, dir) {
  if (!selected) return null;
  if (dir === 'merge-right') {
    return info.records.find(item => item.section === selected.section && item.col === selected.right && item.r === selected.r && item.bottom === selected.bottom) || null;
  }
  if (dir === 'merge-down') {
    return info.records.find(item => item.section === selected.section && item.r === selected.bottom && item.col === selected.col && item.right === selected.right) || null;
  }
  return null;
}

function insertRowAt(table, atIndex) {
  const info = tableLayout(table), {rows, records, width} = info;
  const refRow = rows[Math.min(atIndex, rows.length - 1)];
  if (!refRow) return null;
  const section = refRow.parentElement;
  const crossing = records.filter(item => item.section === section && item.r < atIndex && (item.bottom > atIndex || item.cell.rowSpan === 0));
  for (const item of crossing) if (item.cell.rowSpan) item.cell.rowSpan++;
  const sectionOffset = atIndex >= rows.length ? section.rows.length : refRow.sectionRowIndex;
  const tr = section.insertRow(sectionOffset);
  for (let c = 0; c < width; c++) {
    if (!crossing.some(item => item.col <= c && c < item.right)) blank(tr);
  }
  return tr.cells[0] || null;
}

function insertColAt(table, atIndex) {
  const info = tableLayout(table), {rows, records, byCell} = info;
  const crossing = records.filter(item => item.col < atIndex && atIndex < item.right);
  for (const item of crossing) item.cell.colSpan++;
  let inserted = null;
  for (const [index, tr] of rows.entries()) {
    if (crossing.some(item => item.r <= index && index < item.bottom)) continue;
    const after = [...tr.cells].find(other => byCell.get(other)?.col >= atIndex);
    const newCell = blank(tr, after);
    if (index === 0) inserted = newCell;
  }
  return inserted;
}

// A covered row may have no cells of its own, and a spanning cell may start
// in an earlier column. Delete by grid index rather than by a cell's origin.
function deleteRowAt(info, r) {
  const {rows, records, byCell} = info;
  const row = rows[r], next = rows[r + 1];
  if (!row || rows.length <= 1) return;
  for (const item of records) {
    if (item.r > r || item.bottom <= r || (item.r === r && item.bottom === r + 1)) continue;
    if (item.cell.rowSpan) item.cell.rowSpan--;
    if (item.r === r && next?.parentElement === item.section) {
      const after = [...next.cells].find(other => byCell.get(other)?.col > item.col);
      next.insertBefore(item.cell, after || null);
    }
  }
  row.remove();
}

function deleteColAt(info, col) {
  if (info.width <= 1) return;
  for (const item of info.records) {
    if (item.col > col || item.right <= col) continue;
    if (item.cell.colSpan > 1) item.cell.colSpan--; else item.cell.remove();
  }
}

function editGrid(table, cell, operation) {
  const info = tableLayout(table), {rows, records, byCell, width} = info, selected = byCell.get(cell);
  if (!selected) return cell;
  const {r, col, bottom, right, section} = selected, row = rows[r];
  if (operation === 'merge-right' || operation === 'merge-down') {
    const neighbor = mergeCandidate(info, selected, operation);
    if (!neighbor) return cell;
    appendCellContent(cell, neighbor.cell);
    if (operation === 'merge-right') cell.colSpan = (cell.colSpan || 1) + (neighbor.cell.colSpan || 1);
    else cell.rowSpan = (bottom - r) + (neighbor.bottom - neighbor.r);
    neighbor.cell.remove();
    return cell;
  }
  if (operation === 'split-cell') {
    const cs = cell.colSpan || 1, rs = bottom - r;
    if (cs <= 1 && rs <= 1) return cell;
    cell.removeAttribute('colspan');
    cell.removeAttribute('rowspan');
    for (let rr = r; rr < bottom; rr++) {
      const tr = rows[rr];
      const after = [...tr.cells].find(other => {
        const rec = byCell.get(other);
        return rec && rec.col >= (rr === r ? right : col);
      }) || null;
      const count = rr === r ? cs - 1 : cs;
      for (let i = 0; i < count; i++) blank(tr, after);
    }
    return cell;
  }
  if (operation === 'row-before' || operation === 'row-after') {
    const at = operation === 'row-before' ? r : bottom;
    const crossing = records.filter(item => item.section === section && item.r < at && (item.bottom > at || item.cell.rowSpan === 0));
    for (const item of crossing) if (item.cell.rowSpan) item.cell.rowSpan++;
    const tr = section.insertRow(at - r + row.sectionRowIndex);
    for (let c = 0; c < width; c++) if (!crossing.some(item => item.col <= c && c < item.right)) blank(tr);
    return tr.cells[0] || cell;
  }
  if (operation === 'row-delete') {
    if (rows.length <= 1) return cell;
    const next = rows[r + 1], prev = rows[r - 1];
    deleteRowAt(info, r);
    return next?.cells[0] || prev?.cells[0] || table.querySelector('td,th');
  }
  if (operation === 'col-delete') {
    deleteColAt(info, col);
    return cell.isConnected ? cell : row.cells[0] || table.querySelector('td,th');
  }
  const at = operation === 'col-before' ? col : right;
  const crossing = records.filter(item => item.col < at && at < item.right);
  for (const item of crossing) item.cell.colSpan++;
  let inserted;
  for (const [index, tr] of rows.entries()) {
    if (crossing.some(item => item.r <= index && index < item.bottom)) continue;
    const after = [...tr.cells].find(other => byCell.get(other)?.col >= at);
    const newCell = blank(tr, after);
    if (index === r) inserted = newCell;
  }
  return inserted || cell;
}

function isRegularTable(page, grid) {
  return Boolean(
    grid && page.contains(grid) &&
    !grid.matches('[data-word-sheet],[data-word-columns]') &&
    !grid.closest('[data-word-base],[data-word-widget],[data-word-team]')
  );
}

function applyCellStyleBlock(targetCell, kind) {
  const text = targetCell.innerText || targetCell.textContent || '';
  const hasReal = Boolean(text.trim() || targetCell.querySelector('img,input'));
  if (kind === 'p') {
    if (!hasReal) { targetCell.replaceChildren(document.createElement('br')); return; }
    const p = document.createElement('p');
    p.textContent = text;
    targetCell.replaceChildren(p);
    return;
  }
  if (/^h[1-9]$/.test(kind) || kind === 'pre') {
    const level = /^h([7-9])$/.exec(kind)?.[1];
    const el = document.createElement(level ? 'h6' : kind);
    if (level) el.dataset.headingLevel = level;
    if (hasReal) el.textContent = text; else el.append(document.createElement('br'));
    targetCell.replaceChildren(el);
    return;
  }
  if (kind === 'ul' || kind === 'ol') {
    const list = document.createElement(kind);
    const lines = hasReal ? text.split(/\r?\n/).filter(Boolean) : [''];
    for (const line of lines) {
      const li = document.createElement('li');
      if (line) li.textContent = line; else li.append(document.createElement('br'));
      list.append(li);
    }
    targetCell.replaceChildren(list);
    return;
  }
  if (kind === 'task') {
    const p = document.createElement('p');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.setAttribute('aria-label', '完成待办');
    p.append(cb, document.createTextNode(' ' + (text.trim() || '')));
    targetCell.replaceChildren(p);
  }
}

function detectSingleCellStyle(c) {
  if (!c) return 'p';
  const first = c.firstElementChild;
  if (first) {
    const tag = first.tagName.toLowerCase();
    if (tag === 'h6' && /^[7-9]$/.test(first.dataset.headingLevel || '')) return 'h' + first.dataset.headingLevel;
    if (/^h[1-6]$/.test(tag) || tag === 'ol' || tag === 'ul' || tag === 'pre') return tag;
  }
  if (c.querySelector('input[type="checkbox"]')) return 'task';
  return 'p';
}

function detectCellStyle(cells) {
  if (!cells.length) return 'p';
  const first = detectSingleCellStyle(cells[0]);
  return cells.every(c => detectSingleCellStyle(c) === first) ? first : 'p';
}

function applyCellTextColor(cells, color) {
  for (const c of cells) {
    c.style.color = color || '';
    for (const span of [...c.querySelectorAll('span')]) {
      if (span.style.color) {
        span.style.color = '';
        if (!span.getAttribute('style') && !span.attributes.length) span.replaceWith(...span.childNodes);
      }
    }
  }
}

function clearCellTextHighlight(cell) {
  for (const span of [...cell.querySelectorAll('span')]) {
    if (span.style.backgroundColor) {
      span.style.backgroundColor = '';
      if (!span.getAttribute('style')?.trim() && span.attributes.length <= 1) {
        span.replaceWith(...span.childNodes);
      }
    }
  }
}

function applyCellTextHighlight(cells, color) {
  for (const c of cells) {
    clearCellTextHighlight(c);
    if (!color) continue;
    const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.data && n.data.trim() && !n.parentElement?.closest('code,pre')) textNodes.push(n);
    }
    if (textNodes.length) {
      for (const n of textNodes) {
        const span = document.createElement('span');
        span.style.backgroundColor = color;
        n.before(span);
        span.append(n);
      }
    } else {
      const span = document.createElement('span');
      span.style.backgroundColor = color;
      span.append(document.createElement('br'));
      c.replaceChildren(span);
    }
  }
}

function detectCellFill(cells) {
  if (!cells.length) return '';
  const first = normalizeHexColor(cells[0].style.backgroundColor);
  return cells.every(c => normalizeHexColor(c.style.backgroundColor) === first) ? first : '';
}

function detectCellTextColor(cells) {
  if (!cells.length) return '#1f2329';
  const read = c => normalizeHexColor(c.style.color || c.querySelector('span[style*="color"]')?.style.color) || '#1f2329';
  const first = read(cells[0]);
  return cells.every(c => read(c) === first) ? first : '#1f2329';
}

function detectCellTextBg(cells) {
  if (!cells.length) return '';
  const read = c => normalizeHexColor(c.querySelector('span[style*="background"]')?.style.backgroundColor);
  const first = read(cells[0]);
  return cells.every(c => read(c) === first) ? first : '';
}

function toggleCellInlineFormat(cells, kind) {
  if (!cells.length) return;
  if (kind === 'code') {
    const allCoded = cells.every(c => {
      const t = c.textContent.trim();
      return !t || Boolean(c.querySelector('code'));
    }) && cells.some(c => Boolean(c.querySelector('code')));
    for (const c of cells) {
      if (allCoded) {
        for (const codeEl of [...c.querySelectorAll('code')]) codeEl.replaceWith(...codeEl.childNodes);
      } else if (c.textContent.trim() && !c.querySelector('code')) {
        const codeEl = document.createElement('code');
        codeEl.append(...c.childNodes);
        c.append(codeEl);
      }
    }
    return;
  }
  if (kind === 'bold') {
    const allOn = cells.every(c => /^(bold|[6-9]00)$/.test(c.style.fontWeight));
    for (const c of cells) c.style.fontWeight = allOn ? '' : '700';
    return;
  }
  if (kind === 'italic') {
    const allOn = cells.every(c => c.style.fontStyle === 'italic');
    for (const c of cells) c.style.fontStyle = allOn ? '' : 'italic';
    return;
  }
  const token = kind === 'underline' ? 'underline' : 'line-through';
  const hasTok = c => (c.style.textDecorationLine || '').split(/\s+/).includes(token);
  const allOn = cells.every(hasTok);
  for (const c of cells) {
    const set = new Set((c.style.textDecorationLine || '').split(/\s+/).filter(v => v === 'underline' || v === 'line-through'));
    if (allOn) set.delete(token); else set.add(token);
    c.style.textDecorationLine = [...set].join(' ');
  }
}

export function mountWordTables({page, changed, signal, onBlockAction, onFind}) {
  const workspace = page.closest('.word-workspace');
  const scrollEl = workspace.querySelector('.word-scroll');

  // 1. Legacy single-cell compact toolbar (kept hidden on cell focus).
  const tools = document.createElement('div');
  tools.className = 'word-table-tools';
  tools.hidden = true;
  tools.setAttribute('role', 'toolbar');
  tools.setAttribute('aria-label', '表格行列操作');

  const menu = document.createElement('div');
  menu.className = 'word-table-options';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');

  // 2. Feishu Table Selection Chrome (Top Col Bar, Left Row Bar, Corner, Inline Insert Dots + Blue Guide Line)
  const chrome = document.createElement('div');
  chrome.className = 'word-table-chrome';
  chrome.hidden = true;
  chrome.setAttribute('aria-hidden', 'false');

  const cornerBtn = document.createElement('button');
  cornerBtn.type = 'button';
  cornerBtn.className = 'word-table-corner';
  cornerBtn.title = '全选表格';
  cornerBtn.setAttribute('aria-label', '全选表格');
  cornerBtn.onmousedown = e => e.preventDefault();

  const colBar = document.createElement('div');
  colBar.className = 'word-table-col-bar';
  const rowBar = document.createElement('div');
  rowBar.className = 'word-table-row-bar';
  const insertDots = document.createElement('div');
  insertDots.className = 'word-table-insert-dots';
  const insertGuide = document.createElement('div');
  insertGuide.className = 'word-table-insert-guide';
  insertGuide.hidden = true;

  chrome.append(cornerBtn, colBar, rowBar, insertDots, insertGuide);

  // 3. Feishu 1:1 Floating Table Selection Toolbar, Popover, Submenu Flyout & Instant Dark Tooltip
  const selTools = document.createElement('div');
  selTools.className = 'word-table-sel-tools';
  selTools.hidden = true;
  selTools.setAttribute('role', 'toolbar');
  selTools.setAttribute('aria-label', '表格选区操作');

  const selMenu = document.createElement('div');
  selMenu.className = 'word-table-sel-popover';
  selMenu.hidden = true;
  selMenu.setAttribute('role', 'menu');

  const selSubMenu = document.createElement('div');
  selSubMenu.className = 'word-table-sel-popover word-tsel-list word-tsel-submenu';
  selSubMenu.hidden = true;
  selSubMenu.setAttribute('role', 'menu');

  const selTooltip = document.createElement('div');
  selTooltip.className = 'word-tsel-tooltip';
  selTooltip.hidden = true;
  selTooltip.setAttribute('role', 'tooltip');

  // 4. Multi-column layout controls + Feishu hover blue divider with '+' 新增分栏
  const colTools = document.createElement('div');
  colTools.className = 'word-table-tools word-columns-tools';
  colTools.hidden = true;
  colTools.setAttribute('role', 'toolbar');
  colTools.setAttribute('aria-label', '分栏布局操作');

  const colDivider = document.createElement('div');
  colDivider.className = 'word-col-divider';
  colDivider.hidden = true;
  const colDividerAdd = document.createElement('button');
  colDividerAdd.type = 'button';
  colDividerAdd.className = 'word-col-divider-add';
  colDividerAdd.textContent = '+';
  colDividerAdd.title = '新增分栏';
  colDividerAdd.setAttribute('aria-label', '新增分栏');
  colDividerAdd.onmousedown = e => e.preventDefault();
  colDivider.append(colDividerAdd);

  workspace.append(chrome, tools, menu, selTools, selMenu, selSubMenu, selTooltip, colTools, colDivider);

  let cell = null, table = null, hoveredTable = null, opener = null;
  let sel = null; // { mode: 'row'|'col'|'range'|'table', top, bottom, left, right, anchorR, anchorC }
  let selOpener = null;
  let colTable = null, colCell = null, colResize = null;
  let colDividerState = null, colSplitResize = null;
  let dragSelect = null;
  let suppressSelToolbar = false;
  let subMenuCloseTimer = 0;
  let quickColor = {type: 'bg', color: '#fff67a', ink: '#1f2329', badgeBg: '#fff28c'};

  const operations = {
    行: [['row-before', '在上方插入行'], ['row-after', '在下方插入行'], ['row-delete', '删除行']],
    列: [['col-before', '在左侧插入列'], ['col-after', '在右侧插入列'], ['col-delete', '删除列']],
    合并: [['merge-right', '向右合并单元格'], ['merge-down', '向下合并单元格'], ['split-cell', '拆分单元格']]
  };

  function clearCellSelectionHighlights(targetTable) {
    const scope = targetTable || page;
    for (const el of scope.querySelectorAll('[data-table-selected]')) el.removeAttribute('data-table-selected');
  }

  function hideTooltip() {
    selTooltip.hidden = true;
  }

  function setDeleteHover(active) {
    chrome.classList.toggle('is-delete-hover', Boolean(active));
    workspace.classList.toggle('word-table-delete-hover', Boolean(active));
  }

  function closeMenu() {
    menu.hidden = true;
    menu.classList.remove('word-table-fill-menu');
    opener?.setAttribute('aria-expanded', 'false');
    opener = null;
  }

  function closeSelSubMenu() {
    clearTimeout(subMenuCloseTimer);
    selSubMenu.hidden = true;
    selSubMenu.replaceChildren();
    selMenu.querySelector('.is-sub-open')?.classList.remove('is-sub-open');
  }

  function closeSelMenu() {
    closeSelSubMenu();
    selMenu.hidden = true;
    selMenu.className = 'word-table-sel-popover';
    selOpener?.setAttribute('aria-expanded', 'false');
    selOpener = null;
  }

  function clearSelection() {
    suppressSelToolbar = false;
    setDeleteHover(false);
    hideTooltip();
    if (!sel && !workspace.classList.contains('word-table-selecting')) return;
    sel = null;
    clearCellSelectionHighlights();
    selTools.hidden = true;
    closeSelMenu();
    workspace.classList.remove('word-table-selecting');
    delete chrome.dataset.selectMode;
  }

  function hideColumns() {
    colTools.hidden = true;
    colDivider.hidden = true;
    colTable = null;
    colCell = null;
    colDividerState = null;
  }

  function hideChrome() {
    chrome.hidden = true;
    insertGuide.hidden = true;
    hoveredTable = null;
  }

  function hide() {
    tools.hidden = true;
    closeMenu();
    clearSelection();
    hideChrome();
    cell = null;
    table = null;
    hideColumns();
  }

  function activeTable() {
    return (table?.isConnected ? table : null) || (hoveredTable?.isConnected ? hoveredTable : null);
  }

  function getSelectedCells() {
    const t = activeTable();
    if (!t || !sel) return [];
    const info = tableLayout(t);
    return recordsInRect(info, sel).items.map(r => r.cell);
  }

  function paintCellSelection() {
    clearCellSelectionHighlights();
    const t = activeTable();
    if (!t || !sel) {
      workspace.classList.remove('word-table-selecting');
      selTools.hidden = true;
      delete chrome.dataset.selectMode;
      return;
    }
    const info = tableLayout(t);
    const {rect, items} = recordsInRect(info, sel);
    sel.top = rect.top; sel.bottom = rect.bottom; sel.left = rect.left; sel.right = rect.right;
    for (const rec of items) rec.cell.dataset.tableSelected = 'true';
    workspace.classList.add('word-table-selecting');
    chrome.dataset.selectMode = sel.mode || 'range';
    tools.hidden = true;
    closeMenu();
    syncSelToolbar();
    positionChrome();
    if (suppressSelToolbar) {
      selTools.hidden = true;
      closeSelMenu();
    } else {
      positionSelToolbar();
    }
  }

  function selectGridRange(targetTable, nextSel, {suppressToolbar = false} = {}) {
    if (!isRegularTable(page, targetTable) || !page.isContentEditable) return;
    table = targetTable;
    hoveredTable = targetTable;
    sel = {...nextSel};
    suppressSelToolbar = Boolean(suppressToolbar);
    if (!suppressToolbar) page.dispatchEvent(new Event('word-block-menu-close'));
    try { getSelection()?.removeAllRanges(); } catch {}
    paintCellSelection();
  }

  function focus(target) {
    if (!target || !target.isConnected) return;
    clearSelection();
    page.focus({preventScroll: true});
    const range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(true);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    track(target);
  }

  // ---- Render & position Feishu Row/Column Control Bars + Boundary Insert Dots ----
  function measureBoundaries(t, info) {
    const tRect = t.getBoundingClientRect();
    const colLefts = new Array(info.width).fill(null);
    const colRights = new Array(info.width).fill(null);
    const rowTops = new Array(info.height).fill(null);
    const rowBottoms = new Array(info.height).fill(null);
    for (const rec of info.records) {
      const r = rec.cell.getBoundingClientRect();
      if ((rec.cell.colSpan || 1) === 1) {
        colLefts[rec.col] = colLefts[rec.col] == null ? r.left : Math.min(colLefts[rec.col], r.left);
        colRights[rec.col] = colRights[rec.col] == null ? r.right : Math.max(colRights[rec.col], r.right);
      }
      if (rec.bottom - rec.r === 1) {
        rowTops[rec.r] = rowTops[rec.r] == null ? r.top : Math.min(rowTops[rec.r], r.top);
        rowBottoms[rec.r] = rowBottoms[rec.r] == null ? r.bottom : Math.max(rowBottoms[rec.r], r.bottom);
      }
    }
    const cols = [];
    for (let c = 0; c < info.width; c++) {
      const prevR = c > 0 ? cols[c - 1].right : tRect.left;
      const l = colLefts[c] ?? prevR;
      const r = colRights[c] ?? (c === info.width - 1 ? tRect.right : l + tRect.width / info.width);
      cols.push({left: l, right: r, width: Math.max(12, r - l)});
    }
    const rows = [];
    for (let i = 0; i < info.height; i++) {
      const trRect = info.rows[i].getBoundingClientRect();
      const top = rowTops[i] ?? trRect.top;
      const bottom = rowBottoms[i] ?? trRect.bottom;
      rows.push({top, bottom, height: Math.max(14, bottom - top)});
    }
    return {tRect, cols, rows};
  }

  function positionChrome() {
    const t = activeTable();
    if (!t || !isRegularTable(page, t) || !page.isContentEditable) { hideChrome(); return; }
    const scrollRect = scrollEl.getBoundingClientRect();
    const info = tableLayout(t);
    if (!info.rows.length || !info.width) { hideChrome(); return; }
    const {tRect, cols, rows} = measureBoundaries(t, info);
    if (tRect.bottom < scrollRect.top + 16 || tRect.top > scrollRect.bottom - 16 || tRect.width < 24) {
      chrome.hidden = true;
      return;
    }
    chrome.hidden = false;

    // Corner select-all button (subtle seamless Feishu corner)
    cornerBtn.style.left = (tRect.left - 10) + 'px';
    cornerBtn.style.top = (tRect.top - 10) + 'px';
    cornerBtn.classList.toggle('is-selected', Boolean(sel && sel.mode === 'table'));

    // Top Column Bar (flush continuous Feishu bar)
    colBar.style.left = tRect.left + 'px';
    colBar.style.top = (tRect.top - 10) + 'px';
    colBar.style.width = tRect.width + 'px';
    colBar.replaceChildren();
    for (let c = 0; c < cols.length; c++) {
      const seg = document.createElement('button');
      seg.type = 'button';
      seg.className = 'word-table-col-seg';
      seg.style.left = (cols[c].left - tRect.left) + 'px';
      seg.style.width = cols[c].width + 'px';
      seg.title = '选中第 ' + (c + 1) + ' 列';
      seg.setAttribute('aria-label', '选中第 ' + (c + 1) + ' 列');
      const isSelected = Boolean(sel && (sel.mode === 'col' || sel.mode === 'table') && c >= sel.left && c <= sel.right);
      if (isSelected) seg.classList.add('is-selected');
      seg.onmousedown = e => e.preventDefault();
      seg.onclick = e => {
        const curInfo = tableLayout(t);
        if (e.shiftKey && sel && sel.mode === 'col') {
          const anchor = sel.anchorC ?? sel.left;
          selectGridRange(t, {mode: 'col', top: 0, bottom: curInfo.height - 1, left: Math.min(anchor, c), right: Math.max(anchor, c), anchorR: 0, anchorC: anchor});
        } else {
          selectGridRange(t, {mode: 'col', top: 0, bottom: curInfo.height - 1, left: c, right: c, anchorR: 0, anchorC: c});
        }
      };
      colBar.append(seg);
    }

    // Left Row Bar (flush continuous Feishu bar)
    rowBar.style.left = (tRect.left - 10) + 'px';
    rowBar.style.top = tRect.top + 'px';
    rowBar.style.height = tRect.height + 'px';
    rowBar.replaceChildren();
    for (let r = 0; r < rows.length; r++) {
      const seg = document.createElement('button');
      seg.type = 'button';
      seg.className = 'word-table-row-seg';
      seg.style.top = (rows[r].top - tRect.top) + 'px';
      seg.style.height = rows[r].height + 'px';
      seg.title = '选中第 ' + (r + 1) + ' 行';
      seg.setAttribute('aria-label', '选中第 ' + (r + 1) + ' 行');
      const isSelected = Boolean(sel && (sel.mode === 'row' || sel.mode === 'table') && r >= sel.top && r <= sel.bottom);
      if (isSelected) seg.classList.add('is-selected');
      seg.onmousedown = e => e.preventDefault();
      seg.onclick = e => {
        const curInfo = tableLayout(t);
        if (e.shiftKey && sel && sel.mode === 'row') {
          const anchor = sel.anchorR ?? sel.top;
          selectGridRange(t, {mode: 'row', top: Math.min(anchor, r), bottom: Math.max(anchor, r), left: 0, right: curInfo.width - 1, anchorR: anchor, anchorC: 0});
        } else {
          selectGridRange(t, {mode: 'row', top: r, bottom: r, left: 0, right: curInfo.width - 1, anchorR: r, anchorC: 0});
        }
      };
      rowBar.append(seg);
    }

    // Inline boundary insert dots (row dots on left, col dots on top — dead-centered on boundary)
    insertGuide.hidden = true;
    insertDots.replaceChildren();
    const rowBoundaries = [rows[0].top, ...rows.map(r => r.bottom)];
    for (let i = 0; i < rowBoundaries.length; i++) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'word-table-insert-dot';
      dot.dataset.axis = 'row';
      dot.title = '插入行';
      dot.setAttribute('aria-label', '插入行');
      dot.style.left = (tRect.left - 25) + 'px';
      dot.style.top = (rowBoundaries[i] - 8) + 'px';
      dot.onmousedown = e => e.preventDefault();
      dot.onpointerenter = () => {
        const liveRect = t.getBoundingClientRect();
        const liveRow = i < info.rows.length ? info.rows[i].getBoundingClientRect().top : info.rows[info.rows.length - 1].getBoundingClientRect().bottom;
        insertGuide.hidden = false;
        insertGuide.dataset.axis = 'row';
        insertGuide.style.left = liveRect.left + 'px';
        insertGuide.style.top = (liveRow - 1) + 'px';
        insertGuide.style.width = liveRect.width + 'px';
        insertGuide.style.height = '2px';
      };
      dot.onpointerleave = () => { insertGuide.hidden = true; };
      dot.onclick = () => {
        insertGuide.hidden = true;
        const nextCell = insertRowAt(t, i);
        if (nextCell) { focus(nextCell); changed({target: t}); positionChrome(); }
      };
      insertDots.append(dot);
    }
    const colBoundaries = [cols[0].left, ...cols.map(c => c.right)];
    for (let i = 0; i < colBoundaries.length; i++) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'word-table-insert-dot';
      dot.dataset.axis = 'col';
      dot.title = '插入列';
      dot.setAttribute('aria-label', '插入列');
      dot.style.left = (colBoundaries[i] - 8) + 'px';
      dot.style.top = (tRect.top - 25) + 'px';
      dot.onmousedown = e => e.preventDefault();
      dot.onpointerenter = () => {
        const liveRect = t.getBoundingClientRect();
        const liveCol = i < cols.length ? cols[i].left + (liveRect.left - tRect.left) : liveRect.right;
        insertGuide.hidden = false;
        insertGuide.dataset.axis = 'col';
        insertGuide.style.left = (liveCol - 1) + 'px';
        insertGuide.style.top = liveRect.top + 'px';
        insertGuide.style.width = '2px';
        insertGuide.style.height = liveRect.height + 'px';
      };
      dot.onpointerleave = () => { insertGuide.hidden = true; };
      dot.onclick = () => {
        insertGuide.hidden = true;
        const nextCell = insertColAt(t, i);
        if (nextCell) { focus(nextCell); changed({target: t}); positionChrome(); }
      };
      insertDots.append(dot);
    }
  }

  cornerBtn.onclick = () => {
    const t = activeTable();
    if (!t) return;
    const info = tableLayout(t);
    selectGridRange(t, {mode: 'table', top: 0, bottom: info.height - 1, left: 0, right: info.width - 1, anchorR: 0, anchorC: 0});
  };

  // ---- Build Exact Feishu 1:1 Table Selection Floating Toolbar ----
  const selButtons = {};

  function showTooltip(btn) {
    if (!btn || !selMenu.hidden || btn.disabled) { hideTooltip(); return; }
    const tip = btn.dataset.tip;
    if (!tip) { hideTooltip(); return; }
    const shortcut = btn.dataset.shortcut || '';
    selTooltip.replaceChildren();
    const labelSpan = document.createElement('span');
    labelSpan.textContent = tip;
    selTooltip.append(labelSpan);
    if (shortcut) {
      const kbd = document.createElement('span');
      kbd.className = 'word-tsel-tip-kbd';
      kbd.textContent = shortcut;
      selTooltip.append(kbd);
    }
    selTooltip.hidden = false;
    const br = btn.getBoundingClientRect();
    const tw = selTooltip.offsetWidth;
    const th = selTooltip.offsetHeight;
    const left = Math.max(8, Math.min(br.left + br.width / 2 - tw / 2, innerWidth - tw - 8));
    const top = br.top - th - 8 >= 6 ? br.top - th - 8 : br.bottom + 8;
    selTooltip.style.left = left + 'px';
    selTooltip.style.top = top + 'px';
    selTooltip.dataset.placement = br.top - th - 8 >= 6 ? 'top' : 'bottom';
  }

  function bindTip(btn, tip, shortcut = '') {
    btn.dataset.tip = tip;
    if (shortcut) btn.dataset.shortcut = shortcut;
    else delete btn.dataset.shortcut;
    btn.removeAttribute('title');
    btn.setAttribute('aria-label', shortcut ? `${tip} (${shortcut})` : tip);
  }

  function addSep(full = false) {
    const sep = document.createElement('span');
    sep.className = full ? 'word-tbar-sep is-full' : 'word-tbar-sep';
    sep.setAttribute('aria-hidden', 'true');
    selTools.append(sep);
    return sep;
  }

  function addSelBtn({key, title, shortcut = '', isMenu = false, className = '', parent = selTools, onClick}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'word-tsel-btn' + (className ? ' ' + className : '');
    bindTip(btn, title, shortcut);
    if (isMenu) { btn.setAttribute('aria-haspopup', 'menu'); btn.setAttribute('aria-expanded', 'false'); }
    btn.onmousedown = e => e.preventDefault();
    btn.onpointerenter = () => showTooltip(btn);
    btn.onpointerleave = () => hideTooltip();
    btn.onfocus = () => { if (btn.matches(':focus-visible')) showTooltip(btn); };
    btn.onblur = () => hideTooltip();
    btn.onclick = () => { hideTooltip(); onClick(btn); };
    parent.append(btn);
    if (key) selButtons[key] = btn;
    return btn;
  }

  function openSelPopover(anchorBtn, extraClass, build, {align = 'start', anchorEl = anchorBtn} = {}) {
    const wasSame = selOpener === anchorBtn && !selMenu.hidden;
    closeSelMenu();
    hideTooltip();
    if (wasSame) return;
    selOpener = anchorBtn;
    anchorBtn.setAttribute('aria-expanded', 'true');
    selMenu.className = 'word-table-sel-popover' + (extraClass ? ' ' + extraClass : '');
    selMenu.replaceChildren();
    build(selMenu);
    selMenu.hidden = false;
    const r = anchorEl.getBoundingClientRect();
    const w = selMenu.offsetWidth, h = selMenu.offsetHeight;
    const rawLeft = align === 'center' ? r.left + r.width / 2 - w / 2 : r.left;
    selMenu.style.left = Math.max(8, Math.min(rawLeft, innerWidth - w - 8)) + 'px';
    selMenu.style.top = (r.bottom + h + 8 <= innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8)) + 'px';
  }

  function popItem(parent, label, run, {icon = null, active = false, disabled = false, hasSub = false} = {}) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'word-tsel-menu-item' + (active ? ' is-active' : '');
    b.setAttribute('role', active ? 'menuitemradio' : 'menuitem');
    if (active) b.setAttribute('aria-checked', 'true');
    b.disabled = disabled;
    if (icon) {
      const iconWrap = document.createElement('span');
      iconWrap.className = 'word-tsel-item-icon';
      iconWrap.append(typeof icon === 'string' ? makeSvg(icon) : icon);
      b.append(iconWrap);
    }
    const textSpan = document.createElement('span');
    textSpan.className = 'word-tsel-item-label';
    textSpan.textContent = label;
    b.append(textSpan);
    if (hasSub) {
      const arrow = document.createElement('span');
      arrow.className = 'word-tsel-item-tail';
      arrow.append(makeSvg('chevronRight'));
      b.append(arrow);
    } else if (active) {
      const check = document.createElement('span');
      check.className = 'word-tsel-item-check';
      check.append(makeSvg('check'));
      b.append(check);
    }
    b.onmousedown = e => e.preventDefault();
    if (run) {
      b.onclick = () => { closeSelMenu(); run(); };
    }
    parent.append(b);
    return b;
  }

  function popSep(parent) {
    const hr = document.createElement('div');
    hr.className = 'word-tsel-pop-sep';
    hr.setAttribute('role', 'separator');
    parent.append(hr);
  }

  // 1. 设置为标题行 / 取消标题行 / 设置为标题列 / 取消标题列
  const headerBtn = addSelBtn({
    key: 'header', title: '设置为标题行',
    onClick: () => {
      const t = activeTable();
      if (!t || !sel) return;
      toggleTableHeader(t, sel.mode === 'col' ? 'col' : 'row');
      changed({target: t});
      syncSelToolbar();
      showTooltip(headerBtn);
    }
  });
  headerBtn.append(makeSvg('headerRow'));

  // 2. 合并单元格 / 拆分单元格
  const mergeBtn = addSelBtn({
    key: 'merge', title: '合并单元格',
    onClick: () => {
      const t = activeTable();
      if (!t || !sel) return;
      const info = tableLayout(t);
      const {items} = recordsInRect(info, sel);
      if (items.length > 1) {
        const merged = mergeCellRange(t, sel);
        if (merged) {
          const after = tableLayout(t).byCell.get(merged);
          sel = after ? {mode: 'range', top: after.r, bottom: after.bottom - 1, left: after.col, right: after.right - 1} : null;
          changed({target: t});
          paintCellSelection();
          showTooltip(mergeBtn);
        }
      } else if (items.length === 1 && ((items[0].cell.colSpan || 1) > 1 || (items[0].bottom - items[0].r) > 1)) {
        const splitTarget = editGrid(t, items[0].cell, 'split-cell');
        changed({target: t});
        focus(splitTarget);
      }
    }
  });
  mergeBtn.append(makeSvg('merge'));

  addSep();

  // 3. 单元格背景颜色 (🎨 palette)
  const bgBtn = addSelBtn({
    key: 'cellBg', title: '单元格背景颜色', isMenu: true,
    onClick: btn => openSelPopover(btn, 'word-tsel-palette', pop => {
      const activeFill = detectCellFill(getSelectedCells());
      const cap = document.createElement('div');
      cap.className = 'word-tsel-pop-title';
      cap.textContent = '单元格背景颜色';
      const grid = document.createElement('div');
      grid.className = 'word-tsel-swatches';
      for (const [label, color] of FEISHU_CELL_FILLS) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.setAttribute('role', 'menuitem');
        sw.className = 'word-tsel-swatch' + (activeFill === color.toLowerCase() ? ' is-active' : '');
        sw.title = label;
        sw.setAttribute('aria-label', '单元格背景颜色 · ' + label);
        sw.style.backgroundColor = color || '#ffffff';
        if (!color) sw.dataset.empty = 'true';
        sw.onmousedown = e => e.preventDefault();
        sw.onclick = () => {
          const t = activeTable(), cells = getSelectedCells();
          for (const c of cells) c.style.backgroundColor = color;
          closeSelMenu();
          if (t) changed({target: t});
        };
        grid.append(sw);
      }
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'word-tsel-reset';
      reset.textContent = '恢复默认';
      reset.onmousedown = e => e.preventDefault();
      reset.onclick = () => {
        const t = activeTable(), cells = getSelectedCells();
        for (const c of cells) c.style.backgroundColor = '';
        closeSelMenu();
        if (t) changed({target: t});
      };
      pop.append(cap, grid, reset);
    }, {align: 'center'})
  });
  bgBtn.append(makeSvg('palette'));

  addSep();

  // 4. T ▾ (文字样式 — 正文 / H1-H3 / 其他标题> H4-H9 / 有序列表 / 无序列表 / 任务 / 代码块)
  const styleIconSlot = document.createElement('span');
  styleIconSlot.className = 'word-tsel-icon-slot';
  styleIconSlot.append(makeSvg('textT'));
  const styleBtn = addSelBtn({
    key: 'style', title: '文字样式', isMenu: true, className: 'word-tsel-dropdown',
    onClick: btn => openSelPopover(btn, 'word-tsel-list word-tsel-style-menu', pop => {
      const curStyle = detectCellStyle(getSelectedCells());
      const applyStyle = tag => {
        const t = activeTable(), cells = getSelectedCells();
        for (const c of cells) applyCellStyleBlock(c, tag);
        if (t) changed({target: t});
        syncSelToolbar();
        positionChrome();
        positionSelToolbar();
      };
      const mainEntries = [
        ['p', '正文'],
        ['h1', '一级标题'],
        ['h2', '二级标题'],
        ['h3', '三级标题'],
        ['hn', '其他标题'],
        ['ol', '有序列表'],
        ['ul', '无序列表'],
        ['task', '任务'],
        ['pre', '代码块']
      ];
      const otherHeadings = [
        ['h4', '四级标题'],
        ['h5', '五级标题'],
        ['h6', '六级标题'],
        ['h7', '七级标题'],
        ['h8', '八级标题'],
        ['h9', '九级标题']
      ];
      const openOtherSubMenu = anchorItem => {
        clearTimeout(subMenuCloseTimer);
        selSubMenu.replaceChildren();
        anchorItem.classList.add('is-sub-open');
        for (const [subTag, subLabel] of otherHeadings) {
          popItem(selSubMenu, subLabel, () => applyStyle(subTag), {
            icon: makeStyleIcon(subTag),
            active: curStyle === subTag
          });
        }
        selSubMenu.hidden = false;
        const ir = anchorItem.getBoundingClientRect();
        const pr = selMenu.getBoundingClientRect();
        const sw = selSubMenu.offsetWidth || 184;
        const sh = selSubMenu.offsetHeight || 220;
        const left = pr.right + sw + 10 <= innerWidth ? pr.right + 4 : Math.max(8, pr.left - sw - 4);
        const top = Math.max(8, Math.min(ir.top - 6, innerHeight - sh - 8));
        selSubMenu.style.left = left + 'px';
        selSubMenu.style.top = top + 'px';
      };
      const scheduleCloseSub = () => {
        clearTimeout(subMenuCloseTimer);
        subMenuCloseTimer = setTimeout(() => closeSelSubMenu(), 140);
      };
      selSubMenu.onpointerenter = () => clearTimeout(subMenuCloseTimer);
      selSubMenu.onpointerleave = () => scheduleCloseSub();

      for (const [tag, label] of mainEntries) {
        if (tag === 'hn') {
          const isOtherActive = /^h[4-9]$/.test(curStyle);
          const item = popItem(pop, label, null, {
            icon: makeStyleIcon('hn'),
            active: isOtherActive,
            hasSub: true
          });
          item.onpointerenter = () => openOtherSubMenu(item);
          item.onpointerleave = () => scheduleCloseSub();
          item.onclick = e => { e.stopPropagation(); openOtherSubMenu(item); };
        } else {
          const item = popItem(pop, label, () => applyStyle(tag), {
            icon: makeStyleIcon(tag),
            active: curStyle === tag
          });
          item.onpointerenter = () => closeSelSubMenu();
        }
      }
    }, {align: 'start'})
  });
  styleBtn.append(styleIconSlot, makeSvg('chevronDown', 'word-tsel-chevron'));

  addSep();

  // 5. ≡ ▾ (水平对齐 + 垂直对齐，带完整飞书原版图标与蓝色勾选)
  const alignIconSlot = document.createElement('span');
  alignIconSlot.className = 'word-tsel-icon-slot';
  alignIconSlot.append(makeSvg('alignLeftBar'));
  const alignBtn = addSelBtn({
    key: 'align', title: '对齐方式', isMenu: true, className: 'word-tsel-dropdown',
    onClick: btn => openSelPopover(btn, 'word-tsel-list word-tsel-align-menu', pop => {
      const cells = getSelectedCells();
      const curH = cells[0]?.style.textAlign || 'left';
      const curV = cells[0]?.style.verticalAlign || 'top';
      for (const [val, iconKey, label] of [
        ['left', 'alignLeft', '左对齐'],
        ['center', 'alignCenter', '居中对齐'],
        ['right', 'alignRight', '右对齐']
      ]) {
        popItem(pop, label, () => {
          const t = activeTable();
          for (const c of getSelectedCells()) c.style.textAlign = val;
          if (t) changed({target: t});
          syncSelToolbar();
        }, {icon: iconKey, active: curH === val});
      }
      popSep(pop);
      for (const [val, iconKey, label] of [
        ['top', 'vAlignTop', '顶部对齐'],
        ['middle', 'vAlignMiddle', '垂直居中'],
        ['bottom', 'vAlignBottom', '底部对齐']
      ]) {
        popItem(pop, label, () => {
          const t = activeTable();
          for (const c of getSelectedCells()) c.style.verticalAlign = val;
          if (t) changed({target: t});
        }, {icon: iconKey, active: curV === val});
      }
    }, {align: 'start'})
  });
  alignBtn.append(alignIconSlot, makeSvg('chevronDown', 'word-tsel-chevron'));

  addSep();

  // 6-10. B / S / I / U / </> (统一飞书矢量图标)
  for (const [key, title, shortcut, iconKey] of [
    ['bold', '粗体', 'Ctrl + B', 'bold'],
    ['strike', '删除线', 'Ctrl + Shift + X', 'strike'],
    ['italic', '斜体', 'Ctrl + I', 'italic'],
    ['underline', '下划线', 'Ctrl + U', 'underline'],
    ['code', '代码', 'Ctrl + Shift + C', 'code']
  ]) {
    const btn = addSelBtn({
      key, title, shortcut,
      onClick: () => {
        const t = activeTable();
        toggleCellInlineFormat(getSelectedCells(), key);
        if (t) changed({target: t});
        syncSelToolbar();
      }
    });
    btn.append(makeSvg(iconKey));
  }

  // 11. A | ▾ (飞书分体式字体颜色与背景控件：左侧 A 一键应用，右侧 ▾ 展开双区色板)
  const colorSplit = document.createElement('div');
  colorSplit.className = 'word-tsel-color-split';
  const colorBadge = document.createElement('span');
  colorBadge.className = 'word-tsel-a-badge';
  colorBadge.textContent = 'A';
  function syncQuickColorBadge() {
    colorBadge.style.backgroundColor = quickColor.badgeBg || '#fff28c';
    colorBadge.style.color = quickColor.ink || '#1f2329';
    colorBadge.style.borderColor = quickColor.badgeBg === '#ffffff' ? '#dee0e3' : 'transparent';
  }
  syncQuickColorBadge();

  const colorApplyBtn = addSelBtn({
    key: 'colorApply', title: '字体颜色与背景', className: 'word-tsel-color-apply', parent: colorSplit,
    onClick: () => {
      const t = activeTable(), cells = getSelectedCells();
      if (!cells.length) return;
      if (quickColor.type === 'ink') applyCellTextColor(cells, quickColor.color);
      else applyCellTextHighlight(cells, quickColor.color);
      if (t) changed({target: t});
    }
  });
  colorApplyBtn.append(colorBadge);

  const colorArrowBtn = addSelBtn({
    key: 'color', title: '更多颜色', isMenu: true, className: 'word-tsel-color-arrow', parent: colorSplit,
    onClick: btn => openSelPopover(btn, 'word-tsel-palette', pop => {
      const cells = getSelectedCells();
      const activeInk = detectCellTextColor(cells);
      const activeBg = detectCellTextBg(cells);
      const inkCap = document.createElement('div');
      inkCap.className = 'word-tsel-pop-title';
      inkCap.textContent = '字体颜色';
      const inkGrid = document.createElement('div');
      inkGrid.className = 'word-tsel-swatches';
      for (const [label, color] of FEISHU_TEXT_INKS) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.setAttribute('role', 'menuitem');
        sw.className = 'word-tsel-ink-swatch' + (activeInk === color.toLowerCase() ? ' is-active' : '');
        sw.title = '字体颜色 · ' + label;
        sw.setAttribute('aria-label', '字体颜色 · ' + label);
        sw.textContent = 'A';
        sw.style.color = color;
        sw.onmousedown = e => e.preventDefault();
        sw.onclick = () => {
          const t = activeTable();
          applyCellTextColor(getSelectedCells(), color);
          quickColor = {type: 'ink', color, ink: color, badgeBg: '#ffffff'};
          syncQuickColorBadge();
          closeSelMenu();
          if (t) changed({target: t});
        };
        inkGrid.append(sw);
      }
      const bgCap = document.createElement('div');
      bgCap.className = 'word-tsel-pop-title word-tsel-pop-title-gap';
      bgCap.textContent = '背景颜色';
      const bgGrid = document.createElement('div');
      bgGrid.className = 'word-tsel-swatches';
      for (const [label, color] of FEISHU_TEXT_BG_FILLS) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.setAttribute('role', 'menuitem');
        sw.className = 'word-tsel-swatch' + (activeBg === color.toLowerCase() ? ' is-active' : '');
        sw.title = '背景颜色 · ' + label;
        sw.setAttribute('aria-label', '背景颜色 · ' + label);
        sw.style.backgroundColor = color || '#ffffff';
        if (!color) sw.dataset.empty = 'true';
        sw.onmousedown = e => e.preventDefault();
        sw.onclick = () => {
          const t = activeTable();
          applyCellTextHighlight(getSelectedCells(), color);
          quickColor = {type: 'bg', color, ink: '#1f2329', badgeBg: color || '#fff28c'};
          syncQuickColorBadge();
          closeSelMenu();
          if (t) changed({target: t});
        };
        bgGrid.append(sw);
      }
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'word-tsel-reset';
      reset.textContent = '恢复默认';
      reset.onmousedown = e => e.preventDefault();
      reset.onclick = () => {
        const t = activeTable(), targets = getSelectedCells();
        applyCellTextColor(targets, '');
        applyCellTextHighlight(targets, '');
        quickColor = {type: 'bg', color: '#fff67a', ink: '#1f2329', badgeBg: '#fff28c'};
        syncQuickColorBadge();
        closeSelMenu();
        if (t) changed({target: t});
      };
      pop.append(inkCap, inkGrid, bgCap, bgGrid, reset);
    }, {align: 'center', anchorEl: colorSplit})
  });
  colorArrowBtn.append(makeSvg('chevronDown', 'word-tsel-chevron'));
  selTools.append(colorSplit);

  // Full-height Feishu divider separating formatting section from actions section
  addSep(true);

  // 12. ⊞◇ (更多操作 — 精确 4 项飞书图标菜单：复制链接 / 文档内搜索 / 网页搜索 / 保存为模板)
  const appsBtn = addSelBtn({
    key: 'more', title: '更多操作', isMenu: true,
    onClick: btn => openSelPopover(btn, 'word-tsel-list word-tsel-more-menu', pop => {
      const t = activeTable();
      if (!t || !sel) return;
      const selectedText = getSelectedCells().map(c => (c.innerText || c.textContent || '').trim()).filter(Boolean).join(' ').slice(0, 120);
      popItem(pop, '复制链接', () => { onBlockAction?.('link', t); }, {icon: 'link', disabled: !onBlockAction});
      popItem(pop, '文档内搜索', () => { onFind?.(appsBtn, selectedText); }, {icon: 'docSearch', disabled: !onFind});
      popItem(pop, '网页搜索', () => {
        const url = selectedText ? 'https://www.bing.com/search?q=' + encodeURIComponent(selectedText) : 'https://www.bing.com/';
        window.open(url, '_blank', 'noopener,noreferrer');
      }, {icon: 'webSearch'});
      popItem(pop, '保存为模板', () => { onBlockAction?.('template', t); }, {icon: 'template', disabled: !onBlockAction});
    }, {align: 'start'})
  });
  appsBtn.append(makeSvg('apps'));

  // 13. ≡↘ (分享)
  const shareBtn = addSelBtn({
    key: 'share', title: '分享',
    onClick: () => {
      const t = activeTable();
      if (t) onBlockAction?.('share', t);
    }
  });
  shareBtn.append(makeSvg('share'));

  const sepTrash = addSep();

  // 14. 🗑 (删除行 / 删除列 / 删除表格 — 悬停时高亮对应行/列条为红色预警)
  const trashBtn = addSelBtn({
    key: 'delete', title: '删除行', className: 'word-tsel-danger',
    onClick: async () => {
      setDeleteHover(false);
      const t = activeTable();
      if (!t || !sel) return;
      const info = tableLayout(t);
      const deletesWholeTable = sel.mode === 'table' ||
        (sel.mode === 'row' && sel.top === 0 && sel.bottom >= info.height - 1) ||
        (sel.mode === 'col' && sel.left === 0 && sel.right >= info.width - 1);
      if (deletesWholeTable) {
        closeSelMenu();
        if (!await openMacConfirm({title: '删除表格？', message: '将移除整个表格及其中的内容。', confirmText: '删除表格', tone: 'danger'})) return;
        if (!t.isConnected || !page.isContentEditable) return;
        let next = t.nextElementSibling || t.previousElementSibling;
        if (!next) { next = document.createElement('p'); next.append(document.createElement('br')); t.after(next); }
        t.remove(); hide(); focus(next); changed();
        return;
      }
      if (sel.mode === 'col') {
        for (let c = sel.right; c >= sel.left; c--) {
          deleteColAt(c === sel.right ? info : tableLayout(t), c);
        }
      } else {
        for (let r = sel.bottom; r >= sel.top; r--) {
          deleteRowAt(r === sel.bottom ? info : tableLayout(t), r);
        }
      }
      const nextCell = t.querySelector('td,th');
      clearSelection();
      changed({target: t});
      if (nextCell) focus(nextCell);
    }
  });
  trashBtn.append(makeSvg('trash'));
  trashBtn.addEventListener('pointerenter', () => setDeleteHover(true), {signal});
  trashBtn.addEventListener('pointerleave', () => setDeleteHover(false), {signal});

  function syncSelToolbar() {
    const t = activeTable();
    if (!t || !sel) return;
    const info = tableLayout(t);
    const {items} = recordsInRect(info, sel);
    const cells = items.map(i => i.cell);
    const isRange = sel.mode === 'range';
    const isCol = sel.mode === 'col';

    // Multi-cell drag selection hides Header Row/Col & Trash buttons (exact Feishu behavior)
    headerBtn.hidden = isRange;
    trashBtn.hidden = isRange;
    sepTrash.hidden = isRange;

    const headerActive = isCol ? t.dataset.headerCol === '1' : t.dataset.headerRow === '1';
    const headerTip = isCol
      ? (headerActive ? '取消标题列' : '设置为标题列')
      : (headerActive ? '取消标题行' : '设置为标题行');
    bindTip(headerBtn, headerTip);
    headerBtn.replaceChildren(makeSvg(isCol ? 'headerCol' : 'headerRow'));
    headerBtn.setAttribute('aria-pressed', String(headerActive));

    const canMerge = canMergeCells(items, sel);
    const canSplit = items.length === 1 && ((items[0].cell.colSpan || 1) > 1 || (items[0].bottom - items[0].r) > 1);
    mergeBtn.disabled = !canMerge && !canSplit;
    bindTip(mergeBtn, canSplit ? '拆分单元格' : '合并单元格');
    mergeBtn.setAttribute('aria-pressed', String(canSplit));
    mergeBtn.replaceChildren(makeSvg(canSplit ? 'split' : 'merge'));

    const curStyle = detectCellStyle(cells);
    styleIconSlot.replaceChildren(makeStyleIcon(curStyle));

    const curH = cells[0]?.style.textAlign || 'left';
    alignIconSlot.replaceChildren(makeSvg(curH === 'center' ? 'alignCenterBar' : curH === 'right' ? 'alignRightBar' : 'alignLeftBar'));

    selButtons.bold.setAttribute('aria-pressed', String(cells.length > 0 && cells.every(c => /^(bold|[6-9]00)$/.test(c.style.fontWeight))));
    selButtons.italic.setAttribute('aria-pressed', String(cells.length > 0 && cells.every(c => c.style.fontStyle === 'italic')));
    selButtons.underline.setAttribute('aria-pressed', String(cells.length > 0 && cells.every(c => (c.style.textDecorationLine || '').includes('underline'))));
    selButtons.strike.setAttribute('aria-pressed', String(cells.length > 0 && cells.every(c => (c.style.textDecorationLine || '').includes('line-through'))));
    selButtons.code.setAttribute('aria-pressed', String(cells.length > 0 && cells.some(c => Boolean(c.querySelector('code')))));

    shareBtn.disabled = !onBlockAction;
    const delLabel = sel.mode === 'table' ? '删除表格' : sel.mode === 'col' ? '删除列' : '删除行';
    bindTip(trashBtn, delLabel);
  }

  function positionSelToolbar() {
    const t = activeTable();
    if (!t || !sel || suppressSelToolbar || !page.isContentEditable) { selTools.hidden = true; hideTooltip(); return; }
    const cells = getSelectedCells();
    if (!cells.length) { selTools.hidden = true; hideTooltip(); return; }
    let minL = Infinity, maxR = -Infinity, minT = Infinity, maxB = -Infinity;
    for (const c of cells) {
      const r = c.getBoundingClientRect();
      minL = Math.min(minL, r.left);
      maxR = Math.max(maxR, r.right);
      minT = Math.min(minT, r.top);
      maxB = Math.max(maxB, r.bottom);
    }
    const scrollRect = scrollEl.getBoundingClientRect();
    if (maxB < scrollRect.top || minT > scrollRect.bottom) { selTools.hidden = true; hideTooltip(); return; }
    selTools.hidden = false;
    const tw = selTools.offsetWidth || 540;
    const th = selTools.offsetHeight || 42;
    const left = Math.max(8, Math.min(minL, innerWidth - tw - 8));
    const topGap = (sel.mode === 'col' || sel.mode === 'table') ? 16 : 12;
    const aboveTop = minT - th - topGap;
    const top = aboveTop >= scrollRect.top + 4 ? aboveTop : Math.min(innerHeight - th - 8, maxB + 10);
    selTools.style.left = left + 'px';
    selTools.style.top = Math.max(6, top) + 'px';
  }

  // Feishu Doc 1:1 behavior: do NOT show the legacy "行/列/合并/底色/删除表格" bar on single-cell focus.
  // Only show the clean grey row/col bars + inline boundary insert dots, and show the 15-control Feishu
  // selection toolbar when rows, columns, corner, or multi-cell ranges are selected.
  function position() {
    tools.hidden = true;
    closeMenu();
    if (!table?.isConnected || !cell?.isConnected || !page.isContentEditable) return;
    positionChrome();
    if (sel) positionSelToolbar();
  }

  function apply(operation) {
    if (!table?.isConnected || !cell?.isContentEditable) { hide(); return; }
    const next = editGrid(table, cell, operation);
    closeMenu();
    focus(next);
    changed({target: table});
  }

  for (const [name, items] of Object.entries(operations)) {
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = name + ' ▾';
    trigger.setAttribute('aria-label', name + '操作');
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.onmousedown = e => e.preventDefault();
    tools.append(trigger);
    trigger.onclick = () => {
      if (!cell?.isContentEditable || !table?.isConnected) { hide(); return; }
      const wasOpen = opener === trigger;
      closeMenu();
      if (wasOpen) return;
      opener = trigger;
      trigger.setAttribute('aria-expanded', 'true');
      menu.replaceChildren();
      menu.hidden = false;
      const layoutNow = tableLayout(table), selected = layoutNow.byCell.get(cell);
      for (const [key, label] of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('role', 'menuitem');
        b.textContent = label;
        b.disabled = (key === 'row-delete' && layoutNow.rows.length === 1) ||
          (key === 'col-delete' && layoutNow.width === 1) ||
          ((key === 'merge-right' || key === 'merge-down') && !mergeCandidate(layoutNow, selected, key)) ||
          (key === 'split-cell' && (!selected || ((cell.colSpan || 1) <= 1 && (selected.bottom - selected.r) <= 1)));
        b.onmousedown = e => e.preventDefault();
        b.onclick = () => apply(key);
        menu.append(b);
      }
      position();
      (menu.querySelector('button:enabled') || menu.firstElementChild)?.focus({preventScroll: true});
    };
  }

  const fillTrigger = document.createElement('button');
  fillTrigger.type = 'button';
  fillTrigger.textContent = '底色 ▾';
  fillTrigger.setAttribute('aria-label', '单元格底色');
  fillTrigger.setAttribute('aria-haspopup', 'menu');
  fillTrigger.setAttribute('aria-expanded', 'false');
  fillTrigger.onmousedown = e => e.preventDefault();
  tools.append(fillTrigger);
  fillTrigger.onclick = () => {
    if (!cell?.isContentEditable || !table?.isConnected) { hide(); return; }
    const wasOpen = opener === fillTrigger;
    closeMenu();
    if (wasOpen) return;
    opener = fillTrigger;
    fillTrigger.setAttribute('aria-expanded', 'true');
    menu.replaceChildren();
    menu.classList.add('word-table-fill-menu');
    menu.hidden = false;
    const gridSwatches = document.createElement('div');
    gridSwatches.className = 'word-table-swatches';
    for (const [label, color] of FEISHU_CELL_FILLS.slice(0, 8)) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.setAttribute('role', 'menuitem');
      swatch.title = label;
      swatch.setAttribute('aria-label', '底色 · ' + label);
      swatch.className = 'word-table-swatch';
      swatch.style.background = color || '#ffffff';
      if (!color) swatch.dataset.empty = 'true';
      swatch.onmousedown = e => e.preventDefault();
      swatch.onclick = () => {
        cell.style.backgroundColor = color;
        closeMenu(); focus(cell); changed({target: table});
      };
      gridSwatches.append(swatch);
    }
    const headerRowBtn = document.createElement('button');
    headerRowBtn.type = 'button';
    headerRowBtn.setAttribute('role', 'menuitem');
    headerRowBtn.textContent = '切换标题行';
    headerRowBtn.onmousedown = e => e.preventDefault();
    headerRowBtn.onclick = () => {
      toggleTableHeader(table, 'row');
      closeMenu(); focus(cell); changed({target: table});
    };
    const equalBtn = document.createElement('button');
    equalBtn.type = 'button';
    equalBtn.setAttribute('role', 'menuitem');
    equalBtn.textContent = '均分列宽';
    equalBtn.onmousedown = e => e.preventDefault();
    equalBtn.onclick = () => {
      distributeTableColumns(table);
      closeMenu(); focus(cell); changed({target: table});
    };
    menu.append(gridSwatches, headerRowBtn, equalBtn);
    position();
    menu.querySelector('button')?.focus({preventScroll: true});
  };

  const delTableBtn = document.createElement('button');
  delTableBtn.type = 'button';
  delTableBtn.textContent = '删除表格';
  delTableBtn.className = 'word-table-danger';
  delTableBtn.setAttribute('aria-label', '删除表格');
  delTableBtn.onmousedown = e => e.preventDefault();
  delTableBtn.onclick = async () => {
    const targetTable = table;
    if (!targetTable?.isConnected) return;
    closeMenu();
    if (!await openMacConfirm({title: '删除表格？', message: '将移除整个表格及其中的内容。', confirmText: '删除表格', tone: 'danger'})) return;
    if (!targetTable.isConnected || !page.isContentEditable) return;
    let next = targetTable.nextElementSibling || targetTable.previousElementSibling;
    if (!next) { next = document.createElement('p'); next.append(document.createElement('br')); targetTable.after(next); }
    targetTable.remove(); hide(); focus(next); changed();
  };
  tools.append(delTableBtn);

  // ---- Multi-column layout controls + Feishu Hover Blue Divider ('+ 新增分栏') ----
  function positionColumns() {
    if (!colTable?.isConnected || !page.isContentEditable) { hideColumns(); return; }
    const rect = colTable.getBoundingClientRect(), scroll = scrollEl.getBoundingClientRect();
    if (rect.bottom < scroll.top || rect.top > scroll.bottom) { hideColumns(); return; }
    const x = Math.max(scroll.left, Math.min(rect.left, innerWidth - colTools.offsetWidth - 4));
    const y = Math.max(scroll.top, Math.min(rect.top - colTools.offsetHeight - 4, scroll.bottom - colTools.offsetHeight));
    colTools.style.left = x + 'px';
    colTools.style.top = y + 'px';
    const count = colTable.rows[0]?.cells.length || 0;
    const addBtn = colTools.querySelector('[data-col-action="add"]');
    const delBtn = colTools.querySelector('[data-col-action="delete"]');
    if (addBtn) addBtn.disabled = count >= 5;
    if (delBtn) delBtn.disabled = count <= 2;
  }

  function colActionBtn(label, action, run) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.dataset.colAction = action;
    btn.onmousedown = e => e.preventDefault();
    btn.onclick = run;
    colTools.append(btn);
    return btn;
  }
  function insertColumnInSplit(splitTable, atIndex) {
    const tr = splitTable?.rows?.[0];
    if (!tr || tr.cells.length >= 5) return;
    const td = document.createElement('td');
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    td.append(p);
    tr.insertBefore(td, tr.cells[atIndex] || null);
    splitTable.dataset.wordColumns = String(tr.cells.length);
    for (const c of tr.cells) c.style.width = '';
    focus(p);
    changed({target: splitTable});
  }
  colActionBtn('+ 增加一栏', 'add', () => {
    if (!colTable?.isConnected || !colTable.rows[0]) return;
    insertColumnInSplit(colTable, colTable.rows[0].cells.length);
  });
  colActionBtn('删除当前栏', 'delete', () => {
    if (!colTable?.isConnected || !colCell || !colTable.rows[0]) return;
    const tr = colTable.rows[0];
    if (tr.cells.length <= 2) return;
    const next = colCell.nextElementSibling || colCell.previousElementSibling;
    colCell.remove();
    colTable.dataset.wordColumns = String(tr.cells.length);
    for (const c of tr.cells) c.style.width = '';
    focus(next);
    changed({target: colTable});
  });
  colActionBtn('等宽分布', 'equal', () => {
    if (!colTable?.isConnected || !colTable.rows[0]) return;
    for (const c of colTable.rows[0].cells) c.style.width = '';
    changed({target: colTable});
    positionColumns();
  });
  colActionBtn('取消分栏', 'unwrap', () => {
    if (!colTable?.isConnected || !colTable.rows[0]) return;
    const nodes = [];
    for (const td of [...colTable.rows[0].cells]) {
      for (const child of [...td.childNodes]) {
        if (child.nodeType === 1 && /^(P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR)$/.test(child.tagName)) nodes.push(child);
        else if (child.nodeType === 3 && child.data.trim()) { const p = document.createElement('p'); p.textContent = child.data; nodes.push(p); }
      }
    }
    if (!nodes.length) { const p = document.createElement('p'); p.append(document.createElement('br')); nodes.push(p); }
    colTable.replaceWith(...nodes);
    hide(); focus(nodes[0]); changed();
  });

  colDividerAdd.onclick = () => {
    if (!colDividerState?.tbl?.isConnected) return;
    insertColumnInSplit(colDividerState.tbl, colDividerState.index);
    colDivider.hidden = true;
  };
  colDivider.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target === colDividerAdd || !colDividerState?.tbl?.isConnected) return;
    const tr = colDividerState.tbl.rows[0];
    const leftCell = tr?.cells[colDividerState.index - 1];
    const rightCell = tr?.cells[colDividerState.index];
    if (!leftCell || !rightCell) return;
    e.preventDefault();
    const tRect = colDividerState.tbl.getBoundingClientRect();
    const lRect = leftCell.getBoundingClientRect();
    const rRect = rightCell.getBoundingClientRect();
    colSplitResize = {
      tbl: colDividerState.tbl, leftCell, rightCell,
      startX: e.clientX, totalW: tRect.width,
      leftW: lRect.width, rightW: rRect.width
    };
    try { colDivider.setPointerCapture(e.pointerId); } catch {}
  }, {signal});
  colDivider.addEventListener('pointermove', e => {
    if (!colSplitResize) return;
    const dx = e.clientX - colSplitResize.startX;
    const sum = colSplitResize.leftW + colSplitResize.rightW;
    const nextL = Math.max(colSplitResize.totalW * 0.12, Math.min(sum - colSplitResize.totalW * 0.12, colSplitResize.leftW + dx));
    const nextR = sum - nextL;
    colSplitResize.leftCell.style.width = ((nextL / colSplitResize.totalW) * 100).toFixed(2) + '%';
    colSplitResize.rightCell.style.width = ((nextR / colSplitResize.totalW) * 100).toFixed(2) + '%';
    const seamX = colSplitResize.leftCell.getBoundingClientRect().right;
    colDivider.style.left = (seamX - 1) + 'px';
  }, {signal});
  function stopSplitResize(e) {
    if (!colSplitResize) return;
    const t = colSplitResize.tbl;
    colSplitResize = null;
    try { if (e && colDivider.hasPointerCapture(e.pointerId)) colDivider.releasePointerCapture(e.pointerId); } catch {}
    changed({target: t});
  }
  colDivider.addEventListener('pointerup', stopSplitResize, {signal});
  colDivider.addEventListener('pointercancel', stopSplitResize, {signal});

  function track(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    const current = el?.closest('td,th'), grid = current?.closest('table');
    if (!grid || !page.contains(grid) || grid.matches('[data-word-sheet]') || !current.isContentEditable || grid.closest('[data-word-base],[data-word-widget],[data-word-team]')) {
      tools.hidden = true;
      closeMenu();
      hideColumns();
      if (!sel) { cell = null; table = null; }
      return;
    }
    if (grid.matches('[data-word-columns]')) {
      tools.hidden = true; closeMenu(); clearSelection(); hideChrome(); cell = table = null;
      colTable = grid; colCell = current; colTools.hidden = false; positionColumns();
      return;
    }
    hideColumns();
    if (current !== cell) closeMenu();
    cell = current; table = grid; hoveredTable = grid;
    if (!sel) position(); else { positionChrome(); positionSelToolbar(); }
  }

  // ---- Column-width drag-resize & Multi-cell drag selection + Hover Chrome ----
  function cellRightEdge(e) {
    const td = e.target?.closest?.('td,th');
    if (!td || !page.contains(td) || !page.isContentEditable) return null;
    const tbl = td.closest('table');
    if (!isRegularTable(page, tbl)) return null;
    const rect = td.getBoundingClientRect();
    return Math.abs(e.clientX - rect.right) <= 5 ? {td, tbl, rect} : null;
  }

  function updateColDividerHover(e) {
    if (colSplitResize || !page.isContentEditable) return;
    const over = e.target?.closest?.('table[data-word-columns]');
    if (!over || !page.contains(over)) {
      if (!colDivider.contains(e.target)) colDivider.hidden = true;
      return;
    }
    const tr = over.rows[0];
    if (!tr || tr.cells.length < 2) { colDivider.hidden = true; return; }
    const tRect = over.getBoundingClientRect();
    for (let i = 1; i < tr.cells.length; i++) {
      const seamX = tr.cells[i].getBoundingClientRect().left;
      if (Math.abs(e.clientX - seamX) <= 12 && e.clientY >= tRect.top - 14 && e.clientY <= tRect.bottom + 4) {
        colDividerState = {tbl: over, index: i};
        colDivider.hidden = false;
        colDivider.style.left = (seamX - 1) + 'px';
        colDivider.style.top = tRect.top + 'px';
        colDivider.style.height = tRect.height + 'px';
        colDividerAdd.hidden = tr.cells.length >= 5;
        return;
      }
    }
    if (!colDivider.contains(e.target)) colDivider.hidden = true;
  }

  document.addEventListener('pointermove', e => {
    if (colResize) {
      const delta = e.clientX - colResize.startX;
      const nextWidth = Math.max(48, Math.min(720, Math.round(colResize.startWidth + delta)));
      for (const c of colResize.cells) c.style.width = nextWidth + 'px';
      position();
      return;
    }
    if (dragSelect) {
      const td = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('td,th');
      if (td && dragSelect.tbl.contains(td)) {
        const info = tableLayout(dragSelect.tbl);
        const rec = info.byCell.get(td);
        if (rec && (rec.r !== dragSelect.r || rec.col !== dragSelect.col || dragSelect.active)) {
          dragSelect.active = true;
          suppressSelToolbar = false;
          page.dispatchEvent(new Event('word-block-menu-close'));
          try { getSelection()?.removeAllRanges(); } catch {}
          table = dragSelect.tbl;
          hoveredTable = dragSelect.tbl;
          sel = {
            mode: 'range',
            top: Math.min(dragSelect.r, rec.r),
            bottom: Math.max(dragSelect.r, rec.bottom - 1),
            left: Math.min(dragSelect.col, rec.col),
            right: Math.max(dragSelect.col, rec.right - 1),
            anchorR: dragSelect.r,
            anchorC: dragSelect.col
          };
          paintCellSelection();
        }
      }
      return;
    }

    updateColDividerHover(e);

    if (!page.isContentEditable) return;
    const edge = cellRightEdge(e);
    page.classList.toggle('word-table-col-resizing', Boolean(edge));

    const overTable = e.target?.closest?.('table');
    if (isRegularTable(page, overTable)) {
      if (hoveredTable !== overTable) {
        hoveredTable = overTable;
        positionChrome();
      }
      return;
    }
    if (chrome.contains(e.target) || selTools.contains(e.target) || selMenu.contains(e.target) || selSubMenu.contains(e.target) || tools.contains(e.target) || menu.contains(e.target) || e.target?.closest?.('.word-block-handle, .word-block-menu, .word-add-panel, .word-add-sub')) return;
    if (hoveredTable && hoveredTable !== table && !sel) {
      const tr = hoveredTable.getBoundingClientRect();
      if (e.clientX < tr.left - 76 || e.clientX > tr.right + 16 || e.clientY < tr.top - 56 || e.clientY > tr.bottom + 16) {
        hideChrome();
      }
    }
  }, {signal});

  page.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const edge = cellRightEdge(e);
    if (edge) {
      e.preventDefault();
      const info = tableLayout(edge.tbl), rec = info.byCell.get(edge.td);
      if (!rec) return;
      const colCells = info.records.filter(item => item.col === rec.col && (item.cell.colSpan || 1) === 1).map(item => item.cell);
      if (!colCells.length) colCells.push(edge.td);
      colResize = {tbl: edge.tbl, cells: colCells, startX: e.clientX, startWidth: edge.rect.width};
      try { page.setPointerCapture(e.pointerId); } catch {}
      return;
    }
    const td = e.target?.closest?.('td,th');
    const tbl = td?.closest?.('table');
    if (td && isRegularTable(page, tbl) && page.isContentEditable) {
      if (sel) clearSelection();
      const info = tableLayout(tbl), rec = info.byCell.get(td);
      if (rec) dragSelect = {tbl, r: rec.r, col: rec.col, active: false};
    }
  }, {signal});

  function stopPointerOps(e) {
    if (colResize) {
      const tbl = colResize.tbl;
      colResize = null;
      page.classList.remove('word-table-col-resizing');
      try { if (e && page.hasPointerCapture(e.pointerId)) page.releasePointerCapture(e.pointerId); } catch {}
      changed({target: tbl});
      position();
    }
    if (dragSelect) {
      const wasActive = dragSelect.active;
      dragSelect = null;
      if (wasActive) positionSelToolbar();
    }
  }
  document.addEventListener('pointerup', stopPointerOps, {signal});
  document.addEventListener('pointercancel', stopPointerOps, {signal});

  menu.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const previous = opener; closeMenu(); previous?.focus(); return; }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const items = [...menu.querySelectorAll('button:enabled')], index = items.indexOf(e.target);
    if (items.length) items[(index + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
  };

  selMenu.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const previous = selOpener; closeSelMenu(); previous?.focus(); return; }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const items = [...selMenu.querySelectorAll('button:enabled')], index = items.indexOf(e.target);
    if (items.length) items[(index + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
  };

  document.addEventListener('keydown', e => {
    if (!sel || !activeTable()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!selMenu.hidden) { closeSelMenu(); return; }
      clearSelection();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.target.closest('input,textarea,[role="dialog"]')) {
      e.preventDefault();
      const t = activeTable();
      for (const c of getSelectedCells()) c.replaceChildren(document.createElement('br'));
      if (t) changed({target: t});
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (!e.shiftKey && (k === 'b' || k === 'i' || k === 'u')) {
        e.preventDefault();
        const t = activeTable();
        toggleCellInlineFormat(getSelectedCells(), k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline');
        if (t) changed({target: t});
        syncSelToolbar();
      } else if (e.shiftKey && (k === 'x' || k === 'c')) {
        e.preventDefault();
        const t = activeTable();
        toggleCellInlineFormat(getSelectedCells(), k === 'x' ? 'strike' : 'code');
        if (t) changed({target: t});
        syncSelToolbar();
      }
    }
  }, {signal});

  const selectedCell = () => getSelection()?.anchorNode;
  page.addEventListener('click', e => { if (!sel) track(e.target); }, {signal});
  document.addEventListener('selectionchange', () => {
    if (sel) return;
    if (tools.contains(document.activeElement) || menu.contains(document.activeElement) || colTools.contains(document.activeElement) || chrome.contains(document.activeElement) || selTools.contains(document.activeElement) || selMenu.contains(document.activeElement) || selSubMenu.contains(document.activeElement)) return;
    if (document.activeElement === page || page.contains(document.activeElement)) track(selectedCell());
    else { tools.hidden = true; closeMenu(); hideColumns(); }
  }, {signal});

  page.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (sel) clearSelection();
    track(selectedCell());
    if (!cell) return;
    const cells = Array.from(table.rows).flatMap(row => Array.from(row.cells)), index = cells.indexOf(cell);
    const next = cells[index + (e.shiftKey ? -1 : 1)];
    if (!next && e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (next) focus(next); else apply('row-after');
  }, {signal});

  page.addEventListener('word-table-select-all', e => {
    const targetTable = e.detail?.table;
    if (!isRegularTable(page, targetTable) || !page.isContentEditable) return;
    const info = tableLayout(targetTable);
    if (!info.height || !info.width) return;
    selectGridRange(
      targetTable,
      {mode: 'table', top: 0, bottom: info.height - 1, left: 0, right: info.width - 1, anchorR: 0, anchorC: 0},
      {suppressToolbar: Boolean(e.detail?.suppressToolbar)}
    );
  }, {signal});

  page.addEventListener('word-table-clear-selection', e => {
    const targetTable = e.detail?.table;
    if (!targetTable || targetTable === activeTable()) {
      clearSelection();
      if (activeTable()) positionChrome();
    }
  }, {signal});

  page.addEventListener('word-table-refresh-chrome', () => {
    if (activeTable()) {
      positionChrome();
      if (sel && !suppressSelToolbar) {
        syncSelToolbar();
        positionSelToolbar();
      }
    }
  }, {signal});

  document.addEventListener('pointerdown', e => {
    const insideBlockUi = Boolean(e.target?.closest?.('.word-block-handle, .word-block-menu, .word-add-panel, .word-add-sub'));
    const insideTableUi = chrome.contains(e.target) || tools.contains(e.target) || menu.contains(e.target) || selTools.contains(e.target) || selMenu.contains(e.target) || selSubMenu.contains(e.target) || insideBlockUi;
    if (!selMenu.hidden && !selMenu.contains(e.target) && !selSubMenu.contains(e.target) && !selTools.contains(e.target)) closeSelMenu();
    if (sel && !insideTableUi && !(activeTable()?.contains(e.target))) {
      clearSelection();
      hideChrome();
    }
    if ((table && !table.contains(e.target) && !insideTableUi) ||
        (colTable && !colTable.contains(e.target) && !colTools.contains(e.target) && !colDivider.contains(e.target))) {
      hide();
    }
  }, {signal});

  scrollEl.addEventListener('scroll', () => {
    hideTooltip();
    if (activeTable()) {
      positionChrome();
      if (sel) positionSelToolbar();
      else if (table) position();
    }
    if (colTable) positionColumns();
  }, {signal, passive: true});
  window.addEventListener('resize', () => {
    hideTooltip();
    if (activeTable()) {
      positionChrome();
      if (sel) positionSelToolbar();
      else if (table) position();
    }
    if (colTable) positionColumns();
  }, {signal});
  signal.addEventListener('abort', () => {
    clearTimeout(subMenuCloseTimer);
    clearSelection();
    chrome.remove();
    tools.remove();
    menu.remove();
    selTools.remove();
    selMenu.remove();
    selSubMenu.remove();
    selTooltip.remove();
    colTools.remove();
    colDivider.remove();
  }, {once: true});

  return hide;
}
