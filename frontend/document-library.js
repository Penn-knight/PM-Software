import {createSheetDialog,openMacPrompt} from './mac-dialog.js?v=2';

function chooseItem(title,choices,label,confirmText,emptyMessage) {
  const {dialog,form,body,footer,closeBtn}=createSheetDialog(document,{kind:'choice',title});
  const search=document.createElement('input');
  search.type='search';search.className='mac-sheet-input';search.placeholder=label;search.setAttribute('aria-label',label);
  const list=document.createElement('select');
  list.size=7;list.className='mac-sheet-input';list.setAttribute('aria-label',title);
  const cancel=document.createElement('button'),confirm=document.createElement('button');
  cancel.type='button';cancel.className='ghost-button';cancel.textContent='取消';
  confirm.type='submit';confirm.className='primary-button';confirm.textContent=confirmText;
  const empty=document.createElement('p');empty.className='mac-sheet-submessage';empty.setAttribute('role','status');
  function filter(){
    const selected=list.value,query=search.value.trim().toLocaleLowerCase();
    list.replaceChildren(...choices.filter(item=>item.label.toLocaleLowerCase().includes(query)).map(item=>new Option(item.label,item.value)));
    list.value=selected;
    empty.textContent=query?'没有匹配结果':emptyMessage;
    empty.hidden=list.options.length>0;
    list.hidden=!list.options.length;
    confirm.disabled=!list.value;
  }
  search.oninput=filter;list.onchange=()=>{confirm.disabled=!list.value;};filter();
  closeBtn.onclick=cancel.onclick=()=>dialog.close();
  form.onsubmit=e=>{e.preventDefault();if(list.value)dialog.close('choose');};
  list.ondblclick=()=>{if(list.value)dialog.close('choose');};
  body.append(search,list,empty);footer.append(cancel,confirm);document.body.append(dialog);
  const result=new Promise(resolve=>dialog.addEventListener('close',()=>{dialog.remove();resolve(dialog.returnValue==='choose'?list.value:null);},{once:true}));
  dialog.showModal();search.focus();return result;
}

async function chooseOfficeName(title,suggested,confirmText){
  const ext=suggested.match(/\.(?:xlsx|docx)$/i)?.[0]||'.xlsx';
  const basename=value=>value.trim().replace(/\.(xlsx|docx)$/i,'').trim();
  const input=await openMacPrompt({title,label:'名称',defaultValue:suggested.slice(0,-ext.length),confirmText,
    validate:value=>!basename(value) || /^\.+$/.test(basename(value)) || /[\\/:*?"<>|\p{Cc}]/u.test(value) || [...basename(value)].length>100?'请输入有效名称（最多 100 个字）':''});
  return input===null?null:basename(input)+ext;
}

export function createDocumentLibrary({attachment,scope,cache,folders,api,uploadForm,remove,refresh,toast}){
  const path='/api/v1/projects/'+scope.projectID+'/documents';
  function state(){
    const data=cache(),marks=(data?.marks||[]).filter(m=>m.document_id===attachment.id);
    const access=data?.items?.find(file=>file.id===attachment.id)?.access;
    return {pinned:marks.some(m=>m.kind==='pin'),favorite:marks.some(m=>m.kind==='favorite'),
      canManage:!!access?.can_manage,canDelete:!!access?.can_delete,canTemplate:Boolean(data?.canTemplate)};
  }
  async function run(command,currentFile,templateName){
    if(!scope.current())return null;
    const s=state(),file=cache()?.items?.find(f=>f.id===attachment.id)||attachment;
    if(command==='delete')return s.canDelete && await remove()?{deleted:true}:null;
    if(command==='template'){
      if(!s.canTemplate)return null;
      const name=await chooseOfficeName('保存为我的模板',templateName || file.file_name,'保存');
      if(!name || !scope.current())return null;
      const blob=await currentFile();
      if(!scope.current())return null;
      const form=new FormData();form.append('file',blob,name);
      await uploadForm(path+'/templates',form);if(scope.current())toast('已保存到我的模板');return null;
    }
    let body;
    if(command==='pin'||command==='favorite'){
      body={kind:command,enabled:!(command==='pin'?s.pinned:s.favorite)};
    }else if(command==='move'||command==='shortcut'){
      if(command==='move' && !s.canManage)return null;
      const current=file.document_path||'project';
      const used=new Set([current,...(command==='shortcut'?(cache()?.marks||[]).filter(m=>m.kind==='shortcut' && m.document_id===file.id).map(m=>m.folder):[])]);
      const choices=folders().filter(o=>!used.has(o.value));
      const target=await chooseItem(command==='move'?'移动到':'添加快捷方式到',choices,'搜索目标位置','确定','没有其他可选文件夹');
      if(!target || !scope.current())return null;
      body={kind:command,folder:target,enabled:true};
    }else return null;
    await api(path+'/'+attachment.id+'/library',{method:'PATCH',body});
    if(scope.current()){
      if(command==='move')attachment.document_path=body.folder;
      await refresh();
      toast(command==='move'?'文件已移动':command==='shortcut'?'已添加快捷方式':command==='pin'?(body.enabled?'已置顶':'已取消置顶'):(body.enabled?'已收藏':'已取消收藏'));
    }
    return null;
  }
  return {state,run};
}

export async function createFromDocumentTemplate({scope,folder,request,read,upload}){
  const base='/api/v1/projects/'+scope.projectID+'/documents';
  const {templates}=await request(base+'/templates');
  if(!scope.current())return;
  const choices=(templates||[]).map(f=>({label:f.name,value:String(f.id)}));
  const id=await chooseItem('从我的模板新建',choices,'搜索我的模板','下一步','暂无模板，可在表格的「更多」菜单中保存模板。');
  if(!id || !scope.current())return;
  const name=await chooseOfficeName('从模板创建文件',choices.find(o=>o.value===id).label,'创建');
  if(!name || !scope.current())return;
  const blob=await read(base+'/templates/'+id);
  if(!scope.current())return;
  const form=new FormData();form.append('file',blob,name);
  const result=await upload(base+'?folder='+encodeURIComponent(folder),form);return result.attachment;
}
