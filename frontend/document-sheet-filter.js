import {address,position} from './document-sheet-address.js?v=1';
import {matchesFilter,savedRules,snapshotFilter,protectedFilterAt} from './document-sheet-autofilter.js?v=1';
import {rectangle} from './document-sheet-dropdowns.js?v=4';
import {openMacPrompt} from './mac-dialog.js?v=2';

export function sheetColumns(sheet,active,textAt,header=0,extra=[]) {
  const columns=new Set([active,...extra]);
  for(const key of Object.keys(sheet.cells))columns.add(position(key).column);
  return [...columns].sort((a,b)=>a-b).map(index=>{
    const ref=address(0,index), title=textAt(address(header,index));
    return [index,ref.slice(0,-1)+(title?' · '+title:'')];
  });
}

// Column predicates are combined with AND, selected values within a column with OR.
export function filterSheetRows(sheet,rules,term,textAt,rawAt,area=null) {
  if(!term&&!rules.size)return null;
  const rows=new Set(),hits=new Set(),pinned=new Set();
  const headerRows=area?area.top+1:Math.max(sheet.freeze?.rows||0,rules.size?1:0);
  if(headerRows && !sheet.rows?.[0]?.hidden)pinned.add(0);
  if(rules.size && area && !sheet.rows?.[area.top]?.hidden)pinned.add(area.top);
  let bottom=0;
  for(const key of Object.keys(sheet.cells)){
    const row=position(key).row;
    bottom=Math.max(bottom,row);
    if(sheet.rows?.[row]?.hidden)continue;
    if(row<headerRows || rules.size&&area&&row>area.bottom)pinned.add(row);
    rows.add(row);
    if(term && textAt(key).toLocaleLowerCase().includes(term))hits.add(row);
  }
  const end=area?.bottom??bottom;
  if(rules.size && area && area.top+Math.max(0,bottom-area.bottom)<=100000){
    for(let row=0;row<=area.top;row++)if(!sheet.rows?.[row]?.hidden)pinned.add(row);
    for(let row=area.bottom+1;row<=bottom;row++)if(!sheet.rows?.[row]?.hidden)pinned.add(row);
  }
  if(!term && rules.size && end-headerRows-rows.size<=100000 && [...rules.values()].every(rule=>matchesFilter(rule,'',undefined))){
    for(let row=headerRows;row<=end;row++)if(!sheet.rows?.[row]?.hidden)rows.add(row);
  }
  const filtered=[];
  for(const row of rows){
    if(rules.size && (row<headerRows || area&&row>area.bottom) || term && !hits.has(row))continue;
    let keep=true;
    for(const [column,rule] of rules){
      const key=address(row,column);
      if(!matchesFilter(rule,textAt(key),rawAt(key))){keep=false;break;}
    }
    if(keep)filtered.push(row);
  }
  return {count:filtered.length,rows:[...new Set([...pinned,...filtered])].sort((a,b)=>a-b)};
}

export function openSheetTool(panel,anchor) {
  const visibleAnchor=anchor.getClientRects().length?anchor:panel.closest('.document-spreadsheet').querySelector('.sheet-more-trigger');
  const bounds=visibleAnchor.getBoundingClientRect();
  panel.showPopover({source:anchor});
  panel.style.left=Math.max(4,Math.min(bounds.left,document.documentElement.clientWidth-panel.offsetWidth-4))+'px';
  panel.style.top=Math.max(4,Math.min(bounds.bottom+4,document.documentElement.clientHeight-panel.offsetHeight-4))+'px';
}

export function mountSheetFilter({editor,input,sheet,id,activeColumn,textAt,rawAt,update,change,readOnly,notify,sessions=new Map()}) {
  function session(){
    const saved=sheet().autoFilter;
    let state=sessions.get(id());
    if(!state || state.source!==saved){
      const signature=JSON.stringify(saved);
      if(!state || state.signature!==signature){
        state={signature,rules:savedRules(saved),views:state?.views||[],activeViewId:state?.activeViewId||''};
        sessions.set(id(),state);
      }
      state.source=saved;
    }
    return state;
  }
  function activeView(){
    const st=session();
    return st.activeViewId ? st.views.find(v=>v.id===st.activeViewId) || null : null;
  }
  const rules=()=>{const v=activeView();return v?v.rules:session().rules;};
  const area=()=>sheet().autoFilter?.ref && rectangle(sheet().autoFilter.ref);
  const button=editor.querySelector('[data-sheet-filter-button]')||document.createElement('button');
  button.type='button';button.dataset.sheetFilterButton='';
  button.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 4h15l-6 6.7V16l-3 1v-6.3z"/></svg><span>筛选</span>';
  button.setAttribute('aria-label','筛选');button.setAttribute('aria-haspopup','dialog');
  if(!button.parentElement)(input.closest('label')||input).before(button);
  const panel=document.createElement('form');panel.className='sheet-data-panel';panel.popover='auto';
  panel.setAttribute('role','dialog');panel.setAttribute('aria-label','列筛选');
  panel.innerHTML='<header><strong>列筛选</strong><button type="button" data-clear-all>清除全部</button></header><div class="sheet-filter-views-bar"><label>筛选视图<select aria-label="筛选视图"></select></label><button type="button" data-new-view title="新建个人临时筛选视图">+ 新建视图</button><button type="button" data-del-view title="删除当前筛选视图" hidden>删除</button></div><div data-active-filters></div><label>列<select aria-label="筛选列"></select></label><label>条件<select aria-label="筛选条件"><option value="values">按值选择</option><option value="contains">文本包含</option><option value="equals">文本等于</option><option value="greater">数值大于</option><option value="less">数值小于</option><option value="blank">为空</option><option value="filled">非空</option></select></label><div data-value-list><input type="search" aria-label="查找列值" placeholder="查找列值"><div data-choices></div><button type="button" data-more>显示更多</button></div><input aria-label="比较值" placeholder="比较值" hidden><footer><button type="button" data-remove>清除此列</button><button type="submit">应用</button></footer>';
  editor.append(panel);button.popoverTargetElement=panel;
  panel.querySelector('.sheet-filter-views-bar').after(input.closest('label'));
  const viewSelect=panel.querySelector('[aria-label="筛选视图"]');
  const newViewBtn=panel.querySelector('[data-new-view]');
  const delViewBtn=panel.querySelector('[data-del-view]');
  const persistence=document.createElement('div');persistence.className='sheet-filter-persistence';
  persistence.innerHTML='<button type="button" data-save>保存为工作表筛选</button><button type="button" data-restore>恢复已保存筛选</button><button type="button" data-delete>清除已保存筛选</button><small role="status" hidden></small>';
  panel.append(persistence);
  const save=persistence.querySelector('[data-save]'),restore=persistence.querySelector('[data-restore]'),erase=persistence.querySelector('[data-delete]'),hint=persistence.querySelector('small');
  save.hidden=erase.hidden=!!readOnly;
  const field=name=>panel.querySelector('[aria-label="'+name+'"]');
  const column=field('筛选列'),mode=field('筛选条件'),compare=field('比较值'),search=field('查找列值');
  const choices=panel.querySelector('[data-choices]'),more=panel.querySelector('[data-more]');
  let picked,values,limit=60,draft=false;
  let displayedCount=-1,displayedSearch=false,displayedView='';
  function syncViewSelect(){
    const st=session();
    viewSelect.replaceChildren(new Option('默认视图',''),...st.views.map(v=>new Option('个人视图 · '+v.name,v.id)));
    viewSelect.value=st.activeViewId||'';
    delViewBtn.hidden=!st.activeViewId;
  }
  function sync(){
    const searching=!!input.value.trim(), view=activeView(), viewName=view?.name||'';
    if(displayedCount===rules().size && displayedSearch===searching && displayedView===viewName)return;
    displayedCount=rules().size;
    displayedSearch=searching;
    displayedView=viewName;
    button.dataset.active=String(rules().size>0||searching||Boolean(view));
    button.lastElementChild.textContent=view?(rules().size?viewName+' · '+rules().size:viewName):(rules().size?'筛选 · '+rules().size:'筛选');
    button.title=view?'当前筛选视图：'+viewName+(rules().size?'（已按 '+rules().size+' 列筛选）':''):(rules().size?'已按 '+rules().size+' 列筛选':'按列筛选');
  }
  function removeRule(index){
    rules().delete(index);sync();update();
  }
  function savedControls(){
    const saved=sheet().autoFilter,blocked=!!saved?.originalXML;
    save.disabled=blocked || !!input.value.trim() || !draft&&!rules().size;
    restore.disabled=!saved;
    erase.disabled=!saved || blocked;
    hint.textContent=blocked?'此工作表含高级 Excel 筛选，已保留原规则。':input.value.trim()?'保存列筛选前请清空行搜索。':'';
    hint.hidden=!hint.textContent;
  }
  function showChoices(){
    const needle=search.value.trim().toLocaleLowerCase();
    const matches=values.filter(text=>(text||'（空白）').toLocaleLowerCase().includes(needle));
    choices.replaceChildren(...matches.slice(0,limit).map(text=>{
      const label=document.createElement('label'),check=document.createElement('input');
      check.type='checkbox';check.checked=picked.has(text);
      check.onchange=()=>{if(check.checked)picked.add(text);else picked.delete(text);draft=true;savedControls();};
      label.append(check,document.createTextNode(text||'（空白）'));return label;
    }));
    if(!matches.length)choices.textContent='没有匹配的值';
    more.hidden=matches.length<=limit;
  }
  function showMode(){
    panel.querySelector('[data-value-list]').hidden=mode.value!=='values';
    compare.hidden=['values','blank','filled'].includes(mode.value);
    compare.required=!compare.hidden;
    compare.type=['less','greater'].includes(mode.value)?'number':'text';compare.step='any';
  }
  function changeColumn(){
    const index=Number(column.value),rule=rules().get(index);
    const unique=new Set(), rows=new Set();
    for(const key of Object.keys(sheet().cells))rows.add(position(key).row);
    const scope=area();
    for(const row of rows)if(row>=(scope?scope.top+1:Math.max(1,sheet().freeze?.rows||0))&&(!scope || row<=scope.bottom)&&!sheet().rows?.[row]?.hidden)unique.add(textAt(address(row,index)));
    values=[...unique].sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
    picked=new Set(rule?.values||[]);mode.value=rule?.mode||'values';search.value='';limit=60;
    showMode();compare.value=rule?.value||'';showChoices();
    panel.querySelector('[data-remove]').disabled=!rule;
    draft=false;savedControls();
  }
  function open(){
    syncViewSelect();
    const columns=sheetColumns(sheet(),activeColumn(),textAt,area()?.top||0,rules().keys());
    column.replaceChildren(...columns.map(([index,label])=>new Option(label,String(index))));
    column.value=String(activeColumn());changeColumn();
    const active=panel.querySelector('[data-active-filters]');
    active.replaceChildren(...columns.filter(([index])=>rules().has(index)).map(([index,label])=>{
      const chip=document.createElement('button');chip.type='button';chip.textContent=label;
      chip.onclick=()=>{column.value=String(index);changeColumn();};return chip;
    }));
    panel.querySelector('[data-clear-all]').disabled=!rules().size&&!input.value;
    openSheetTool(panel,button);column.focus();
  }
  async function createFilterView(){
    if(panel.matches(':popover-open'))panel.hidePopover();
    const st=session();
    const defaultName='筛选视图 '+(st.views.length+1);
    const name=await openMacPrompt({title:'新建筛选视图',label:'视图名称（仅自己可见，不影响协作者）',defaultValue:defaultName,placeholder:'例如：我的待处理项',confirmText:'创建视图'});
    if(!name || !name.trim() || !editor.isConnected)return;
    const viewId='fv-'+Math.random().toString(36).slice(2,8);
    st.views.push({id:viewId,name:name.trim(),rules:new Map(rules())});
    st.activeViewId=viewId;
    sync();update();open();
    notify('已创建筛选视图：'+name.trim());
  }
  viewSelect.onchange=()=>{
    const st=session();
    st.activeViewId=viewSelect.value;
    delViewBtn.hidden=!st.activeViewId;
    changeColumn();sync();update();
  };
  newViewBtn.onclick=()=>{void createFilterView();};
  delViewBtn.onclick=()=>{
    const st=session();
    if(!st.activeViewId)return;
    st.views=st.views.filter(v=>v.id!==st.activeViewId);
    st.activeViewId='';
    syncViewSelect();changeColumn();sync();update();
    notify('已删除个人筛选视图');
  };
  function quickSearch(){open();input.focus();input.select();}
  input.addEventListener('input',()=>{
    sync();savedControls();
    panel.querySelector('[data-clear-all]').disabled=!rules().size&&!input.value;
  });
  input.onkeydown=event=>{
    if(event.key==='Enter'&&!event.isComposing){event.preventDefault();panel.hidePopover();editor.querySelector('[role=grid]').focus();}
  };
  button.onclick=e=>{e.preventDefault();if(panel.matches(':popover-open'))panel.hidePopover();else open();};
  column.onchange=changeColumn;mode.onchange=()=>{showMode();draft=true;savedControls();};search.oninput=()=>{limit=60;showChoices();};
  compare.oninput=()=>{draft=true;savedControls();};
  more.onclick=()=>{limit+=60;showChoices();};
  panel.querySelector('[data-clear-all]').onclick=()=>{clear();panel.hidePopover();update();};
  panel.querySelector('[data-remove]').onclick=()=>{removeRule(Number(column.value));panel.hidePopover();};
  function applyDraft(target){
    const next=mode.value==='values'?(picked.size?{mode:'values',values:picked}:null):{mode:mode.value,value:compare.value};
    if(next)target.set(Number(column.value),next);else target.delete(Number(column.value));
  }
  panel.onsubmit=e=>{
    e.preventDefault();applyDraft(rules());
    panel.hidePopover();sync();update();
  };
  save.onclick=()=>{
    if(readOnly || sheet().autoFilter?.originalXML || input.value.trim() || !panel.reportValidity())return;
    const next=new Map(rules());if(draft)applyDraft(next);
    if(!next.size){hint.hidden=false;hint.textContent='请先选择筛选条件';return;}
    const saved=snapshotFilter(sheet(),next);
    if(saved.error){hint.hidden=false;hint.textContent=saved.error;return;}
    const active=sheet();sessions.delete(id());change(()=>{active.autoFilter=saved;});
    panel.hidePopover();update();notify('工作表筛选已保存');
  };
  restore.onclick=()=>{sessions.delete(id());input.value='';panel.hidePopover();update();};
  erase.onclick=()=>{
    if(readOnly || sheet().autoFilter?.originalXML || !sheet().autoFilter)return;
    const active=sheet();sessions.delete(id());input.value='';change(()=>{delete active.autoFilter;});
    panel.hidePopover();update();notify('已清除保存的工作表筛选');
  };
  function clear(){rules().clear();input.value='';sync();}
  sync();
  return {button,clear,sync,quickSearch,createFilterView,blocksShift:(axis,index)=>protectedFilterAt(sheet(),axis,index),close:()=>{if(panel.matches(':popover-open'))panel.hidePopover();},
    visible:()=>filterSheetRows(sheet(),rules(),input.value.trim().toLocaleLowerCase(),textAt,rawAt,area())};
}
