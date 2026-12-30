import {openTaskGroupCreate} from './task-group-create.js?v=3';

const dots='<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="13" cy="8" r="1"/></svg>';
const grip='<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">'+[4,8,12].map(y=>`<circle cx="6" cy="${y}" r="1"/><circle cx="10" cy="${y}" r="1"/>`).join('')+'</svg>';

export function setupTaskGroupActions({context,api,updated,toast}) {
 let menu=null,drag=null,busy=false;
 const current=c=>{const now=context();return now.userID===c.userID&&Number(now.projectID)===Number(c.projectID)&&Number(now.listID)===Number(c.listID)};
 const canAct=c=>context().editable&&current(c);
 function syncPermissions(){
  if(context().editable)return;
  if(drag)finishDrag();
  close();
 }
 function close(){
  if(!menu)return;
  menu.remove();menu=null;
  document.querySelectorAll('[data-task-group-more][aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false'));
 }
 function clearDropTarget(){document.querySelectorAll('.task-group-drop-target').forEach(el=>el.classList.remove('task-group-drop-target'))}
 function finishDrag(){const saved=drag;drag=null;clearDropTarget();if(saved?.handle===document.activeElement)saved.handle.blur();return saved}
 function taskCount(g){return Math.max(Number(g?.task_count)||0,context().tasks.filter(t=>Number(t.task_group_id)===Number(g?.id)).length)}
 function group(id){return context().groups.find(g=>Number(g.id)===Number(id))}
 function controls(g){
  if(!context().editable)return {handle:'',actions:''};
  return {handle:g.id?`<button type="button" class="task-group-hover-control task-group-drag" draggable="true" data-task-group-drag="${g.id}" aria-label="拖动分组排序" title="拖动改变顺序；Alt + 上下方向键调整">${grip}</button>`:'<span class="task-group-drag-space"></span>',
   actions:g.id?`<span class="task-group-inline-actions"><button type="button" class="task-group-hover-control" data-task-group-more="${g.id}" aria-label="分组更多操作" title="更多" aria-haspopup="menu" aria-expanded="false">${dots}</button></span>`:''};
 }
 async function reorder(ids,c){if(busy||!canAct(c))return;busy=true;close();try{const result=await api(`/api/v1/projects/${c.projectID}/task-groups/order`,{method:'PUT',body:{task_list_id:c.listID,ids}});if(current(c))updated(result.task_groups)}catch(e){toast(e.message||'排序保存失败，请重试',true)}finally{busy=false}}
 document.addEventListener('click',event=>{
  const button=event.target.closest('[data-task-group-more]');
  if(!button){if(!menu?.contains(event.target))close();return}
  const already=button.getAttribute('aria-expanded')==='true';close();if(already||busy)return;
  const c=context(),g=group(button.dataset.taskGroupMore);if(!c.editable||!g)return;
  button.setAttribute('aria-expanded','true');menu=document.createElement('div');menu.className='task-group-more-menu';menu.setAttribute('role','menu');
  menu.innerHTML=`<button type="button" role="menuitem" data-rename>重命名</button><button type="button" role="menuitem" data-delete ${taskCount(g)?'disabled title="分组内有任务，无法删除"':''}>删除分组</button>`;
  document.body.append(menu);const rect=button.getBoundingClientRect();menu.style.left=`${Math.max(8,Math.min(rect.left,innerWidth-152))}px`;menu.style.top=`${Math.min(rect.bottom+4,innerHeight-menu.offsetHeight-8)}px`;
  menu.querySelector('[data-rename]').onclick=()=>{close();if(!canAct(c))return;openTaskGroupCreate({trigger:button,canEdit:()=>canAct(c),rename:true,name:g.name,onSave:async name=>{
   if(!current(c))throw Error('清单已切换，请重新操作');const result=await api(`/api/v1/projects/${c.projectID}/task-groups/${g.id}`,{method:'PATCH',body:{name}});if(current(c))updated(context().groups.map(item=>Number(item.id)===Number(g.id)?result.task_group:item));
  }})};
  menu.querySelector('[data-delete]').onclick=async()=>{if(busy||!canAct(c))return;busy=true;close();try{await api(`/api/v1/projects/${c.projectID}/task-groups/${g.id}`,{method:'DELETE'});if(current(c))updated(context().groups.filter(item=>Number(item.id)!==Number(g.id)))}catch(e){toast(e.message||'删除失败，请刷新后重试',true)}finally{busy=false}};
  menu.querySelector('button').focus();
 });
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&menu){const button=document.querySelector('[data-task-group-more][aria-expanded="true"]');close();button?.focus()}
  const handle=event.target.closest('[data-task-group-drag]');if(!handle||!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();const c=context(),ids=c.groups.filter(g=>Number(g.task_list_id)===Number(c.listID)).map(g=>Number(g.id)),i=ids.indexOf(Number(handle.dataset.taskGroupDrag)),j=i+(event.key==='ArrowUp'?-1:1);if(i<0||j<0||j>=ids.length)return;[ids[i],ids[j]]=[ids[j],ids[i]];void reorder(ids,c);
 });
 document.addEventListener('dragstart',event=>{const handle=event.target.closest('[data-task-group-drag]');if(!handle)return;const c=context();if(busy||!c.editable){event.preventDefault();return;}close();drag={id:Number(handle.dataset.taskGroupDrag),context:c,handle};event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',String(drag.id));});
 document.addEventListener('dragover',event=>{if(!drag)return;clearDropTarget();const row=event.target.closest('[data-task-group-heading]');if(!row||!canAct(drag.context)||Number(row.dataset.taskGroupHeading)===0||Number(row.dataset.taskGroupHeading)===drag.id)return;event.preventDefault();event.dataTransfer.dropEffect='move';row.classList.add('task-group-drop-target');});
 document.addEventListener('drop',event=>{if(!drag)return;const saved=finishDrag(),row=event.target.closest('[data-task-group-heading]');if(!row||!canAct(saved.context))return;event.preventDefault();const target=Number(row.dataset.taskGroupHeading);if(!target||target===saved.id)return;
  const ids=context().groups.filter(g=>Number(g.task_list_id)===Number(saved.context.listID)).map(g=>Number(g.id)).filter(id=>id!==saved.id),index=ids.indexOf(target);if(index<0)return;const rect=row.getBoundingClientRect();ids.splice(index+(event.clientY>rect.top+rect.height/2?1:0),0,saved.id);void reorder(ids,saved.context);
 });
 document.addEventListener('dragend',finishDrag);
 window.addEventListener('resize',close);document.addEventListener('scroll',close,true);
 return {controls,close,syncPermissions};
}
