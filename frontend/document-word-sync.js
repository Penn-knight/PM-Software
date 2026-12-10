import {publishedPolls} from './document-word-poll.js?v=2';

const sourceSelector='div[data-word-sync]',referenceSelector='div[data-word-sync-reference]';
const blockID=/^[\w-]{1,80}$/;
const validID=id=>Number.isSafeInteger(Number(id)) && Number(id)>0;

function reference(node) {
  const {wordSyncReference:key,wordSyncProject:projectID,wordSyncDocument:documentID,wordSyncOrigin:origin}=node.dataset;
  if(!blockID.test(key || '') || !validID(projectID) || !validID(documentID))return null;
  if(!origin || origin.length>300)return null;
  try {if(new URL(origin).origin!==origin || !/^https?:\/\//.test(origin))return null;} catch{return null;}
  return {key,projectID:Number(projectID),documentID:Number(documentID),origin};
}

function makeReference({key,projectID,documentID,origin}) {
  const node=document.createElement('div');
  Object.assign(node.dataset,{wordSyncReference:key,wordSyncProject:projectID,wordSyncDocument:documentID,wordSyncOrigin:origin});
  node.contentEditable='false';
  // The stored HTML deliberately contains only the pointer. Reader-specific contents live in a shadow root.
  return node;
}

export function cleanSyncReference(node) {
  if(!node.matches(referenceSelector))return null;
  const source=reference(node),out=source?makeReference(source):document.createElement('div');
  if(!source)out.textContent='同步块引用无效';
  if(blockID.test(node.dataset.blockId || ''))out.dataset.blockId=node.dataset.blockId;
  return out;
}

export function restoreDocxSync(html) {
  const input=document.createElement('template');input.innerHTML=html;
  for(const marker of input.content.querySelectorAll('.pm-sync-source')){
    const cell=marker.closest('td'),table=cell?.closest('table'),key=marker.textContent;
    if(!table || table.rows.length!==1 || table.rows[0].cells.length!==1 || !blockID.test(key))continue;
    const paragraph=marker.closest('p');if(!paragraph || paragraph.textContent!==key)continue;
    paragraph.remove();
    const source=document.createElement('div');source.dataset.wordSync=key;
    source.replaceChildren(...cell.childNodes);table.replaceWith(source);
  }
  for(const marker of input.content.querySelectorAll('.pm-sync-reference')){
    let descriptor;try{descriptor=JSON.parse(marker.textContent);}catch{continue;}
    if(!descriptor || typeof descriptor!=='object')continue;
    const candidate=makeReference(descriptor);
    if(reference(candidate))marker.closest('p')?.replaceWith(candidate);
  }
  return input.innerHTML;
}

function sameDocument(source,context) {
  return source.origin===location.origin && source.projectID===Number(context?.projectID) && source.documentID===Number(context?.documentID);
}

function linkedClipboard(root,context) {
  if(!validID(context?.projectID) || !validID(context?.documentID))return false;
  let linked=false;
  for(const node of root.querySelectorAll(sourceSelector)){
    if(!blockID.test(node.dataset.wordSync || ''))continue;
    node.replaceWith(makeReference({key:node.dataset.wordSync,projectID:context.projectID,documentID:context.documentID,origin:location.origin}));linked=true;
  }
  return linked || Boolean(root.querySelector(referenceSelector));
}

export function syncClipboardHTML(block,context) {
  const box=document.createElement('div');box.append(block.cloneNode(true));
  return linkedClipboard(box,context)?box.innerHTML:block.outerHTML;
}

export function syncClipboardLink(html) {
  const box=document.createElement('template');box.innerHTML=html;
  if(box.content.children.length!==1)return '';
  const node=box.content.firstElementChild,source=node?.matches(referenceSelector) && reference(node);
  if(!source || source.origin!==location.origin)return '';
  const url=new URL(location.pathname,location.origin);
  for(const [name,value] of [['documentProject',source.projectID],['document',source.documentID],['openFile','1'],['syncBlock',source.key]])url.searchParams.set(name,value);
  return url.href;
}

export function syncLinkHTML(text) {
  let url;try{url=new URL(text);}catch{return '';}
  if(url.origin!==location.origin || url.pathname!==location.pathname || url.searchParams.get('openFile')!=='1')return '';
  const source={origin:url.origin,projectID:url.searchParams.get('documentProject'),documentID:url.searchParams.get('document'),key:url.searchParams.get('syncBlock') || ''};
  if(!validID(source.projectID) || !validID(source.documentID) || !blockID.test(source.key))return '';
  return makeReference(source).outerHTML;
}

function findSource(root,key) {
  return [...root.querySelectorAll(sourceSelector)].find(node=>node.dataset.wordSync===key);
}

export function pasteSyncReferences(clean,page,context) {
  for(const node of clean.querySelectorAll(referenceSelector)){
    const source=reference(node);
    if(!source || !sameDocument(source,context))continue;
    const local=findSource(page,source.key);
    if(local){const copy=local.cloneNode(true);copy.removeAttribute('data-block-id');node.replaceWith(copy);}
  }
  return clean.innerHTML;
}

function copySelection(event,page,context) {
  const selection=getSelection();
  if(!event.clipboardData || !selection?.rangeCount || selection.isCollapsed)return;
  const range=selection.getRangeAt(0);
  if(!page.contains(range.commonAncestorContainer))return;
  const container=document.createElement('div');
  container.append(range.cloneContents());
  if(!container.querySelector(sourceSelector+','+referenceSelector)){
    const ancestor=range.commonAncestorContainer;
    const block=(ancestor.nodeType===1?ancestor:ancestor.parentElement)?.closest(sourceSelector);
    if(!block || !block.textContent || range.toString()!==block.textContent)return;
    container.replaceChildren(block.cloneNode(true));
  }
  if(!linkedClipboard(container,context))return;
  event.preventDefault();
  event.clipboardData.setData('text/plain',syncClipboardLink(container.innerHTML) || range.toString());
  event.clipboardData.setData('text/html',container.innerHTML);
}

function createView(node) {
  const shadow=node.attachShadow({mode:'open'}),style=document.createElement('style');
  style.textContent=':host{display:block;border-left:2px solid #7a6aff;padding:5px 10px;margin:6px 0} section{overflow-wrap:anywhere} p{margin:0} table{border-collapse:collapse} td,th{border:1px solid #dee0e3;padding:3px} img{max-width:100%} button{font:inherit;font-size:12px;border:0;background:transparent;color:#336df4;padding:2px 0;cursor:pointer}';
  const content=document.createElement('section'),edit=document.createElement('button'),link=document.createElement('a');
  content.textContent='正在读取同步块…';edit.type='button';edit.textContent='编辑同步块';edit.hidden=true;
  link.textContent='查看源文档';link.target='_blank';link.rel='noopener noreferrer';link.href=syncClipboardLink(node.outerHTML);link.hidden=true;
  link.style.cssText='margin-right:8px;color:#336df4;font-size:12px;text-decoration:none';
  shadow.append(style,content,link,edit);
  return {content,edit,link};
}

export function mountSyncReferences({page,context,sanitize,signal}) {
  const views=new WeakMap(),sources=new Map(),workspace=page.closest('.word-workspace');
  let queued=false,timer=null,dialog,editingSource;
  const path=source=>'/api/v1/projects/'+source.projectID+'/documents/'+source.documentID+'/editor';
  const contentOf=async(state,result)=>result.content ?? (result.kind==='document' && context.readSyncSource?await context.readSyncSource(state.documentID,signal):null);
  const failText=status=>[401,403,404].includes(status)?'来源不可访问或已删除':'暂时无法读取同步块';
  const currentNodes=()=>[...page.querySelectorAll(referenceSelector)];
  function editSource(state,key,sourceHTML) {
    if(!context?.saveSyncSource || !state.canEdit || !page.isContentEditable || dialog)return;
    dialog=document.createElement('dialog');editingSource={state,key};dialog.className='word-sync-edit';dialog.setAttribute('aria-label','编辑同步块');
    const panel=dialog,editor=document.createElement('div'),notice=document.createElement('div');
    editor.contentEditable='true';editor.setAttribute('role','textbox');editor.setAttribute('aria-label','同步块正文');
    editor.append(...sanitize(sourceHTML).childNodes);notice.setAttribute('role','status');
    const save=document.createElement('button'),cancel=document.createElement('button');
    save.type=cancel.type='button';save.textContent='保存到源文档';cancel.textContent='取消';cancel.onclick=()=>panel.close();
    editor.onpaste=e=>{if(!e.clipboardData)return;e.preventDefault();const html=e.clipboardData.getData('text/html');if(html)document.execCommand('insertHTML',false,sanitize(html).innerHTML);else document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));};
    let saving=false;
    panel.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
    save.onclick=async()=>{
      if(saving || !page.isContentEditable)return;
      saving=true;save.disabled=cancel.disabled=true;editor.contentEditable='false';notice.textContent='正在保存…';
      try{
        // Re-read to preserve edits to other blocks. The PUT revision guards the remaining race.
        const latest=await context.request(state.path,{cache:'no-store',signal});
        if(!latest.can_edit)throw Object.assign(new Error(),{status:403});
        const model=await contentOf(state,latest);
        const template=document.createElement('template');template.innerHTML=model?.html || '';
        const updates=[...template.content.querySelectorAll(sourceSelector)].filter(block=>block.dataset.wordSync===key);
        if(!updates.length)throw Object.assign(new Error(),{status:404});
        if(updates.some(block=>block.innerHTML!==sourceHTML))throw Object.assign(new Error(),{status:409});
        const html=sanitize(editor.innerHTML).innerHTML;
        for(const block of updates)block.innerHTML=html;
        const next={...model,html:template.innerHTML};
        delete next.polls;
        Object.assign(next,publishedPolls(template.content));
        await context.saveSyncSource(state.path,latest.revision,next,signal);
        panel.close();state.revision='';await refresh(state,true);
      }catch(error){
        if(signal.aborted || !panel.isConnected)return;
        const status=Number(error?.status);
        if([401,403,404].includes(status)){panel.close();state.revision='';void refresh(state,true);}
        else notice.textContent=status===409?'来源已被修改，请重新打开后编辑。':'未能保存，修改仍保留在此处。';
      }finally{saving=false;save.disabled=cancel.disabled=false;editor.contentEditable='true';}
    };
    panel.append(editor,notice,save,cancel);workspace.append(panel);
    panel.addEventListener('close',()=>{panel.remove();if(dialog===panel){dialog=null;editingSource=null;}},{once:true});
    panel.showModal();editor.focus();
  }
  function paint(node,state){
    let view=views.get(node);
    if(!view){view=createView(node);views.set(node,view);}
    const source=reference(node),html=state?.blocks?.get(source?.key);
    const next=html===undefined ? state?.message || '来源中没有此同步块' : html;
    const editable=html!==undefined && Boolean(state?.canEdit && page.isContentEditable && context?.saveSyncSource);
    if(view.display!==next || view.hasHTML!==(html!==undefined)){
      view.hasHTML=html!==undefined;view.display=next;
      if(html===undefined)view.content.textContent=next;
      else {view.content.replaceChildren(...sanitize(html).childNodes);for(const box of view.content.querySelectorAll('input,button'))box.disabled=true;}
    }
    view.edit.hidden=!editable;
    view.link.hidden=html===undefined;
    view.edit.onclick=editable?()=>editSource(state,source.key,html):null;
  }
  async function refresh(state,force=false) {
    if(signal.aborted || document.hidden && !force)return;
    if(state.loading){if(force)state.refreshAgain=true;return;}
    state.loading=true;
    try{
      const result=await context.request(state.path+(state.revision?'?since_revision='+encodeURIComponent(state.revision):''),{cache:'no-store',signal});
      if(signal.aborted || sources.get(state.path)!==state)return;
      state.canEdit=Boolean(result.can_edit);
      if(!result.unchanged) {
        const template=document.createElement('template');
        const model=await contentOf(state,result);
        if(signal.aborted || sources.get(state.path)!==state)return;
        template.innerHTML=result.kind==='document'?String(model?.html || ''):'';
        state.blocks=new Map();
        for(const block of template.content.querySelectorAll(sourceSelector))if(!state.blocks.has(block.dataset.wordSync))state.blocks.set(block.dataset.wordSync,block.innerHTML);
        state.revision=result.revision || '';
      }
      state.message='';
    }catch(error){
      if(signal.aborted || sources.get(state.path)!==state)return;
      state.canEdit=false;state.blocks=null;state.revision='';state.message=failText(Number(error?.status));
    }finally{
      state.loading=false;
      if(!signal.aborted && sources.get(state.path)===state){
        for(const node of state.nodes)paint(node,state);
        if(editingSource?.state===state && (!state.canEdit || !state.blocks?.has(editingSource.key)))dialog.close();
        if(state.refreshAgain){state.refreshAgain=false;state.revision='';void refresh(state,true);}
      }
    }
  }
  function sync(){
    queued=false;
    if(signal.aborted)return;
    const groups=new Map();
    for(const node of currentNodes()){
      const source=reference(node);
      if(!source || source.origin!==location.origin || !context?.request){paint(node,{message:'来源不可访问或已删除'});continue;}
      const key=path(source);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(node);
    }
    for(const key of sources.keys())if(!groups.has(key)){if(editingSource?.state===sources.get(key))dialog.close();sources.delete(key);}
    if(dialog && !page.isContentEditable)dialog.close();
    for(const [key,nodes] of groups){
      let state=sources.get(key);
      if(!state){state={path:key,documentID:reference(nodes[0]).documentID,canEdit:false,message:'正在读取同步块…'};sources.set(key,state);}
      state.nodes=nodes;for(const node of nodes)paint(node,state);
      if(!state.started){state.started=true;void refresh(state,true);}
    }
    if(sources.size && !timer)timer=setInterval(()=>{for(const state of sources.values())void refresh(state);},6000);
    if(!sources.size && timer){clearInterval(timer);timer=null;}
  }
  const containsReference=node=>node.nodeType===1 && (node.matches(referenceSelector) || node.querySelector(referenceSelector));
  const watch=new MutationObserver(records=>{
    if(queued)return;
    if(records.some(record=>record.type==='attributes' && record.target===page || [...record.addedNodes,...record.removedNodes].some(containsReference))){
      queued=true;queueMicrotask(sync);
    }
  });
  watch.observe(page,{childList:true,subtree:true,attributes:true,attributeFilter:['contenteditable']});
  page.addEventListener('copy',e=>copySelection(e,page,context),{signal});
  const refreshVisible=()=>{if(!document.hidden)for(const state of sources.values())void refresh(state);};
  window.addEventListener('focus',refreshVisible,{signal});document.addEventListener('visibilitychange',refreshVisible,{signal});
  signal.addEventListener('abort',()=>{watch.disconnect();clearInterval(timer);sources.clear();dialog?.remove();},{once:true});
  sync();
}
