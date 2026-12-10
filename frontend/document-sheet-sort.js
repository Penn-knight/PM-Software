import {address,position} from './document-sheet-address.js?v=1';
import {translateFormula,usedRange} from './document-spreadsheet-model.js?v=9';
import {sheetColumns,openSheetTool} from './document-sheet-filter.js?v=5';
import {rectangle} from './document-sheet-dropdowns.js?v=4';

function unsafeReason(sheet,start,end) {
  if(sheet.merges?.some(m=>m.s.r<=end&&m.e.r>=start))return '排序区间含合并单元格，请先拆分';
  if(sheet.rows?.slice(start,end+1).some(r=>r?.hidden||r?.level||r?.collapsed))return '排序区间含隐藏行或行分组，请先展开';
  const partial=rule=>rule.ranges.some(r=>r.top<=end&&r.bottom>=start&&!(r.top<=start&&r.bottom>=end));
  if(sheet.conditionExtensions?.length || sheet.conditions?.some(partial) || sheet.validations?.some(partial))
    return '选区中有仅作用于部分行的条件格式或数据验证，无法安全排序';
  if(Object.entries(sheet.cells).some(([key,cell])=>{
    if(!cell.F)return false;
    const range=rectangle(cell.F);
    return range ? range.top<=end&&range.bottom>=start : position(key).row>=start&&position(key).row<=end;
  }))
    return '排序区间含数组公式，无法安全移动其中一部分';
  return '';
}

export function mountSheetSort({editor,select,sheet,active,selection,filtered,rawAt,textAt,readOnly,change,notify,focusGrid}) {
  const host=document.createElement('label');host.dataset.sheetSortTool='';host.className='sheet-sort-tool';
  host.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3v13m-3-3 3 3 3-3M14 17V4m-3 3 3-3 3 3"/></svg><span aria-hidden="true">排序</span>';
  select.before(host);host.append(select);host.hidden=readOnly;
  select.add(new Option('自定义排序…','custom'));select.title='按列排序，整行内容一同移动';
  const panel=document.createElement('form');panel.className='sheet-data-panel';panel.popover='auto';
  panel.setAttribute('role','dialog');panel.setAttribute('aria-label','自定义排序');
  panel.innerHTML='<header><strong>自定义排序</strong></header><p data-scope></p><label>主要列<select aria-label="主要排序列"></select></label><label>顺序<select aria-label="主要排序顺序"><option value="asc">升序</option><option value="desc">降序</option></select></label><label>次要列<select aria-label="次要排序列"></select></label><label>顺序<select aria-label="次要排序顺序"><option value="asc">升序</option><option value="desc">降序</option></select></label><footer><button type="button">取消</button><button type="submit">排序</button></footer>';
  editor.append(panel);
  const [first,order,second,tieOrder]=panel.querySelectorAll('select');
  const collator=new Intl.Collator('zh-CN',{numeric:true});
  function range(){
    const rect=selection(), header=Math.max(1,sheet().freeze?.rows||0);
    return rect.top===rect.bottom?[header,usedRange(sheet()).lastRow]:[Math.max(rect.top,header),rect.bottom];
  }
  function compare(a,b,direction){
    const emptyA=a==null||a==='',emptyB=b==null||b==='';
    if(emptyA||emptyB)return Number(emptyA)-Number(emptyB);
    const order=typeof a==='number'&&typeof b==='number'?a-b:collator.compare(String(a),String(b));
    return direction==='desc'?-order:order;
  }
  function apply(keys){
    if(readOnly)return;
    if(filtered()){notify('请先清除筛选，再对完整行排序');return;}
    const [start,end]=range(), current=sheet();
    if(end<=start){notify('请选择至少两行数据进行排序');return;}
    if(end-start>100000){notify('请缩小要排序的行范围');return;}
    const reason=unsafeReason(current,start,end);
    if(reason){notify(reason);return;}
    const order=Array.from({length:end-start+1},(_,i)=>i+start);
    order.sort((a,b)=>{
      for(const {column,direction} of keys){
        const diff=compare(rawAt(address(a,column)),rawAt(address(b,column)),direction);
        if(diff)return diff;
      }
      return a-b;
    });
    if(order.every((row,index)=>row===index+start))return;
    const targetRows=new Map(order.map((row,i)=>[row,start+i]));
    const formulas=new Map();
    for(const [key,cell] of Object.entries(current.cells)){
      if(!cell.f)continue;
      const row=position(key).row, next=targetRows.get(row);
      if(next===undefined||next===row)continue;
      const translated=translateFormula(cell.f,next-row,0);
      if(!cell.f.includes('#REF!') && translated.includes('#REF!')){
        notify('排序会使 '+key+' 的公式引用超出工作表范围');return;
      }
      formulas.set(key,translated);
    }
    change(()=>{
      const cells={};
      for(const [key,cell] of Object.entries(current.cells)){
        const point=position(key),row=targetRows.get(point.row);
        if(row===undefined || row===point.row){cells[key]=cell;continue;}
        cells[address(row,point.column)]=formulas.has(key)?{...cell,f:formulas.get(key)}:cell;
      }
      current.cells=cells;
      if(current.rows){
        const sizes=current.rows.slice();
        for(const [from,to] of targetRows) {
          if(current.rows[from])sizes[to]=current.rows[from];else delete sizes[to];
        }
        current.rows=sizes;
      }
    });
    focusGrid();
  }
  function syncKeys(){tieOrder.disabled=second.value==='';}
  first.onchange=()=>{
    for(const option of second.options)option.disabled=option.value===first.value;
    if(second.selectedOptions[0]?.disabled)second.value='';
    syncKeys();
  };
  second.onchange=syncKeys;
  select.onchange=()=>{
    const value=select.value;select.value='';
    if(readOnly || !value)return;
    if(value!=='custom'){apply([{column:active(),direction:value}]);return;}
    if(filtered()){notify('请先清除筛选，再对完整行排序');return;}
    const columns=sheetColumns(sheet(),active(),textAt);
    const items=()=>columns.map(([index,label])=>new Option(label,String(index)));
    first.replaceChildren(...items());second.replaceChildren(new Option('无',''),...items());
    first.value=String(active());order.value=tieOrder.value='asc';first.onchange();
    const [from,to]=range();
    panel.querySelector('[data-scope]').textContent=to>=from?'第 '+(from+1)+' 至 '+(to+1)+' 行，整行移动':'当前没有可排序的数据行';
    openSheetTool(panel,host);first.focus();
  };
  panel.onsubmit=e=>{
    e.preventDefault();
    const keys=[{column:Number(first.value),direction:order.value}];
    if(second.value!=='')keys.push({column:Number(second.value),direction:tieOrder.value});
    panel.hidePopover();apply(keys);
  };
  panel.querySelector('[type=button]').onclick=()=>{panel.hidePopover();select.focus();};
  return {host,close:()=>{if(panel.matches(':popover-open'))panel.hidePopover();}};
}
