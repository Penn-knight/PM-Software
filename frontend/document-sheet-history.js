import {openMacConfirm} from './mac-dialog.js?v=4';
import {createSpreadsheetEditor} from './document-spreadsheet.js?v=26';

const day = new Intl.DateTimeFormat('zh-CN', {month:'long', day:'numeric', weekday:'short'});
const time = new Intl.DateTimeFormat('zh-CN', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false});

export function openSheetHistory({root, trigger, fileName, path, request, readVersion, userName, currentContent, restored, signal}) {
  const dialog=document.createElement('dialog');
  dialog.className='sheet-history';dialog.setAttribute('aria-label','历史记录');
  dialog.innerHTML='<div class="sheet-history-body"><section class="sheet-history-workbook" aria-label="版本预览"></section><aside><header><h2>历史记录</h2><button type="button" aria-label="关闭历史记录">×</button></header><nav aria-label="版本列表"></nav><p role="status"></p><button type="button" data-earlier hidden>加载更早记录</button><button type="button" data-restore hidden>恢复此版本</button><label>显示 <select aria-label="按工作表筛选历史记录"><option value="">所有工作表</option></select></label></aside></div>';
  const list=dialog.querySelector('nav'),stage=dialog.querySelector('section'),status=dialog.querySelector('[role=status]');
  const earlier=dialog.querySelector('[data-earlier]'),restore=dialog.querySelector('[data-restore]');
  const lifecycle=new AbortController();
  const filter=dialog.querySelector('select');
  const workbook=currentContent(), records=[], sheetNames=new Set(), nameByID=new Map();
  let currentChanges=[],currentAuthor,activePreview,selection,sequence=0,before=0,revision,canRestore=false,restoring=false;
  let loadingPreview;
  function offerSheet(name,id) {
    if(id && nameByID.has(id))return;
    if(id)nameByID.set(id,name);
    if(!name || sheetNames.has(name))return;
    sheetNames.add(name);filter.add(new Option(name,name));
  }
  for(const id of workbook.order)if(!workbook.sheets[id].hidden)offerSheet(workbook.sheets[id].name,id);
  const matchesFilter=change=>!filter.value || (nameByID.get(change.sheet_id)||change.sheet)===filter.value;
  async function preview(record, button) {
    if(restoring)return;
    const seq=++sequence;
    selection=record;
    list.querySelector('[aria-current]')?.removeAttribute('aria-current');button.setAttribute('aria-current','true');
    restore.hidden=true;
    loadingPreview?.abort();loadingPreview=new AbortController();
    const {signal}=loadingPreview;
    activePreview?.destroy?.();activePreview=null;
    const host=document.createElement('div');stage.replaceChildren(host);host.className='sheet-history-canvas';
    host.textContent='正在读取工作表…';
    try {
      const data=record?{blob:new Blob([await readVersion(path+'/'+record.id+'/download',signal)])}:{content:workbook};
      if(signal.aborted)return;
      const changes=record?.changes||currentChanges;
      const sheetName=filter.value && (changes.find(matchesFilter)?.sheet||filter.value);
      const editor=await createSpreadsheetEditor({root:host,fileName,readOnly:true,initialSheetName:sheetName,...data});
      if(signal.aborted || !dialog.open || sequence!==seq){editor.destroy();return;}
      activePreview=editor;restore.hidden=!record||!canRestore;
    } catch(error) {
      if(!signal.aborted)host.textContent=error.message||'无法读取这个版本，点击记录可重试';
    }
  }
  function add(record,stamp,changes) {
    const button=document.createElement('button');button.type='button';
    const title=document.createElement('strong'),details=document.createElement('span');
    title.textContent=record?time.format(stamp):'最近更新';
    details.textContent=record?(record.label||'工作表快照'):fileName;
    button.append(title,details);
    for(const change of changes) {
      if(matchesFilter(change)){const text=document.createElement('span');text.textContent=change.text;button.append(text);}
    }
    const author=record?record.change_author_id:currentAuthor;
    const actorID=author??record?.archived_by;
    const name=actorID!=null && userName?.(actorID);
    if(name){const actor=document.createElement('small');actor.textContent=author!=null?name:'归档人 '+name;button.append(actor);}
    if(record && record.changes==null){const note=document.createElement('small');note.textContent='此版本未记录操作明细';button.append(note);}
    button.onclick=()=>void preview(record,button);list.append(button);
    return button;
  }
  function render(force=false) {
    const focused=document.activeElement;
    const restoreFocus=list.contains(focused);
    list.replaceChildren();
    let selectedButton,firstButton,lastDay='';
    for(const record of [null,...records]){
      const changes=record?record.changes||[]:currentChanges;
      if(filter.value && !changes.some(matchesFilter))continue;
      const stamp=record && new Date(record.archived_at);
      const date=stamp?day.format(stamp):'当前版本';
      if(date!==lastDay){const heading=document.createElement('h3');heading.textContent=date;list.append(heading);lastDay=date;}
      const button=add(record,stamp,changes);
      firstButton??=button;
      if(record===selection)selectedButton=button;
    }
    if(selectedButton&&!force)selectedButton.setAttribute('aria-current','true');
    else if(firstButton)(selectedButton||firstButton).click();
    else {
      ++sequence;loadingPreview?.abort();activePreview?.destroy?.();activePreview=null;selection=undefined;
      restore.hidden=true;stage.replaceChildren();
    }
    if(restoreFocus)(selectedButton||firstButton||filter).focus({preventScroll:true});
    status.textContent=!firstButton?'该工作表在已加载的历史中没有变更记录。':!records.length?'尚无历史记录。':'';
  }
  async function load() {
    earlier.disabled=true;status.textContent='正在读取历史记录…';
    try {
      const data=await request(path+(before?'?before='+before:''),{cache:'no-store',signal:lifecycle.signal});
      if(lifecycle.signal.aborted)return;
      if(!before){revision=data.revision;canRestore=data.can_restore===true;currentChanges=data.changes||[];currentAuthor=data.change_author_id;}
      // The original .url is downloadable from file history, not a workbook.
      records.push(...data.versions.filter(item => !/\.url$/i.test(item.file_name)));
      for(const change of currentChanges)offerSheet(change.sheet,change.sheet_id);
      for(const record of data.versions)for(const change of record.changes||[])offerSheet(change.sheet,change.sheet_id);
      before=data.before;earlier.hidden=!before;earlier.textContent='加载更早记录';
      render();
    } catch(error) {
      if(!lifecycle.signal.aborted){status.textContent=error.message||'历史记录读取失败';earlier.textContent='重试';earlier.hidden=false;}
    } finally {earlier.disabled=false;}
  }
  restore.onclick=async()=>{
    if(!selection||restoring||!canRestore)return;
    restoring=true;restore.disabled=true;
    try {
      if(!await openMacConfirm({title:'恢复这个版本？',message:'当前工作簿将保留在历史记录中。',confirmText:'恢复版本'}))return;
      if(lifecycle.signal.aborted)return;
      await request(path+'/'+selection.id+'/restore',{method:'POST',body:{revision},signal:lifecycle.signal});
      if(!lifecycle.signal.aborted){dialog.close();await restored();}
    } catch(error){if(!lifecycle.signal.aborted)status.textContent=error.message||'恢复失败';}
    finally{restoring=false;restore.disabled=false;}
  };
  earlier.onclick=load;const close=()=>dialog.close();dialog.querySelector('header button').onclick=close;
  filter.onchange=()=>render(true);
  signal.addEventListener('abort',close,{once:true});
  dialog.addEventListener('cancel',event=>event.stopPropagation());
  dialog.onclose=()=>{
    signal.removeEventListener('abort',close);lifecycle.abort();loadingPreview?.abort();
    activePreview?.destroy?.();dialog.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});
  };
  root.append(dialog);dialog.showModal();render();void load();
}
