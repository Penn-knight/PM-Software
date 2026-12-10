import {address,position} from './document-sheet-address.js?v=1';

export function planMerge(sheet,rect,mode){
  const {top,bottom,left,right}=rect;
  const overlaps=new Set((sheet.merges||[]).filter(m=>m.s.r<=bottom&&m.e.r>=top&&m.s.c<=right&&m.e.c>=left));
  const single=top===bottom&&left===right;
  const partial=[...overlaps].some(m=>m.s.r<top||m.e.r>bottom||m.s.c<left||m.e.c>right);
  if(partial && !(single&&mode==='split'))return {error:'选区只覆盖部分合并单元格，请先拆分或扩大选区'};
  if(mode==='split')return overlaps.size?{apply(){sheet.merges=sheet.merges.filter(m=>!overlaps.has(m));}}:{};
  if(mode==='across' && left===right)return {error:'按行合并需要选中至少两列'};
  if(mode==='down' && top===bottom)return {error:'按列合并需要选中至少两行'};
  if(single)return {error:'请选择至少两个相邻单元格'};
  if([...overlaps].some(m=>mode==='across'&&m.s.r!==m.e.r || mode==='down'&&m.s.c!==m.e.c)){
    return {error:'已有合并单元格跨越了新的分组，请先拆分再合并'};
  }
  const groupCount=mode==='across'?bottom-top+1:mode==='down'?right-left+1:1;
  if(groupCount>100000)return {error:'请缩小选区后分批合并'};
  const ranges=[],newMasters=new Set();
  const existing=new Map([...overlaps].map(m=>[address(m.s.r,m.s.c),m]));
  for(let i=0;i<groupCount;i++){
    const s={r:top+(mode==='across'?i:0),c:left+(mode==='down'?i:0)};
    const e={r:mode==='across'?s.r:bottom,c:mode==='down'?s.c:right};
    const master=address(s.r,s.c),old=existing.get(master);
    if(old && old.e.r===e.r && old.e.c===e.c){
      overlaps.delete(old);continue;
    }
    newMasters.add(master);ranges.push({s,e});
  }
  if(!ranges.length)return {};
  const covered=[];
  for(const [key,cell] of Object.entries(sheet.cells)){
    const p=position(key);
    if(!p || p.row<top || p.row>bottom || p.column<left || p.column>right)continue;
    const master=address(mode==='across'?p.row:top,mode==='down'?p.column:left);
    if(key===master || !newMasters.has(master))continue;
    if(cell.v!=null && cell.v!=='' || cell.f || cell.F || cell.c?.length || cell.l || cell.checkbox || cell.picture)covered.push(key);
  }
  return {lost:covered.length,groupCount,apply(){
    for(const key of covered){
      const cell=sheet.cells[key],blank={t:'z'};
      for(const field of ['style','xf','z'])if(cell[field]!==undefined)blank[field]=cell[field];
      if(Object.keys(blank).length===1)delete sheet.cells[key];else sheet.cells[key]=blank;
    }
    sheet.merges=[...(sheet.merges||[]).filter(m=>!overlaps.has(m)),...ranges];
  }};
}
