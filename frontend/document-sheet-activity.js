import {appendReply} from './document-sheet-notes.js?v=4';

const mentions = text => [...String(text||'').matchAll(/(?:^|[^A-Za-z0-9_.@-])@(?:\[([^\]\n]+)\]|([\p{L}\p{N}_·-]+))/gu)].map(m=>m[1]||m[2]);

export function showSheetActivity({editor,type,getModel,readOnly,locate,reopen,returnFocus}) {
  editor.querySelector('.sheet-activity-panel')?.remove();
  const history=type==='comments',panel=document.createElement('aside');
  panel.className='sheet-activity-panel';const title=history?'历史评论':'提及的人';
  panel.setAttribute('aria-label',title);
  panel.innerHTML='<header><h2></h2><button type="button" aria-label="关闭">×</button></header><div class="sheet-activity-entries"></div>';
  panel.querySelector('h2').textContent=title;
  const rows=panel.querySelector('.sheet-activity-entries');
  function close(){panel.remove();returnFocus?.();}
  const button=(label,click)=>{
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=click;return b;
  };
  const location=(sheet,id,key)=>button(sheet.name+'!'+key,()=>{
    if(editor.clientWidth<720)panel.remove();
    locate(id,key);
  });
  function render(){
    if(!panel.isConnected)return;
    const model=getModel(),threads=[],people=new Map();
    const collect=(text,sheet,id,key)=>{
      for(const name of mentions(text)){
        if(!people.has(name))people.set(name,new Map());
        people.get(name).set(id+':'+key,{sheet,id,key});
      }
    };
    for(const id of model.order){
      const sheet=model.sheets[id];
      if(sheet.hidden)continue;
      for(const [key,cell] of Object.entries(sheet.cells)){
        if(!history && typeof cell.v==='string')collect(cell.v,sheet,id,key);
        for(const note of cell.c||[]){
          if(history){if(note.resolvedAt)threads.push({sheet,id,key,note});}
          else {collect(note.t,sheet,id,key);for(const reply of note.replies||[])collect(reply.t,sheet,id,key);}
        }
      }
    }
    rows.replaceChildren();
    if(history){
      threads.sort((a,b)=>String(b.note.resolvedAt).localeCompare(String(a.note.resolvedAt)));
      for(const {sheet,id,key,note} of threads){
        const thread=document.createElement('article'),head=document.createElement('div'),name=document.createElement('strong');
        name.textContent=note.a||'项目成员';head.className='sheet-activity-head';head.append(name,location(sheet,id,key));
        if(note.createdAt){
          const created=document.createElement('time');created.dateTime=note.createdAt;
          created.textContent=new Date(note.createdAt).toLocaleString();head.insertBefore(created,head.lastChild);
        }
        const time=document.createElement('time');time.dateTime=note.resolvedAt;
        time.textContent='已解决 · '+new Date(note.resolvedAt).toLocaleString();
        const text=document.createElement('p');text.textContent=note.t||'';thread.append(head,time,text);
        for(const reply of note.replies||[])appendReply(thread,reply);
        if(!readOnly)thread.append(button('重新打开',()=>{reopen(id,key,note.id);render();}));
        rows.append(thread);
      }
    }else {
      for(const [name,places] of people){
        const article=document.createElement('article'),nameTag=document.createElement('strong');
        nameTag.textContent='@'+name;article.append(nameTag);
        for(const {sheet,id,key} of places.values())article.append(location(sheet,id,key));
        rows.append(article);
      }
    }
    if(!rows.childElementCount)rows.textContent=history?'暂无已解决的评论':'暂无提及的人';
  }
  panel.querySelector('header button').onclick=close;
  panel.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}};
  editor.append(panel);render();panel.querySelector('header button').focus({preventScroll:true});
  return render;
}
