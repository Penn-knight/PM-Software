import {address,position} from './document-sheet-address.js?v=1';

const operations={sum:'求和',count:'非空计数',average:'平均值',min:'最小值',max:'最大值'};
const present=cell=>cell && cell.t!=='z' && (cell.v!=null && cell.v!=='' || cell.f);
const numeric=cell=>cell?.t==='n' && Number.isFinite(cell.v);

function sourceFields(source,selection,visibleRows){
  const automatic=selection.left===selection.right&&selection.top===selection.bottom;
  const rect=automatic?{left:Infinity,right:-1,top:Infinity,bottom:-1}:selection;
  const rows=new Set(), columns=new Set(), visible=visibleRows && new Set(visibleRows);
  for(const [key,cell] of Object.entries(source)){
    if(!present(cell))continue;
    const point=position(key);
    if(!point)continue;
    const {row,column}=point;
    if(automatic){
      rect.left=Math.min(rect.left,column);rect.right=Math.max(rect.right,column);
      rect.top=Math.min(rect.top,row);rect.bottom=Math.max(rect.bottom,row);
    }else if(row<rect.top || row>rect.bottom || column<rect.left || column>rect.right)continue;
    columns.add(column);
    if(!visible || visible.has(row))rows.add(row);
  }
  rows.delete(rect.top);
  return {rect,columns:[...columns].sort((a,b)=>a-b),rows:[...rows].sort((a,b)=>a-b)};
}

function snapshot(source,rows,field,valueColumn,operation,label,valueLabel,display){
  const cells={A1:{t:'s',v:label,style:{bold:true}},B1:{t:'s',v:valueLabel+'（'+operations[operation]+'）',style:{bold:true}}};
  const buckets=new Map();
  const totals=()=>({sum:0,count:0,numeric:0,min:Infinity,max:-Infinity});
  const total=totals();let numberFormat,consistentFormat=true;
  function accumulate(bucket,cell){
    if(present(cell))bucket.count++;
    if(!numeric(cell))return;
    bucket.numeric++;bucket.sum+=cell.v;
    bucket.min=Math.min(bucket.min,cell.v);bucket.max=Math.max(bucket.max,cell.v);
  }
  for(const row of rows){
    const groupKey=address(row,field),group=source[groupKey],amount=source[address(row,valueColumn)];
    const key=present(group)?JSON.stringify([group.t,group.v??group.f]):'';
    if(!buckets.has(key)){
      let title;
      if(!key)title={t:'s',v:'（空白）'};
      else if(group.t==='e' || group.v==null)title={t:'s',v:display(groupKey)};
      else title={t:group.t,v:group.v,...(group.z?{z:group.z}:{})};
      buckets.set(key,{title,...totals()});
    }
    accumulate(buckets.get(key),amount);accumulate(total,amount);
    if(numeric(amount)){
      const z=amount.z||'General';
      if(numberFormat===undefined)numberFormat=z;
      else if(numberFormat!==z)consistentFormat=false;
    }
  }
  if(operation!=='count' && !total.numeric)return null;
  function result(bucket){
    if(operation==='count')return {t:'n',v:bucket.count,z:'0'};
    if(!bucket.numeric && operation!=='sum')return {t:'z'};
    const value=operation==='average'?bucket.sum/bucket.numeric:bucket[operation];
    if(!Number.isFinite(value))return {t:'e',v:36};
    const useFormat=consistentFormat && numberFormat && !(operation==='average' && /^(?:0|#,##0)$/.test(numberFormat));
    return {t:'n',v:value,...(useFormat?{z:numberFormat}:{})};
  }
  let i=1;
  for(const bucket of buckets.values()){
    cells[address(i,0)]=bucket.title;
    cells[address(i,1)]=result(bucket);i++;
  }
  cells[address(i,0)]={t:'s',v:'总计',style:{bold:true}};
  cells[address(i,1)]={...result(total),style:{bold:true}};
  return {cells,columns:[{wch:24},{wch:22}]};
}

export function openPivotSnapshot({editor,source,sourceName,selection,visibleRows,display,insert,notify}){
  const {rect,rows,columns}=sourceFields(source,selection,visibleRows);
  if(!rows.length || rect.bottom<=rect.top){notify('请选择包含表头和至少一行数据的区域');return;}
  const dialog=document.createElement('dialog');
  dialog.className='mac-sheet-dialog sheet-pivot-dialog';dialog.setAttribute('aria-label','插入数据透视表');
  dialog.innerHTML='<form class="mac-sheet-form"><header class="mac-sheet-header"><h2>插入数据透视表</h2></header><div class="sheet-pivot-fields"><p data-pivot-source></p><label>行字段<select name="row"></select></label><label>值字段<select name="value"></select></label><label>汇总方式<select name="operation"></select></label><p>结果将添加到新的汇总工作表。源数据变更后，可重新生成快照。</p><p role="alert" hidden></p></div><footer class="mac-sheet-footer"><button type="button" class="ghost-button">取消</button><button type="submit" class="primary-button">生成汇总</button></footer></form>';
  const form=dialog.querySelector('form'), group=form.elements.row, value=form.elements.value, operation=form.elements.operation;
  dialog.querySelector('[data-pivot-source]').textContent=sourceName+' · '+address(rect.top,rect.left)+':'+address(rect.bottom,rect.right)+' · '+rows.length+' 行'+(visibleRows?'（已筛选）':'');
  const fields=new Map();
  for(const c of columns){
    const col=address(0,c).slice(0,-1), label=display(address(rect.top,c)) || '列 '+col;
    fields.set(c,label);
    for(const select of [group,value])select.add(new Option(label+' · '+col,String(c)));
  }
  for(const [op,label] of Object.entries(operations))operation.add(new Option(label,op));
  // Sample populated cells, not the rectangular extent of a sparse worksheet.
  let firstNumeric,firstOtherNumeric;
  const selectedRows=new Set(rows);
  for(const [key,cell] of Object.entries(source)){
    if(!numeric(cell))continue;
    const p=position(key);
    if(!p || !fields.has(p.column) || !selectedRows.has(p.row))continue;
    firstNumeric??=p.column;
    if(p.column!==columns[0]){firstOtherNumeric=p.column;break;}
  }
  value.value=String(firstOtherNumeric??firstNumeric??columns[1]??columns[0]);
  if(firstNumeric===undefined)operation.value='count';
  const error=dialog.querySelector('[role=alert]');
  form.onchange=()=>{error.hidden=true;};
  form.onsubmit=e=>{
    e.preventDefault();
    const groupCol=Number(group.value),valueCol=Number(value.value);
    const output=snapshot(source,rows,groupCol,valueCol,operation.value,fields.get(groupCol),fields.get(valueCol),display);
    if(!output){
      error.textContent='所选值字段没有数值，请选择其他字段或使用非空计数。';error.hidden=false;return;
    }
    if(!insert(output)){
      dialog.close();notify('源工作表已更新，请重新打开数据透视表。');return;
    }
    dialog.close();
  };
  form.querySelector('[type=button]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  editor.append(dialog);dialog.showModal();group.focus();
}
