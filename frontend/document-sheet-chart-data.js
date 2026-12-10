import {address,position} from './document-sheet-address.js?v=1';

export function chartRange(value) {
  const parts=String(value||'').trim().toUpperCase().replaceAll('$','').split(':');
  const first=position(parts[0]),last=position(parts[1]||'');
  if(parts.length!==2||!first||!last||last.row<=first.row||last.column<=first.column)return null;
  if(last.row-first.row>1000||last.column-first.column>12)return null;
  return {top:first.row,left:first.column,bottom:last.row,right:last.column};
}
export function rangeText(rect){return address(rect.top,rect.left)+':'+address(rect.bottom,rect.right);}

export function defaultChartAnchor(range,index){
  return {column:Math.min(16383,range.right+2),row:Math.min(1048575,range.top+index*16),width:560,height:320};
}

// XLSX stores object geometry in English Metric Units (9,525 per CSS pixel).
export function chartAnchor(chart,range,index){
  const saved=chart.anchor;
  const fallback=saved&&Number.isInteger(saved.row)&&saved.row>=0&&saved.row<1048576
    &&Number.isInteger(saved.column)&&saved.column>=0&&saved.column<16384
    &&Number.isFinite(saved.width)&&saved.width>0&&Number.isFinite(saved.height)&&saved.height>0?saved:defaultChartAnchor(range,index);
  if(!chart.source?.anchor)return fallback;
  const anchor=new DOMParser().parseFromString(chart.source.anchor,'application/xml').documentElement;
  const child=(parent,name)=>Array.from(parent?.children||[]).find(n=>n.localName===name);
  const coord=(parent,name)=>Number(child(parent,name)?.textContent)||0;
  const px=(node,attr)=>Number(node?.getAttribute(attr))/9525;
  function marker(node){
    return {row:Math.min(1048575,Math.max(0,coord(node,'row'))),column:Math.min(16383,Math.max(0,coord(node,'col'))),
      x:coord(node,'colOff')/9525,y:coord(node,'rowOff')/9525};
  }
  const from=child(anchor,'from'),to=child(anchor,'to'),size=child(anchor,'ext'),pos=child(anchor,'pos');
  if(!from&&!pos)return fallback;
  const placement=from?marker(from):{column:0,row:0,x:px(pos,'x'),y:px(pos,'y')};
  return {...placement,to:to?marker(to):null,width:px(size,'cx')||fallback.width,height:px(size,'cy')||fallback.height};
}
export function chartData(range,cellAt,textAt){
  const labels=[],series=[];
  for(let r=range.top+1;r<=range.bottom;r++)labels.push(textAt(address(r,range.left)));
  for(let c=range.left+1;c<=range.right;c++){
    const key=address(range.top,c),name=textAt(key)||key.slice(0,-String(range.top+1).length);
    const points=[];
    for(let r=range.top+1;r<=range.bottom;r++){
      const cell=cellAt(address(r,c));
      points.push(cell?.t==='n'&&Number.isFinite(cell.v)?cell.v:null);
    }
    series.push({name,points});
  }
  return {labels,series};
}

export function shiftCharts(sheet,axis,index,delta) {
  if(!sheet.charts?.length)return;
  const start=axis==='row'?'top':'left',end=axis==='row'?'bottom':'right';
  for(const chart of sheet.charts){
    const range=chartRange(chart.range);
    if(!range)continue;
    if(index<range[start] || delta>0&&index===range[start])range[start]+=delta;
    if(index<=range[end])range[end]+=delta;
    chart.range=rangeText(range);
  }
}
