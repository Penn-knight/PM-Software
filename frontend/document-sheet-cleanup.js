import {openMacConfirm,openMacPrompt} from './mac-dialog.js?v=2';
import {address,position,columnLimit} from './document-sheet-address.js?v=1';
import {selectedAreas} from './document-sheet-data-tools.js?v=3';
import {highlightDuplicates} from './document-sheet-conditions.js?v=3';

function inArea(p,r) {return p.row>=r.top && p.row<=r.bottom && p.column>=r.left && p.column<=r.right;}
function hasData(cell) {return !!(cell && (cell.f || cell.F || cell.v!=null && cell.v!==''));}

export function sheetDataActions({editor,current,selection,change,write,notify}) {
  return async command=>{
    const sheet=current(), {rect,visible}=selection();
    const visibleRows=visible && new Set(visible);
    if(command==='duplicates') {
      const ranges=selectedAreas(rect,visible);
      if(!ranges.length || ranges.length===1 && ranges[0].top===ranges[0].bottom && rect.left===rect.right){notify('请选择至少两个单元格');return;}
      change(()=>highlightDuplicates(sheet,ranges));
      return;
    }
    const selected=Object.entries(sheet.cells).filter(([key])=>{
      const p=position(key);return p && inArea(p,rect) && (!visibleRows || visibleRows.has(p.row)) &&
        !sheet.rows?.[p.row]?.hidden && !sheet.columns?.[p.column]?.hidden;
    });
    if(command==='trim'){
      const edits=selected.filter(([,cell])=>!cell.f && !cell.F && cell.t==='s' && typeof cell.v==='string' && cell.v!==cell.v.trim());
      if(!edits.length){notify('选区内没有需要清理的文本');return;}
      if(!change(()=>{for(const [key,cell] of edits){const text=cell.v.trim();write(key,text?"'"+text:'');}}))return;
      notify('已清理 '+edits.length+' 个单元格');
      return;
    }
    if(command!=='split')return;
    if(rect.left!==rect.right){notify('请选择同一列中的文本后分列');return;}
    if(selected.some(([,cell])=>cell.f || cell.F)){notify('选区包含公式，请只选择文本进行分列');return;}
    const sources=selected.filter(([,cell])=>cell.t==='s' && typeof cell.v==='string')
      .map(([key,cell])=>({key,text:cell.v,before:JSON.stringify(cell)}));
    if(!sources.length){notify('选区内没有可分列的文本');return;}
    const delimiter=await openMacPrompt({title:'分列',label:'分隔符',defaultValue:',',message:'按分隔符向右拆分文本。制表符可输入 \\t。',confirmText:'分列',
      validate:text=>text.length>0 && text.length<=32?'':'请输入 1 至 32 个字符的分隔符'});
    if(delimiter==null || !editor.isConnected || current()!==sheet)return;
    if(sources.some(({key,before})=>JSON.stringify(sheet.cells[key])!==before)){notify('分列区域已有修改，请重新选择');return;}
    const separator=delimiter==='\\t'?'\t':delimiter;
    const edits=[],occupied=[];
    for(const {key:source,text} of sources){
      if(!text.includes(separator))continue;
      const {row,column}=position(source);
      const parts=text.split(separator,columnLimit-column+1),last=column+parts.length-1;
      if(last>=columnLimit){notify('分列结果超出工作表列数上限');return;}
      if(edits.length+parts.length>100000){notify('单次最多拆分到 100000 个单元格，请缩小选区');return;}
      if(sheet.merges?.some(m=>m.s.r<=row && row<=m.e.r && m.s.c<=last && m.e.c>=column)){
        notify('分列区域包含合并单元格，请先拆分单元格');return;
      }
      for(let i=0;i<parts.length;i++){
        const key=address(row,column+i),target=sheet.cells[key];
        if(target?.f || target?.F){notify('分列结果会覆盖 '+key+' 的公式，请先移开公式');return;}
        if(i && hasData(target))occupied.push(key);
        edits.push({key,text:parts[i],before:JSON.stringify(target)});
      }
    }
    if(!edits.length){notify('选中的文本中没有这个分隔符');return;}
    if(occupied.length && !await openMacConfirm({title:'覆盖已有内容？',message:'分列会覆盖 '+occupied.length+' 个已有内容的单元格（'+occupied.slice(0,3).join('、')+'）。',confirmText:'覆盖并分列'}))return;
    if(!editor.isConnected || current()!==sheet || edits.some(({key,before})=>JSON.stringify(sheet.cells[key])!==before)){
      notify('分列区域已有修改，请重新选择');return;
    }
    if(!change(()=>{for(const {key,text} of edits)write(key,text?"'"+text:'');}))return;
    notify('已完成分列');
  };
}
