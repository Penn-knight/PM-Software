import {position} from './document-sheet-address.js?v=1';

const ns='urn:pm-software:spreadsheet:comment-threads:1';

// Excel displays one classic note per cell. Store a readable transcript there and
// retain thread boundaries in a worksheet extension for the online editor.
export function excelThread(notes) {
  if(!notes?.some(note=>note.id || note.resolvedAt || note.replies?.length))return;
  const text=notes.map((note,i)=>{
    let value=i?note.a+'：'+note.t:note.t;
    for(const reply of note.replies || [])value+='\n'+reply.a+'：'+reply.t;
    return value;
  }).join('\n\n');
  return [{a:notes[0].a || '项目成员',t:text}];
}

export function writeThreads(sheet,xml){
  const group=xml.createElementNS(ns,'pm:threads');
  for(const [key,cell] of Object.entries(sheet.cells)){
    if(!excelThread(cell.c))continue;
    const record=xml.createElementNS(ns,'pm:cell');record.setAttribute('ref',key);
    record.textContent=JSON.stringify(cell.c.map(({a,t,id,createdAt,resolvedAt,replies})=>({a,t,id,createdAt,resolvedAt,replies})));
    group.append(record);
  }
  if(!group.children.length)return;
  const root=xml.documentElement;
  const list=[...root.children].find(el=>el.localName==='extLst') || xml.createElementNS(root.namespaceURI,'extLst');
  if(!list.parentNode)root.append(list);
  const entry=xml.createElementNS(root.namespaceURI,'ext');entry.setAttribute('uri','{D4640B02-BC0C-44C5-B362-B5265B10E3D6}');
  entry.append(group);list.append(entry);
}

function validEntry(value){
  return value && typeof value==='object' && typeof value.t==='string' && typeof value.a==='string';
}
export function readThreads(sheet,xml) {
  for(const record of xml.getElementsByTagNameNS(ns,'cell')){
    const key=record.getAttribute('ref');
    if(!position(key) || !sheet.cells[key]?.c?.length)continue;
    let notes;
    try{notes=JSON.parse(record.textContent);}catch{continue;}
    if(!Array.isArray(notes) || !notes.every(n=>validEntry(n) &&
        (!n.replies || Array.isArray(n.replies) && n.replies.every(validEntry))))continue;
    const flat=excelThread(notes);
    // A user might have edited the classic note in Excel since the export.
    if(flat?.[0].t===sheet.cells[key].c[0].t)sheet.cells[key].c=notes;
  }
}
