import {address,position,columnLimit,rowLimit,mapReferences} from './document-spreadsheet-model.js?v=9';

export function shiftGridCells({model,sheet,rect,direction,change,notify}){
  const horizontal=direction==='left'||direction==='right';
  const insert=direction==='right'||direction==='down',axis=horizontal?'column':'row';
  const start=horizontal?rect.left:rect.top,end=horizontal?rect.right:rect.bottom;
  const step=(end-start+1)*(insert?1:-1);
  function move(p){
    const inBand=horizontal?p.row>=rect.top&&p.row<=rect.bottom:p.column>=rect.left&&p.column<=rect.right;
    if(!inBand||p[axis]<start)return undefined;
    if(!insert && p[axis]<=end)return null;
    return {...p,[axis]:p[axis]+step};
  }
  const touches=r=>horizontal?r.top<=rect.bottom&&r.bottom>=rect.top&&r.right>=start:
    r.left<=rect.right&&r.right>=rect.left&&r.bottom>=start;
  if(sheet.merges?.some(m=>touches({top:m.s.r,left:m.s.c,bottom:m.e.r,right:m.e.c})) ||
    [...(sheet.validations||[]),...(sheet.conditions||[])].some(rule=>rule.ranges?.some(touches)) ||
    sheet.autoFilter || sheet.charts?.length || Object.values(sheet.cells).some(c=>c.F)){
    notify('移动区域涉及合并、规则、图表或数组公式，请先移开这些区域');return;
  }
  const cells={};
  for(const [key,cell] of Object.entries(sheet.cells)){
    const p=move(position(key));
    if(p && (p.row>=rowLimit || p.column>=columnLimit)){notify('移动后将超出工作表边界');return;}
    if(p!==null)cells[p?address(p.row,p.column):key]=cell;
  }
  change(()=>{
    sheet.cells=cells;
    for(const owner of Object.values(model.sheets))for(const cell of Object.values(owner.cells)){
      if(cell.f)cell.f=mapReferences(cell.f,(point,qualifier)=>
        (qualifier||owner.name).toLowerCase()===sheet.name.toLowerCase()?move(point):undefined);
    }
  });
}
