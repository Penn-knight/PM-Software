export function createSheetNotes({editor,button,readOnly,author,getAddress,getNotes,setNotes}) {
  const panel=document.createElement('section');
  panel.className='sheet-note-panel';panel.hidden=true;panel.setAttribute('aria-label','单元格批注');
  panel.innerHTML=`<div class="sheet-note-head"><strong></strong><button type="button" aria-label="关闭批注">×</button></div>
    <div class="sheet-note-filters" role="tablist" aria-label="筛选评论">
      <button type="button" role="tab" data-note-filter="open" aria-selected="true">未解决</button>
      <button type="button" role="tab" data-note-filter="all" aria-selected="false">全部</button>
      <button type="button" role="tab" data-note-filter="resolved" aria-selected="false">已解决</button>
    </div>
    <ul></ul><p data-note-empty>这格还没有批注</p><button type="button" data-note-new>添加评论</button>
    <form><textarea aria-label="批注内容" placeholder="填写批注" rows="3"></textarea>
      <div class="sheet-note-draft-img" hidden><img alt="待发送图片预览"><button type="button" data-note-clear-img aria-label="移除图片">×</button></div>
      <div class="sheet-note-actions">
        <button type="button" data-note-add-img title="插入图片">插入图片</button>
        <input type="file" accept="image/*" data-note-img-input hidden>
        <button type="button" data-note-cancel>取消</button><button type="submit">保存批注</button></div></form><small role="status"></small>`;
  editor.append(panel);
  const list=panel.querySelector('ul'),form=panel.querySelector('form'),body=form.querySelector('textarea'),save=form.querySelector('[type=submit]');
  const message=panel.querySelector('[role=status]'),add=panel.querySelector('[data-note-new]');
  const filterBtns=[...panel.querySelectorAll('[data-note-filter]')];
  const emptyText=panel.querySelector('[data-note-empty]');
  const imgBtn=form.querySelector('[data-note-add-img]');
  const imgInput=form.querySelector('[data-note-img-input]');
  const imgPreviewWrap=form.querySelector('.sheet-note-draft-img');
  const imgPreview=imgPreviewWrap.querySelector('img');
  const imgClear=imgPreviewWrap.querySelector('[data-note-clear-img]');
  let address,signature,mode='new',target,editing=false,filterMode='open',draftImage='';

  function setDraftImage(dataUrl){
    draftImage=dataUrl||'';
    imgPreview.src=draftImage;
    imgPreviewWrap.hidden=!draftImage;
    save.disabled=!body.value.trim() && !draftImage;
  }
  function close(){panel.hidden=true;button.setAttribute('aria-expanded','false');editing=false;body.value='';setDraftImage('');}
  function begin(action,note) {
    mode=action;target=note;editing=true;body.value=action==='edit'?note.t:'';
    setDraftImage(action==='edit'?(note.image||''):'');
    body.placeholder=action==='reply'?'填写回复':'填写批注';save.textContent=action==='reply'?'回复评论':'保存批注';
    message.textContent='';render();body.focus();
  }
  function locate(notes,note){
    return note.id?notes.findIndex(item=>item.id===note.id):notes.findIndex(item=>item===note);
  }
  function action(label,callback) {
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=callback;return b;
  }
  function finishEditing() {
    editing=false;mode='new';target=null;body.value='';setDraftImage('');body.placeholder='填写批注';save.textContent='保存批注';render();
  }
  function mutate(note,change,allowResolved=false) {
    const live=[...(getNotes() || [])],i=locate(live,note);
    if(i===-1 || (!allowResolved && live[i].resolvedAt) || getAddress()!==address){refresh();return;}
    change(live,i);
    if(setNotes(live)!==false)finishEditing();
  }
  function render() {
    const entries=getNotes() || [];
    const active=entries.filter(entry=>!entry.resolvedAt);
    const resolved=entries.filter(entry=>Boolean(entry.resolvedAt));
    const shown=filterMode==='all'?entries:filterMode==='resolved'?resolved:active;
    signature=JSON.stringify(entries);panel.querySelector('.sheet-note-head > strong').textContent='批注 · '+address;
    for(const btn of filterBtns){
      const key=btn.dataset.noteFilter;
      btn.setAttribute('aria-selected',String(key===filterMode));
      const count=key==='all'?entries.length:key==='resolved'?resolved.length:active.length;
      const base=key==='all'?'全部':key==='resolved'?'已解决':'未解决';
      btn.textContent=count?`${base} (${count})`:base;
    }
    list.replaceChildren();
    emptyText.textContent=filterMode==='resolved'?'暂无已解决的批注':'这格还没有批注';
    emptyText.hidden=shown.length>0;
    for(const note of shown) {
      const row=document.createElement('li'),head=document.createElement('div');head.className='sheet-note-head';
      if(note.resolvedAt)row.classList.add('is-resolved');
      const name=document.createElement('strong');name.textContent=note.a || '批注';head.append(name);
      if(!readOnly){
        if(note.resolvedAt){
          head.append(
            action('重新打开',()=>mutate(note,(items,i)=>{const next={...items[i]};delete next.resolvedAt;items[i]=next;},true)),
            action('删除',()=>mutate(note,(items,i)=>items.splice(i,1),true))
          );
        }else{
          head.append(action('回复',()=>begin('reply',note)),action('编辑',()=>begin('edit',note)),
            action('解决',()=>mutate(note,(items,i)=>{items[i]={...items[i],id:items[i].id||newId(),resolvedAt:new Date().toISOString()};})),
            action('删除',()=>mutate(note,(items,i)=>items.splice(i,1))));
        }
      }
      row.append(head);appendText(row,note);
      for(const reply of note.replies||[])appendReply(row,reply);
      list.append(row);
    }
    add.hidden=readOnly || editing || !active.length;
    form.hidden=readOnly || (!editing && active.length>0);save.disabled=!body.value.trim() && !draftImage;
  }
  function refresh() {
    if(panel.hidden)return;
    if(getAddress()!==address){close();return;}
    if(signature!==JSON.stringify(getNotes()||[]))render();
  }
  for(const btn of filterBtns){
    btn.onclick=()=>{filterMode=btn.dataset.noteFilter;render();};
  }
  imgBtn.onclick=()=>{if(!readOnly)imgInput.click();};
  imgClear.onclick=()=>setDraftImage('');
  imgInput.onchange=()=>{
    const file=imgInput.files?.[0];imgInput.value='';
    if(!file)return;
    if(file.size>4*1024*1024){message.textContent='评论图片请控制在 4 MB 以内';return;}
    const reader=new FileReader();
    reader.onload=()=>{
      const raw=typeof reader.result==='string'?reader.result:'';
      if(!raw.startsWith('data:image/'))return;
      const img=new Image();
      img.onload=()=>{
        const maxDim=560;
        let out=raw;
        if((img.naturalWidth>maxDim||img.naturalHeight>maxDim)&&!raw.startsWith('data:image/svg')){
          const ratio=Math.min(maxDim/img.naturalWidth,maxDim/img.naturalHeight);
          const canvas=document.createElement('canvas');
          canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));
          canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
          canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
          out=canvas.toDataURL('image/jpeg',0.86);
        }
        message.textContent='';
        setDraftImage(out);
      };
      img.src=raw;
    };
    reader.readAsDataURL(file);
  };
  button.setAttribute('aria-expanded','false');button.onclick=()=>{
    if(!panel.hidden){close();return;}
    address=getAddress();mode='new';target=null;editing=false;filterMode='open';body.value='';setDraftImage('');message.textContent='';
    body.placeholder='填写批注';save.textContent='保存批注';panel.hidden=false;
    button.setAttribute('aria-expanded','true');render();
    panel.style.top=(button.getBoundingClientRect().bottom-editor.getBoundingClientRect().top+4)+'px';
    (form.hidden?panel.querySelector('[aria-label="关闭批注"]'):body).focus();
  };
  function dismiss(){close();button.focus({preventScroll:true});}
  add.onclick=()=>begin('new',null);panel.querySelector('[aria-label="关闭批注"]').onclick=dismiss;
  panel.querySelector('[data-note-cancel]').onclick=dismiss;body.oninput=()=>{save.disabled=!body.value.trim() && !draftImage;};
  panel.onkeydown=event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismiss();}
    if((event.ctrlKey||event.metaKey)&&event.key==='Enter'&&!form.hidden){event.preventDefault();form.requestSubmit();}
  };
  form.onsubmit=event=>{
    event.preventDefault();
    if(readOnly || (!body.value.trim() && !draftImage) || address!==getAddress())return;
    const entries=[...(getNotes()||[])],index=target?locate(entries,target):-1;
    if(mode!=='new'&&(index<0 || entries[index].resolvedAt || (mode==='edit' && entries[index].t!==target.t))){
      message.textContent='评论已变更，请复制草稿后重新打开。';return;
    }
    const now=new Date().toISOString(),t=body.value.trim();
    const imgPatch=draftImage?{image:draftImage}:{};
    if(mode==='new')entries.push({id:newId(),a:author||'项目成员',t,createdAt:now,...imgPatch});
    else {
      const existing=entries[index];
      if(mode==='reply')entries[index]={...existing,id:existing.id||newId(),replies:[...(existing.replies||[]),{a:author||'项目成员',t,createdAt:now,...imgPatch}]};
      else {
        const updated={...existing,id:existing.id||newId(),t};
        if(draftImage)updated.image=draftImage;else delete updated.image;
        delete updated.r;delete updated.h;entries[index]=updated;
      }
    }
    if(setNotes(entries)===false)return;
    finishEditing();
  };
  return {refresh,close,destroy:()=>{button.onclick=null;panel.remove();}};
}
function newId(){
  return Array.from(crypto.getRandomValues(new Uint32Array(4)),part=>part.toString(16).padStart(8,'0')).join('');
}
function appendText(row,entry){
  if(entry.createdAt){
    const time=document.createElement('time');time.dateTime=entry.createdAt;time.textContent=new Date(entry.createdAt).toLocaleString();row.append(time);
  }
  if(entry.t){
    const text=document.createElement('p');text.textContent=entry.t;row.append(text);
  }
  if(entry.image?.startsWith('data:image/')){
    const img=document.createElement('img');img.className='sheet-note-image';img.src=entry.image;img.alt='评论附带图片';row.append(img);
  }
}
export function appendReply(row,reply){
  const item=document.createElement('div');item.className='sheet-note-reply';
  const name=document.createElement('strong');name.textContent=reply.a||'项目成员';
  item.append(name);appendText(item,reply);row.append(item);
}
