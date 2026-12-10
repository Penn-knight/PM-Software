import {createSheetDialog} from './mac-dialog.js?v=2';
import {position} from './document-sheet-address.js?v=1';
import {refFor,replaceValidations} from './document-sheet-dropdowns.js?v=4';
import {inputCell} from './document-spreadsheet-model.js?v=9';

const overlaps=(a,b)=>a.top<=b.bottom && a.bottom>=b.top && a.left<=b.right && a.right>=b.left;
const inside=(p,r)=>p.row>=r.top && p.row<=r.bottom && p.column>=r.left && p.column<=r.right;
const types={decimal:'数值',whole:'整数',date:'日期',list:'下拉列表',custom:'自定义公式',time:'时间',textLength:'文本长度'};
const numeric=s=>s!=null && String(s).trim()!=='' && Number.isFinite(Number(s));
function fixedRange(rule){
  return ['decimal','whole','date'].includes(rule.attributes.type) && (rule.attributes.operator||'between')==='between' &&
    numeric(rule.formula1) && numeric(rule.formula2);
}
function stops(rule){
  return fixedRange(rule) && ['1','true'].includes(rule.attributes.showErrorMessage) && (rule.attributes.errorStyle||'stop')==='stop';
}
export function valueError(sheet,key,source,computed) {
  const p=position(key);
  if(!p)return '';
  for(const rule of sheet.validations||[]){
    if(!stops(rule) || !rule.ranges.some(r=>inside(p,r)))continue;
    const cell=source?.f?computed()?.[key]:source, {type,allowBlank}=rule.attributes;
    if(!source?.f && (cell?.v==null || cell.t==='z' || cell.v==='') && ['1','true'].includes(allowBlank))continue;
    if(cell?.t==='n' && Number.isFinite(cell.v) && (type!=='whole' || Number.isInteger(cell.v)) &&
       cell.v>=Number(rule.formula1) && cell.v<=Number(rule.formula2))continue;
    return key+' 未通过'+types[type]+'范围验证。'+(rule.attributes.error || '请检查数据验证中的最小值和最大值。');
  }
  return '';
}

export function changedValueError(before,after,workbook) {
  const blank=cell=>!cell?.f && (cell?.v==null || cell.v==='' || cell.t==='z');
  for(const id of after.order){
    const sheet=after.sheets[id],previous=before.sheets[id];
    if(!previous || !sheet.validations?.some(stops))continue;
    const computed=()=>workbook.Sheets[sheet.name];
    for(const [key,cell] of Object.entries(sheet.cells)){
      const old=previous.cells[key];
      if(blank(cell)&&blank(old))continue;
      if(cell.t===old?.t && cell.v===old?.v && cell.f===old?.f)continue;
      const message=valueError(sheet,key,cell,computed);
      if(message)return message;
    }
    for(const key of Object.keys(previous.cells))if(!sheet.cells[key] && !blank(previous.cells[key])){
      const message=valueError(sheet,key,null,computed);
      if(message)return message;
    }
  }
  return '';
}

export function editRangeValidation({editor,current,areas,change,date1904,XLSX,notify,readOnly}){
  if(!areas.length)return;
  const sheet=current(),initialRules=JSON.stringify(sheet.validations);
  const matches=(sheet.validations||[]).filter(rule=>rule.ranges.some(r=>areas.some(a=>overlaps(a,r))));
  const doc=editor.ownerDocument;
  const {dialog,form,body,footer,closeBtn}=createSheetDialog(doc,{kind:'validation',title:'数据验证',
    message:'应用到 '+areas.slice(0,3).map(refFor).join('、')+(areas.length>3?' 等 '+areas.length+' 个区域':'')+'。'});
  dialog.classList.add('sheet-validation-dialog');
  const rules=doc.createElement('ul');rules.className='sheet-validation-rules';
  const draft=matches.length===1 && fixedRange(matches[0])?matches[0]:null;
  const dateText=serial=>XLSX.SSF.format('yyyy-mm-dd',Number(serial),{date1904});
  function canApply(){
    if(editor.isConnected && current()===sheet && JSON.stringify(sheet.validations)===initialRules)return true;
    dialog.close();notify('选区规则已更新，请重新打开');return false;
  }
  for(const rule of matches){
    const row=doc.createElement('li'),description=doc.createElement('span'),remove=doc.createElement('button');
    description.textContent=(types[rule.attributes.type]||'其他规则')+' · '+rule.ranges.map(refFor).join('、')+' · '+
      (fixedRange(rule)?[rule.formula1,rule.formula2].map(v=>rule.attributes.type==='date'?dateText(v):v).join(' 至 '):
        [rule.formula1,rule.formula2].filter(Boolean).join('，'));
    remove.type='button';remove.textContent='移除';remove.className='ghost-button';remove.setAttribute('aria-label','移除选区中的'+(types[rule.attributes.type]||'验证')+'规则');
    remove.onclick=()=>{if(canApply()){change(()=>replaceValidations(sheet,areas,null,existing=>existing===rule));dialog.close();}};
    row.append(description);if(!readOnly)row.append(remove);rules.append(row);
  }
  if(readOnly){
    if(!matches.length)rules.textContent='选区内没有数据验证规则';
    body.append(rules);closeBtn.onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    editor.append(dialog);dialog.showModal();closeBtn.focus();return;
  }
  const fields=doc.createElement('div');fields.className='sheet-validation-fields';
  fields.innerHTML='<label>类型<select><option value="decimal">数值范围</option><option value="whole">整数范围</option><option value="date">日期范围</option></select></label>'+
    '<label>最小值<input required></label><label>最大值<input required></label><label><input type="checkbox">允许空白</label>';
  const type=fields.querySelector('select'),[low,high,blank]=fields.querySelectorAll('input');
  type.value=draft?.attributes.type || 'decimal';
  const sync=()=>{for(const input of [low,high]){input.type=type.value==='date'?'date':'number';input.step=type.value==='decimal'?'any':'1';}};
  sync();type.onchange=()=>{low.value=high.value='';sync();};
  blank.checked=draft?['true','1'].includes(draft.attributes.allowBlank):true;
  if(draft){low.value=type.value==='date'?dateText(draft.formula1):draft.formula1;high.value=type.value==='date'?dateText(draft.formula2):draft.formula2;}
  const error=doc.createElement('p');error.className='mac-sheet-error';error.setAttribute('role','alert');error.hidden=true;
  const cancel=doc.createElement('button');cancel.type='button';cancel.className='ghost-button';cancel.textContent='取消';
  const apply=doc.createElement('button');apply.type='submit';apply.className='primary-button';apply.textContent=matches.length?'应用到选区':'应用';
  if(matches.length)body.append(rules);
  body.append(fields,error);footer.append(cancel,apply);
  cancel.onclick=closeBtn.onclick=()=>dialog.close();dialog.onclick=e=>{if(e.target===dialog)dialog.close();};
  form.onsubmit=e=>{
    e.preventDefault();if(!canApply())return;
    const asNumber=input=>type.value==='date'?inputCell(input.value,null,date1904)?.v:input.valueAsNumber;
    const a=asNumber(low),b=asNumber(high);
    if(!Number.isFinite(a) || !Number.isFinite(b) || a>b || type.value==='whole' && (!Number.isInteger(a)||!Number.isInteger(b))){
      error.hidden=false;error.textContent='请填写有效范围，最小值不能大于最大值';return;
    }
    const rule={attributes:{type:type.value,operator:'between',allowBlank:blank.checked?'1':'0',showErrorMessage:'1',errorStyle:'stop',
      error:'请输入 '+low.value+' 至 '+high.value+' 之间的'+types[type.value]+'。'},formula1:String(a),formula2:String(b)};
    change(()=>replaceValidations(sheet,areas,rule));dialog.close();
  };
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  editor.append(dialog);dialog.showModal();type.focus();
}
