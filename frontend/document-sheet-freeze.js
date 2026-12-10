import {address, columnLimit, rowLimit} from './document-sheet-address.js?v=1';

function count(value, limit) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < limit ? n : 0;
}

export function readFreeze(sheet, xml) {
  const pane = xml.querySelector('sheetViews > sheetView > pane');
  if (!pane || !['frozen','frozenSplit'].includes(pane.getAttribute('state'))) return;
  const rows = count(pane.getAttribute('ySplit'), rowLimit);
  const columns = count(pane.getAttribute('xSplit'), columnLimit);
  if (rows || columns) sheet.freeze = {rows, columns};
}

export function writeFreeze(sheet, xml) {
  const rows = count(sheet.freeze?.rows, rowLimit);
  const columns = count(sheet.freeze?.columns, columnLimit);
  if (!rows && !columns) return;
  const root = xml.documentElement;
  const create = name => xml.createElementNS(root.namespaceURI, name);
  let views = root.querySelector('sheetViews');
  if (!views) {
    views = create('sheetViews');
    const afterViews = [...root.children].find(el => !['sheetPr','dimension'].includes(el.localName));
    root.insertBefore(views,afterViews || null);
  }
  let view = views.querySelector('sheetView');
  if (!view) { view = create('sheetView'); view.setAttribute('workbookViewId','0'); views.append(view); }
  const pane = create('pane');
  const active = rows && columns ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight';
  const topLeft = address(rows,columns);
  pane.setAttribute('state','frozen');
  pane.setAttribute('activePane',active);
  pane.setAttribute('topLeftCell',topLeft);
  if (rows) pane.setAttribute('ySplit',String(rows));
  if (columns) pane.setAttribute('xSplit',String(columns));
  view.querySelector('pane')?.remove();
  view.prepend(pane);
  let selection = view.querySelector('selection');
  if (!selection) { selection = create('selection'); pane.after(selection); }
  selection.setAttribute('pane',active);
  selection.setAttribute('activeCell',topLeft);
  selection.setAttribute('sqref',topLeft);
}

export function freezeControl(select, current, change, readOnly, getActive) {
  const modes = {row:[1,0], column:[0,1], both:[1,1], none:[0,0]};
  for (const [value,label] of [
    ['','冻结窗格'],
    ['row','冻结首行'],
    ['column','冻结首列'],
    ['selection-row','冻结至当前行'],
    ['selection-col','冻结至当前列'],
    ['selection','冻结至当前行列'],
    ['both','冻结首行和首列'],
    ['none','取消冻结']
  ]) {
    const option = new Option(label,value);
    option.disabled = !value;
    select.add(option);
  }
  select.disabled = readOnly;
  select.onchange = () => {
    const point=getActive();
    const size = select.value==='selection'
      ? [Math.min(point.row+1,rowLimit-1),Math.min(point.column+1,columnLimit-1)]
      : select.value==='selection-row'
        ? [Math.min(point.row+1,rowLimit-1),0]
        : select.value==='selection-col'
          ? [0,Math.min(point.column+1,columnLimit-1)]
          : modes[select.value];
    if(readOnly || !size)return;
    const [rows,columns]=size;
    if((current().freeze?.rows||0)===rows && (current().freeze?.columns||0)===columns){sync();return;}
    change(() => {
      if (rows || columns) current().freeze = {rows,columns};
      else delete current().freeze;
    });
  };
  function sync(){
    const point=getActive();
    const col=address(point.row,point.column).replace(/\d+$/,'');
    select.querySelector('[value=selection-row]').textContent='冻结至当前行（1-'+(point.row+1)+' 行）';
    select.querySelector('[value=selection-col]').textContent='冻结至当前列（A-'+col+' 列）';
    select.querySelector('[value=selection]').textContent='冻结至当前行列（第 '+(point.row+1)+' 行、'+col+' 列）';
    const {rows = 0, columns = 0} = current().freeze || {};
    const mode = Object.keys(modes).find(key => modes[key][0] === rows && modes[key][1] === columns);
    let custom = select.querySelector('[value=custom]');
    if (!mode && !custom) { custom = new Option('自定义冻结','custom'); custom.disabled = true; select.add(custom); }
    if (custom) custom.hidden = !!mode;
    select.value = mode === 'none' ? '' : mode || 'custom';
  }
  return sync;
}

// Keep an area for scrolling even when an imported pane is larger than the viewport.
export function freezeAxis(axis, count, requested, offset, viewport) {
  const frozen = Math.min(requested || 0, count, axis.at(Math.max(0,viewport-28)));
  const split = axis.start(frozen);
  const first = Math.max(frozen, axis.at(offset + split));
  const end = Math.min(count, axis.at(offset + viewport) + 2);
  const visible = [];
  function include(start, stop) {
    for (let i = start; i < stop; i++) {
      if (axis.size(i)) visible.push(i);
      else i = Math.max(i,axis.at(axis.start(i))-1);
    }
  }
  include(0,frozen);
  include(first,end);
  return {
    visible, frozen, split,
    start(index) { return axis.start(index) + (index < frozen ? offset : 0); },
    size(from, to) {
      const full = axis.start(to+1) - axis.start(from);
      if (from < frozen && to >= frozen) return Math.max(split-axis.start(from),full-offset);
      return full;
    }
  };
}
