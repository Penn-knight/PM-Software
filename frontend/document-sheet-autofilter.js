import {address,position,rowLimit,columnLimit} from './document-sheet-address.js?v=1';
import {rectangle,refFor} from './document-sheet-dropdowns.js?v=4';

const children=(el,name)=>[...(el?.children||[])].filter(child=>child.localName===name);
const filterMeta='urn:pm-software:spreadsheet:filter-visibility:1';
const revisionNS='http://schemas.microsoft.com/office/spreadsheetml/2014/revision';
const hasOnly=(el,names)=>[...el.attributes].every(a=>a.namespaceURI==='http://www.w3.org/2000/xmlns/' || names.includes(a.name));
const escapeWildcard=value=>value.replace(/[~?*]/g,c=>'~'+c);
const inData=(row,area)=>area && row>area.top && row<=area.bottom;
// Excel represents each hidden row separately. Avoid materializing a full column of empty row elements.
const blankRowLimit=100000;
function tooManyEmptyRows(sheet,area){
  if(area.bottom-area.top<=blankRowLimit)return false;
  const rows=new Set();
  for(const key of Object.keys(sheet.cells)){const p=position(key);if(p && inData(p.row,area))rows.add(p.row);}
  return area.bottom-area.top-rows.size>blankRowLimit;
}

export function matchesFilter(rule,text,raw){
  if(rule.mode==='values')return rule.values.has(text);
  if(rule.mode==='blank')return text==='';
  if(rule.mode==='filled')return text!=='';
  if(rule.mode==='greater'||rule.mode==='less')return typeof raw==='number' &&
    (rule.mode==='greater'?raw>Number(rule.value):raw<Number(rule.value));
  const actual=text.toLocaleLowerCase(),target=rule.value.toLocaleLowerCase();
  return rule.mode==='equals'?actual===target:actual.includes(target);
}
export function savedRules(saved){
  return new Map((saved?.criteria||[]).map(({column,mode,values,value})=>
    [column,mode==='values'?{mode,values:new Set(values)}:{mode,value:value||''}]));
}
export function snapshotFilter(sheet,rules){
  let bottom=0,right=0;
  for(const key of Object.keys(sheet.cells)){const p=position(key);if(p){bottom=Math.max(bottom,p.row);right=Math.max(right,p.column);}}
  const ref=sheet.autoFilter?.ref || 'A1:'+address(bottom,right),area=rectangle(ref);
  if(!area || area.top===area.bottom)return {error:'请先在表头下方填写要筛选的数据'};
  if(tooManyEmptyRows(sheet,area))return {error:'筛选范围内空行超过 100000 行，请缩小数据范围后保存'};
  if([...rules.keys()].some(index=>index<area.left || index>area.right))return {error:'筛选列超出工作表筛选范围 '+ref};
  const criteria=Array.from(rules,([column,rule])=>rule.mode==='values'?{column,mode:rule.mode,values:[...rule.values]}:{column,...rule});
  const uid=sheet.autoFilter?.uid;
  return {ref,criteria,...(uid?{uid}:{})};
}

function decodeColumn(node){
  const spec=node.firstElementChild;
  if(!spec || node.children.length!==1 || !hasOnly(node,['colId']))return null;
  if(spec.localName==='filters' && hasOnly(spec,['blank']) && [...spec.children].every(n=>n.localName==='filter' && hasOnly(n,['val']) && n.hasAttribute('val'))){
    const values=[...spec.children].map(n=>n.getAttribute('val'));
    if(['1','true'].includes(spec.getAttribute('blank')))values.push('');
    if(values.length===1 && values[0]==='')return {mode:'blank'};
    return values.length?{mode:'values',values}:null;
  }
  if(spec.localName!=='customFilters' || !hasOnly(spec,['and']) || spec.children.length!==1)return null;
  const item=spec.firstElementChild,op=item.getAttribute('operator')||'equal',raw=item.getAttribute('val');
  if(item.localName!=='customFilter' || !hasOnly(item,['operator','val']) || raw===null)return null;
  if(op==='notEqual' && raw==='')return {mode:'filled'};
  if(['greaterThan','lessThan'].includes(op) && raw.trim() && Number.isFinite(Number(raw)))return {mode:op==='greaterThan'?'greater':'less',value:raw};
  if(op!=='equal')return null;
  if(!raw)return {mode:'blank'};
  // Recognize exact text or *contains*; preserve all other Excel wildcard expressions unchanged.
  const m=/^\*((?:~[~?*]|[^~*?])+)\*$/.exec(raw),text=m?m[1]:raw;
  if(!/^(?:~[~?*]|[^~*?])+$/.test(text))return null;
  return {mode:m?'contains':'equals',value:text.replace(/~([~*?])/g,'$1')};
}
function rowMatches(sheet,row,rules,textOf){
  for(const [column,rule] of rules){const cell=sheet[address(row,column)];if(!matchesFilter(rule,textOf(cell),cell?.v))return false;}
  return true;
}
export function readAutoFilter(sheet,xml,source,textOf){
  const node=children(xml.documentElement,'autoFilter')[0];
  if(!node)return;
  const ref=node.getAttribute('ref')||'',area=rectangle(ref),criteria=[],seen=new Set();
  const uid=node.getAttributeNS(revisionNS,'uid');
  let unsupported=!area || [...node.attributes].some(a=>a.name!=='ref' && a.namespaceURI!=='http://www.w3.org/2000/xmlns/' &&
    !(a.namespaceURI===revisionNS && a.localName==='uid')) || tooManyEmptyRows(sheet,area);
  for(const el of node.children){
    const offset=Number(el.getAttribute('colId')),column=area?.left+offset;
    const rule=el.localName==='filterColumn' && decodeColumn(el);
    if(!area || !rule || !el.hasAttribute('colId') || !Number.isInteger(offset) || offset<0 || column>area.right || seen.has(column)){unsupported=true;break;}
    seen.add(column);criteria.push({column,...rule});
  }
  if(unsupported){
    const filterMode=children(xml.documentElement,'sheetPr')[0]?.getAttribute('filterMode');
    sheet.autoFilter={ref,originalXML:new XMLSerializer().serializeToString(node),...(filterMode?{filterMode}:{})};return;
  }
  sheet.autoFilter={ref,criteria,...(uid?{uid}:{})};
  if(!criteria.length)return;
  const marker=xml.getElementsByTagNameNS(filterMeta,'filteredRows')[0];
  const active=['1','true'].includes(children(xml.documentElement,'sheetPr')[0]?.getAttribute('filterMode'));
  if(!marker && !active)return;
  const owned=marker && (marker.getAttribute('rows')||'').split(' ').filter(Boolean).map(a=>a.split('-').map(Number));
  const rules=savedRules(sheet.autoFilter);
  let i=0;
  for(const [key,spec] of Object.entries(sheet.rows||[])){
    const row=Number(key);
    if(!spec?.hidden || !owned && spec.level || !inData(row,area))continue;
    if(owned){while(i<owned.length && (owned[i][1]||owned[i][0])<row+1)i++;
      if(i===owned.length || row+1<owned[i][0])continue;}
    if(!rowMatches(source,row,rules,textOf)){
      delete spec.hidden;
      if(!Object.keys(spec).length)delete sheet.rows[key];
    }
  }
}

function writeColumn(xml,root,rule,offset){
  const el=(name,parent)=>{const n=xml.createElementNS(root.namespaceURI,name);parent.append(n);return n;};
  const col=el('filterColumn',root);col.setAttribute('colId',offset);
  if(rule.mode==='values' || rule.mode==='blank'){
    const filters=el('filters',col);
    for(const value of rule.mode==='blank'?['']:rule.values){
      if(value==='')filters.setAttribute('blank','1');else el('filter',filters).setAttribute('val',value);
    }
  }else{
    const custom=el('customFilter',el('customFilters',col));
    const ops={greater:'greaterThan',less:'lessThan',filled:'notEqual',equals:'equal',contains:'equal'};
    custom.setAttribute('operator',ops[rule.mode]);
    const text=rule.value||'';
    custom.setAttribute('val',rule.mode==='contains'?'*'+escapeWildcard(text)+'*':rule.mode==='equals'?escapeWildcard(text):text);
  }
}
export function writeAutoFilter(sheet,xml,source,textOf){
  const saved=sheet.autoFilter;
  if(!saved?.ref)return;
  const root=xml.documentElement,existing=children(root,'autoFilter')[0];
  if(!existing)return;
  function setMode(value){
    const props=children(root,'sheetPr')[0]||xml.createElementNS(root.namespaceURI,'sheetPr');
    if(!props.parentNode)root.prepend(props);props.setAttribute('filterMode',value);
  }
  if(saved.originalXML){
    const original=new DOMParser().parseFromString(saved.originalXML,'application/xml').documentElement;
    if(original.localName==='autoFilter')existing.replaceWith(xml.importNode(original,true));
    if(saved.filterMode)setMode(saved.filterMode);
    return;
  }
  const area=rectangle(saved.ref);
  if(!area)return;
  existing.setAttribute('ref',saved.ref);existing.replaceChildren();
  if(saved.uid)existing.setAttributeNS(revisionNS,'xr:uid',saved.uid);
  for(const item of saved.criteria||[])writeColumn(xml,existing,item,item.column-area.left);
  if(!saved.criteria?.length)return;
  const rules=savedRules(saved),hidden=[];
  function hide(node,row){
    node.setAttribute('hidden','1');
    if(hidden.at(-1)?.[1]===row)hidden.at(-1)[1]=row+1;else hidden.push([row+1,row+1]);
  }
  const data=children(root,'sheetData')[0],rejectBlank=[...rules.values()].some(rule=>!matchesFilter(rule,'',undefined)) && !tooManyEmptyRows(sheet,area);
  let cursor=area.top+1;
  function fillGap(end,before){
    if(!rejectBlank || end<=cursor)return;
    const fragment=xml.createDocumentFragment();
    for(;cursor<end;cursor++){
      const row=xml.createElementNS(root.namespaceURI,'row');row.setAttribute('r',cursor+1);hide(row,cursor);fragment.append(row);
    }
    data.insertBefore(fragment,before);
  }
  for(const rowNode of children(data,'row')){
    const row=Number(rowNode.getAttribute('r'))-1;
    fillGap(Math.min(row,area.bottom+1),rowNode);
    cursor=Math.max(cursor,row+1);
    if(inData(row,area) && !sheet.rows?.[row]?.hidden && !rowMatches(source,row,rules,textOf))hide(rowNode,row);
  }
  fillGap(area.bottom+1,null);setMode('1');
  const list=children(root,'extLst')[0]||xml.createElementNS(root.namespaceURI,'extLst');
  if(!list.parentNode)root.append(list);
  const ext=xml.createElementNS(root.namespaceURI,'ext');ext.setAttribute('uri','{D8730130-7306-4027-BF7B-B4E9543A8441}');
  const marker=xml.createElementNS(filterMeta,'pm:filteredRows');
  marker.setAttribute('rows',hidden.map(([start,end])=>start===end?String(start):start+'-'+end).join(' '));
  ext.append(marker);list.append(ext);
}
export function protectedFilterAt(sheet,axis,index){
  if(!sheet.autoFilter?.originalXML)return false;
  const area=rectangle(sheet.autoFilter.ref);
  return !area || index<=area[axis==='row'?'bottom':'right'];
}

export function shiftAutoFilter(sheet,axis,index,delta){
  const saved=sheet.autoFilter,area=saved?.ref&&rectangle(saved.ref);
  if(!area || saved.originalXML)return;
  const low=axis==='row'?'top':'left',high=axis==='row'?'bottom':'right';
  if(index>area[high])return;
  if(delta<0 && area[low]===area[high] && index===area[low]){delete sheet.autoFilter;return;}
  if(index<area[low] || delta>0 && index===area[low])area[low]+=delta;
  area[high]=Math.min(area[high]+delta,(axis==='row'?rowLimit:columnLimit)-1);
  if(area[low]>area[high]){delete sheet.autoFilter;return;}
  const criteria=(saved.criteria||[]).filter(rule=>axis!=='column' || delta>0 || rule.column!==index).map(rule=>
    axis==='column' && rule.column>=index?{...rule,column:rule.column+delta}:rule);
  sheet.autoFilter={...saved,ref:refFor(area),criteria:criteria.filter(rule=>rule.column<=area.right)};
}
