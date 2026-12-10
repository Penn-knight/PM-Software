import {position} from './document-sheet-address.js?v=1';

// Standard boolean cells remain readable in Excel. An optional sheet extension
// remembers which of those booleans the in-app editor should show as controls.
const namespace='urn:pm-software:spreadsheet:checkboxes:1';
export function readSheetCheckboxes(sheet,xml) {
  const group=xml.getElementsByTagNameNS(namespace,'checkboxes')[0];
  for(const key of (group?.getAttribute('refs')||'').split(/\s+/)){
    if(position(key) && sheet.cells[key]?.t==='b')sheet.cells[key].checkbox=true;
  }
}
export function writeSheetCheckboxes(sheet,xml) {
  const refs=Object.keys(sheet.cells).filter(k=>sheet.cells[k].t==='b' && sheet.cells[k].checkbox);
  if(!refs.length)return;
  const root=xml.documentElement, ns=root.namespaceURI;
  const list=[...root.children].find(el=>el.localName==='extLst') || xml.createElementNS(ns,'extLst');
  if(!list.parentNode)root.append(list);
  const entry=xml.createElementNS(ns,'ext');entry.setAttribute('uri','{A7C95BA0-5F3A-42FA-B8CE-3586DD19E21A}');
  const group=xml.createElementNS(namespace,'pm:checkboxes');group.setAttribute('refs',refs.join(' '));
  entry.append(group);list.append(entry);
}

export function renderSheetCheckbox(cell,source,readOnly,toggle) {
  const box=document.createElement('input');box.type='checkbox';box.checked=!!source.v;
  box.className='sheet-value-checkbox';box.tabIndex=-1;box.disabled=readOnly;
  box.setAttribute('aria-label',cell.dataset.address+' 复选框');
  box.onpointerdown=box.ondblclick=e=>e.stopPropagation();
  box.onchange=()=>toggle(box.checked);
  cell.replaceChildren(box);
}
