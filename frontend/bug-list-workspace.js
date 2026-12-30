import {taskGroupStatusOptions,groupStatusMeaning,groupHeadingLabel} from './task-group-status.js?v=6';
import {openTaskGroupCreate} from './task-group-create.js?v=3';
import {setupBugGroupActions} from './bug-group-actions.js?v=5';
import {openMacConfirm} from './mac-dialog.js?v=4';
import {pendingListRow} from './list-create-preview.js?v=1';

export function bugGroupOptions(bug, groups) {
  const listID = Number(bug?.bug_list_id);
  if (!listID) return [];
  const projectID = Number(bug.project_id);
  const choices = groups
    .filter(group => Number(group.project_id) === projectID && Number(group.bug_list_id) === listID)
    .map(group => ({id: group.id, name: group.name, project_id: projectID, task_list_id: listID}));
  return taskGroupStatusOptions({project_id: projectID, task_list_id: listID}, choices);
}
export function bugGroupOption(bug, groups) {
  const listID = Number(bug?.bug_list_id);
  if (!listID) return;
  const projectID = Number(bug.project_id);
  const id = String(bug.bug_group_id);
  const group = groups.find(candidate => String(candidate.id) === id
    && Number(candidate.project_id) === projectID && Number(candidate.bug_list_id) === listID);
  if (group) return bugGroupOptions(bug, [group])[0];
}

export function setupBugListWorkspace({context,api,escapeHTML:esc,select,changed,toast,refresh,requestProject,created}) {
  const root=document.getElementById('bugListItems'), inputRow=document.getElementById('bugListCreateRow'), input=document.getElementById('bugListCreateInput'), feedback=document.getElementById('bugListCreateFeedback');
  let editing=null,busy=false,scope='',parentID=0,formRequest=0;
  let pendingCreate = null;
  const collapsed=new Set(),collapsedGroups=new Set();
  const identity=()=>{const c=context();return `${c.userID}/${c.projectID}`;};
  const current=c=>identity()===`${c.userID}/${c.projectID}`;
  const canDelete=(c,item)=>c.canDelete && Number(item.owner_id||item.created_by)===Number(c.userID);
  const groups=()=>context().groups.filter(g=>Number(g.bug_list_id)===Number(context().listID));
  const groupActions=setupBugGroupActions({context:()=>{const c=context();return {...c,editable:c.canCreateItem};},api,toast,updated:next=>changed({groups:next})});
  function error(message=''){feedback.textContent=message;feedback.hidden=!message;}
  function closeInput(){editing=null;parentID=0;inputRow.hidden=true;input.value='';error();}
  function openInput(parent=0,item=null){if(busy||pendingCreate||!context().canCreate)return;closeMenus();editing=item;parentID=parent;input.value=item?.name||'';input.placeholder=item?'清单名称':parent?'子清单名称':'缺陷清单名称';inputRow.hidden=false;const row=root.querySelector(`[data-bug-list-row-id="${item?.id||parent}"]`);if(row){collapsed.delete(parent);row.after(inputRow);}else root.before(inputRow);input.focus();}
  async function saveInput(){if(busy||pendingCreate||inputRow.hidden)return;if(!context().canCreate){closeInput();return;}const name=input.value.trim();if(!name){closeInput();return;}const c=context(),item=editing;
    if (!item) {
      const draft = {id: -1, name, parent_id: parentID};
      pendingCreate = draft;
      closeInput();
      render();
      try {
        const result = await api(`/api/v1/projects/${c.projectID}/bug-lists`, {method:'POST',body:{name,parent_id:draft.parent_id}});
        if (!current(c) || pendingCreate !== draft) return;
        pendingCreate = null;
        created(result.bug_list);
      } catch (e) {
        if (!current(c) || pendingCreate !== draft) return;
        pendingCreate = null;
        render();
        openInput(draft.parent_id);
        input.value = name;
        error(e.message || '清单保存失败');
      }
      return;
    }
    busy=true;input.disabled=true;error();
    try{await api(`/api/v1/projects/${c.projectID}/bug-lists/${item.id}`,{method:'PATCH',body:{name}});if(current(c)){closeInput();await refresh();}}
    catch(e){if(current(c)){error(e.message||'清单保存失败');input.focus();}}
    finally{busy=false;input.disabled=false;}
  }
  input.addEventListener('keydown',e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();void saveInput();}if(e.key==='Escape'){e.preventDefault();closeInput();}});
  input.addEventListener('blur',()=>{void saveInput();});
  const addButton = document.getElementById('bugListAddButton');
  function syncAddButton(c = context()) {
    addButton.hidden = c.projectID ? !c.canCreate : !c.userID;
  }
  addButton.onclick = () => {
    if (!context().projectID) return requestProject();
    openInput();
  };
  function closeMenus(){root.querySelectorAll('[role="menu"]').forEach(e=>e.hidden=true);root.querySelectorAll('[data-bug-list-more]').forEach(e=>e.setAttribute('aria-expanded','false'));}
  document.addEventListener('click',e=>{if(!root.contains(e.target))closeMenus();});
  root.addEventListener('click',async e=>{
    const button=e.target.closest('button');if(!button||busy)return;
    const c=context(),id=Number(button.dataset.bugListId||button.dataset.bugListToggle||button.dataset.bugListMore||button.dataset.bugListAdd||button.dataset.bugListRename||button.dataset.bugListDelete),item=c.lists.find(l=>Number(l.id)===id);
    if(!item)return;
    if(!c.canCreate && !(canDelete(c,item) && (button.hasAttribute('data-bug-list-delete') || button.hasAttribute('data-bug-list-more'))) && !button.hasAttribute("data-bug-list-id") && !button.hasAttribute("data-bug-list-toggle"))return;
    if (button.hasAttribute('data-bug-list-more')) {
      const menu = button.parentElement.querySelector('[role="menu"]');
      const open = menu.hidden;
      closeMenus();
      menu.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (open) menu.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    if(button.hasAttribute('data-bug-list-add')){collapsed.delete(id);render();openInput(id);return;}
    if(button.hasAttribute('data-bug-list-rename')){openInput(0,item);return;}
    if(button.hasAttribute('data-bug-list-delete')){
      closeMenus();
      if(!(await openMacConfirm({title:`删除缺陷清单“${item.name}”`,message:`清单内所有缺陷将一并删除，不再出现在缺陷管理、工作台和报表中。\n子清单及其缺陷会保留，并自动上移一级。`,confirmText:'确认删除',tone:'danger'})))return;
      busy=true;try{await api(`/api/v1/projects/${c.projectID}/bug-lists/${id}`,{method:'DELETE'});if(current(c)){if(Number(c.listID)===id)select(0);await refresh();toast('清单及清单内缺陷已删除');}}catch(e){toast(e.message,true);}finally{busy=false;}return;
    }
    if(button.hasAttribute('data-bug-list-toggle')||(!Number(item.parent_id)&&!c.groups.some(g=>Number(g.bug_list_id)===id))){collapsed.has(id)?collapsed.delete(id):collapsed.add(id);render();return;}
    select(id);render();
  });
  function render(){
    const c=context();if(scope!==identity()){scope=identity();collapsed.clear();collapsedGroups.clear();pendingCreate=null;closeInput();}
    syncAddButton(c);
    if(!c.canCreate)closeInput();
    if(root.contains(inputRow))root.before(inputRow);
    const ids=new Set(c.lists.map(l=>Number(l.id))),children=new Map(),visited=new Set();
    const lists = pendingCreate && c.canCreate ? [...c.lists, pendingCreate] : c.lists;
    for(const l of lists){const parent=ids.has(Number(l.parent_id))?Number(l.parent_id):0;if(!children.has(parent))children.set(parent,[]);children.get(parent).push(l);}
    function row(l,depth){const id=Number(l.id);if(visited.has(id))return '';visited.add(id);const parent=!Number(l.parent_id)&&!c.groups.some(g=>Number(g.bug_list_id)===id),hasChildren=children.has(id),active=Number(c.listID)===id;
      if (l === pendingCreate) return pendingListRow(l, depth, esc);
      return `<div class="task-list-item ${parent?'task-list-parent':'task-list-child'}" data-bug-list-row-id="${id}" style="--task-list-indent:${depth*16}px">
      ${parent||hasChildren?`<button type="button" class="task-list-toggle" data-bug-list-toggle="${id}" aria-label="展开或收起${esc(l.name)}" aria-expanded="${!collapsed.has(id)}"><svg class="ui-tree-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3 11 8 5.5 13Z"/></svg></button>`:''}
      <button type="button" class="menu-item task-tree-item${active?' active':''}" data-bug-list-id="${id}" aria-current="${active?'page':'false'}">${parent?'':'<svg class="task-list-child-icon" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.2 17H5.3a1.8 1.8 0 0 1-1.8-1.8V4.8A1.8 1.8 0 0 1 5.3 3h7.4a1.8 1.8 0 0 1 1.8 1.8v4.8" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.4 6.2h3.2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/><path d="m9.2 13.6 2.4 2.4 5.2-5.2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>'}<span class="task-list-label">${esc(l.name)}</span></button>
      ${c.canCreate||canDelete(c,l)?`<div class="task-list-more"><button type="button" class="task-list-more-button" data-bug-list-more="${id}" aria-label="更多" aria-haspopup="menu" aria-expanded="false"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="13" cy="8" r="1"/></svg></button>${c.canCreate&&parent?`<button type="button" class="task-list-more-button task-list-add-button" data-bug-list-add="${id}" aria-label="新建子清单"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3v14M3 10h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`:''}<div class="task-list-more-menu" role="menu" hidden>${c.canCreate?`<button type="button" role="menuitem" data-bug-list-rename="${id}">重命名</button>`:''}${canDelete(c,l)?`<button type="button" role="menuitem" data-bug-list-delete="${id}">删除清单</button>`:''}</div></div>`:''}</div>${collapsed.has(id)?'':(children.get(id)||[]).map(child=>row(child,depth+1)).join('')}`;
    }
    root.innerHTML=(children.get(0)||[]).map(l=>row(l,0)).join('');
  }
  function rows(bugs,colspan,renderBug){
    const c=context();if(!c.listID||c.groupMode!=="custom-group")return null;
    const listGroups=groups(),known=new Set(listGroups.map(g=>Number(g.id))),unassigned=bugs.filter(b=>!known.has(Number(b.bug_group_id)));
    const all=[...listGroups,...(unassigned.length?[{id:0,name:'未分组'}]:[])];
    return all.map(g=>{const items=Number(g.id)?bugs.filter(b=>Number(b.bug_group_id)===Number(g.id)):unassigned,closed=collapsedGroups.has(Number(g.id)),controls=groupActions.controls(g);
      return `<tr class="task-group-heading-row" data-bug-group-heading="${g.id}"><th colspan="${colspan}"><div class="task-custom-group-heading">${controls.handle}<button type="button" class="task-custom-group-toggle" data-bug-group-toggle="${g.id}" aria-expanded="${!closed}"><svg class="ui-tree-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3 11 8 5.5 13Z"/></svg><span>${esc(groupHeadingLabel(g.name))}</span><span class="task-custom-group-count">${items.length}</span></button>${controls.actions}</div></th></tr>${closed?'':items.map(renderBug).join('')}`;
    }).join('')+(c.canGroup?`<tr class="task-custom-group-create-row"><td colspan="${colspan}"><button type="button" class="task-group-footer-create" data-bug-group-create><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg><span>新建分组</span></button></td></tr>`:'');
  }
  document.getElementById('bugRows').addEventListener('click',e=>{
    const toggle=e.target.closest('[data-bug-group-toggle]');if(toggle){const id=Number(toggle.dataset.bugGroupToggle);collapsedGroups.has(id)?collapsedGroups.delete(id):collapsedGroups.add(id);changed({});return;}
    const button=e.target.closest('[data-bug-group-create]');
    if(button&&context().canGroup){
      const c=context();
      openTaskGroupCreate({trigger:button,canEdit:()=>current(c)&&context().canGroup,onSave:async name=>{
        if(Number(context().listID)!==Number(c.listID))throw Error('清单已切换，请重新创建分组');
        await api(`/api/v1/projects/${c.projectID}/bug-groups`,{method:'POST',body:{name,bug_list_id:c.listID}});
        if(current(c))await refresh();
      }});
    }
  });
  function reveal(bug){collapsedGroups.delete(Number(bug?.bug_group_id));}
  async function prepareCreate(form,projectID,groupID=0){
    const request=++formRequest,c=context();let lists=c.lists,allGroups=c.groups;
    let holder=form.querySelector('[data-bug-list-fields]');if(!holder){holder=document.createElement('div');holder.dataset.bugListFields='';holder.hidden=true;form.prepend(holder);}
    holder.innerHTML='<input type="hidden" name="bug_list_id" value=""><input type="hidden" name="bug_group_id" value="0">';
    try {
      if(Number(projectID)!==Number(c.projectID)||!c.loaded){const [l,g]=await Promise.all([api(`/api/v1/projects/${projectID}/bug-lists`),api(`/api/v1/projects/${projectID}/bug-groups`)]);lists=l.bug_lists||[];allGroups=g.bug_groups||[];}
      if(request!==formRequest||Number(form.elements.project_id.value)!==Number(projectID))return;
      const child=lists.find(l=>Number(l.parent_id)>0&&!l.navigation_only&&Number(l.id)===Number(c.listID)&&Number(l.project_id)===Number(c.projectID)&&Number(projectID)===Number(c.projectID));
      const list=form.elements.bug_list_id,group=form.elements.bug_group_id;
      list.value=child?String(child.id):'';
      const options=child?allGroups.filter(g=>Number(g.bug_list_id)===Number(child.id)&&Number(g.project_id)===Number(projectID)):[];
      const selected=options.find(g=>Number(g.id)===Number(groupID))||options.find(g=>groupStatusMeaning(g.name)==='new')||options[0];
      group.value=String(selected?.id||0);
    }catch(e){if(request===formRequest)toast(e.message||'清单加载失败，请重新打开',true);}
  }
  return {render,rows,reveal,prepareCreate,syncAddButton,syncGroupPermissions:groupActions.syncPermissions,reset:()=>{scope='';formRequest++;closeInput();groupActions.close();}};
}
