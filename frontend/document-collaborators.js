import {copyShareLink} from './work-item-share.js?v=2';
import {applyMemberAvatarColor} from './member-avatar.js?v=2';
import {openMacConfirm} from './mac-dialog.js?v=2';
import {mountShareAccess} from './document-share-access.js?v=1';
import {
  collaboratorRoleNames,
  computeCollaboratorMenuPosition,
  createCollaboratorChevronIcon,
  mountCollaboratorList,
  populateRoleMenuSection,
} from './document-collaborator-list.js?v=3';
import {hasMemberAccess,invitedMembers} from './document-collaborator-preview.js';

const memberName = member => member.display_name || member.username || '项目成员';
const errorText = (error, fallback) => /[\u3400-\u9fff]/.test(error?.message) ? error.message : fallback;

// Short-lived per-account directory cache so reopening share/contact picker is instant.
const DIRECTORY_CACHE_TTL_MS = 60_000;
const memberDirectoryCache = new Map();

function directoryCacheKey(path) {
  let scope = '';
  try {
    const rawUser = globalThis.localStorage?.getItem('user');
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      scope = String(parsed?.id || parsed?.username || '');
    }
  } catch {}
  return `${scope}:${path}`;
}

function readDirectoryCache(path) {
  const entry = memberDirectoryCache.get(directoryCacheKey(path));
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > DIRECTORY_CACHE_TTL_MS) {
    memberDirectoryCache.delete(directoryCacheKey(path));
    return null;
  }
  return entry.data;
}

function writeDirectoryCache(path, data) {
  if (memberDirectoryCache.size > 40) {
    const oldest = memberDirectoryCache.keys().next().value;
    if (oldest) memberDirectoryCache.delete(oldest);
  }
  memberDirectoryCache.set(directoryCacheKey(path), { data, updatedAt: Date.now() });
}

function clearDirectoryCache(path) {
  memberDirectoryCache.delete(directoryCacheKey(path));
}

function memberAvatar(member) {
  const avatar=document.createElement('span');
  avatar.className='share-person-avatar';
  avatar.setAttribute('aria-hidden','true');
  avatar.textContent=Array.from(memberName(member))[0];applyMemberAvatarColor(avatar,member);
  if(member.avatar_url) {
    const img=document.createElement('img');
    img.alt='';img.decoding='async';img.loading='lazy';img.src=member.avatar_url;img.onerror=()=>img.remove();avatar.append(img);
  }
  return avatar;
}

function memberIdentity(member) {
  const identity=document.createElement('span'),name=document.createElement('span');
  identity.className='share-person';name.textContent=memberName(member);
  identity.append(memberAvatar(member),name);
  return identity;
}

function chooseShareContacts({members: initialMembers, ready: initialReady, selected, trigger, signal, confirm, onRetry}) {
  if(signal.aborted)return null;
  const dialog=document.createElement('dialog');
  dialog.className='document-contact-picker';
  dialog.setAttribute('aria-labelledby','documentContactsTitle');
  dialog.innerHTML=`<header><h2 id="documentContactsTitle">选择联系人</h2>
    <button type="button" data-dismiss aria-label="关闭">×</button></header>
    <div class="share-directory-columns">
      <div class="share-directory-browse">
        <input class="share-directory-search" type="search" aria-label="搜索成员" placeholder="搜索成员" autofocus>
        <div class="share-directory-caption">项目成员</div>
        <div class="share-directory-list" data-directory-results></div></div>
      <div class="share-directory-selection"><div data-total aria-live="polite"></div>
        <div class="share-directory-list" data-directory-chosen></div></div>
    </div><footer><button type="button" data-cancel>取消</button><button type="button" data-confirm>确认</button></footer>`;
  const find=name=>dialog.querySelector('[data-'+name+']');
  const search=dialog.querySelector('input');
  const draft=new Set(selected);
  let members=initialMembers || [];
  let ready=Boolean(initialReady);
  let loadError='';

  function renderChosen() {
    find('total').textContent='已选：'+draft.size+' 个';
    find('confirm').disabled=!ready || (!draft.size && !selected.size);
    find('directory-chosen').replaceChildren(...members.filter(member=>draft.has(member.id)).map(member=>{
      const row=document.createElement('div'),remove=document.createElement('button');
      row.className='share-directory-person';remove.type='button';remove.textContent='×';
      remove.setAttribute('aria-label','取消选择'+memberName(member));
      remove.onclick=()=>{draft.delete(member.id);renderChosen();renderDirectory();};
      row.append(memberIdentity(member),remove);return row;
    }));
  }
  function renderDirectory() {
    const query=search.value.trim().toLocaleLowerCase();
    const results=find('directory-results');
    results.replaceChildren();
    if(!ready){
      const empty=document.createElement('div');
      empty.className='share-directory-status';
      empty.textContent=loadError || '正在加载项目成员…';
      results.append(empty);
      if(loadError && typeof onRetry==='function'){
        const retry=document.createElement('button');
        retry.type='button';retry.className='share-directory-retry';retry.textContent='重新加载';
        retry.onclick=()=>{loadError='';renderDirectory();onRetry();};
        results.append(retry);
      }
      return;
    }
    const available=members.filter(member=>(memberName(member)+' '+(member.username||'')).toLocaleLowerCase().includes(query));
    const fragment=document.createDocumentFragment();
    for(const member of available){
      const row=document.createElement('label'),box=document.createElement('input');
      row.className='share-directory-person';box.type='checkbox';
      const existing=hasMemberAccess(member);
      box.disabled=!member.can_invite || existing;
      box.checked=existing || draft.has(member.id);
      box.onchange=()=>{if(box.checked)draft.add(member.id);else draft.delete(member.id);renderChosen();};
      row.append(box,memberIdentity(member));fragment.append(row);
    }
    results.append(fragment);
    if(!results.childElementCount){
      const empty=document.createElement('div');
      empty.className='share-directory-status';
      empty.textContent=query?'未找到匹配的成员':'暂无项目成员';
      results.append(empty);
    }
  }
  search.oninput=renderDirectory;
  function close(){
    if(dialog.open)dialog.close();
    signal.removeEventListener('abort',close);
    dialog.remove();
    if(trigger?.isConnected)trigger.focus({preventScroll:true});
  }
  find('dismiss').onclick=find('cancel').onclick=close;
  find('confirm').onclick=()=>{close();confirm(draft);};
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  signal.addEventListener('abort',close,{once:true});
  document.body.append(dialog);renderDirectory();renderChosen();dialog.showModal();
  return {
    get open(){return dialog.open;},
    update(nextMembers, nextReady, nextError=''){
      if(!dialog.isConnected)return;
      members=nextMembers || [];
      ready=Boolean(nextReady);
      loadError=nextError;
      renderDirectory();
      renderChosen();
    },
    close,
  };
}

export function openDocumentCollaborators({path,linkPath,request,trigger,signal,canManage=true,shareURL='',initialView='share',isFolder=false,paragraph=false,collaboratorPreview,onOwnerChanged}) {
  if(signal?.aborted)return;
  const own=new AbortController();
  const dialog=document.createElement('dialog');
  const shareTrigger=trigger?.getAttribute('aria-haspopup')==='dialog' ? trigger : null;
  dialog.className='document-collaborators';dialog.setAttribute('aria-labelledby','documentShareTitle');
  dialog.innerHTML=`<header class="document-share-heading">
    <button type="button" data-back aria-label="返回分享">‹</button><h2 id="documentShareTitle" tabindex="-1">分享文档</h2>
    <button type="button" data-settings><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m9 4 .8-2h4.4l.8 2 2 .9 2.1-.3 2.1 3.7-1.4 1.6.2 2.1-.2 2.1 1.4 1.6-2.1 3.7-2.1-.3-2 .9-.8 2H9.8L9 20l-2-.9-2.1.3-2.1-3.7 1.4-1.6L4 12l.2-2.1-1.4-1.6 2.1-3.7 2.1.3Z"/><circle cx="12" cy="12" r="3.3"/></svg>权限设置</button>
    <button type="button" aria-label="关闭" data-close>×</button></header>
    <div class="document-share-main">
      <section data-invites>
        <div class="share-section-head" data-invites-head><h3>邀请协作者</h3><button type="button" data-manage aria-label="管理协作者" title="管理协作者"></button></div>
        <div class="share-invite-bar" data-invite-bar>
          <div class="share-invite-input-area" data-invite-combo role="combobox" aria-label="邀请：" aria-expanded="false" aria-haspopup="listbox" aria-controls="documentShareCandidates">
            <div class="share-invite-chips" data-chosen></div>
            <input type="search" aria-label="搜索成员" placeholder="搜索成员" autocomplete="off">
          </div>
          <button type="button" class="share-invite-role-trigger" data-invite-role aria-haspopup="menu" aria-expanded="false" aria-label="邀请权限，可阅读" hidden>
            <span class="share-member-role-label" data-invite-role-label>可阅读</span>
          </button>
          <button type="button" class="share-invite-choose" data-choose aria-label="选择项目成员" title="选择项目成员">+</button>
        </div>
        <div class="share-scroll" id="documentShareCandidates" role="listbox" aria-label="邀请协作者" data-candidates hidden></div>
        <div class="share-invite-compose" data-invite-compose hidden>
          <label class="share-notify-toggle"><input type="checkbox" data-invite-notify checked><span>发送通知</span></label>
          <textarea class="share-invite-note" data-invite-note rows="5" maxlength="500" placeholder="添加备注（消息会发送到系统通知）"></textarea>
          <div class="share-invite-footer">
            <button type="button" class="share-btn-cancel" data-invite-cancel>取消</button>
            <button type="button" class="share-btn-send" data-invite>发送</button>
          </div>
        </div>
      </section>
      <section data-members hidden>
        <p class="share-members-caption">所有可访问此${isFolder?'文件夹':'文档'}的用户</p>
        <div class="share-scroll" data-list></div>
        <button type="button" data-add-members><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="7" r="3.3"/><path d="M15 14a7 7 0 0 0-11 6h8m6-7v7m-3.5-3.5h7"/></svg>添加协作者</button>
      </section>
      <section data-permissions hidden><div class="share-section-head"><h3>协作者权限</h3><button type="button" data-edit-members>管理协作者</button></div><p class="share-message">可为成员设置阅读、编辑和管理权限。</p></section>
      <p class="share-message" data-member-status role="status"></p><button data-member-retry type="button" hidden>重新加载协作者</button>
      <section data-link>
        <section data-link-settings hidden>
          <div class="share-link-heading"><h3>链接分享</h3><button type="button" data-password hidden>启用密码</button></div>
          <div class="share-link-options share-access-row"><span class="share-scope-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><ellipse cx="12" cy="12" rx="3.7" ry="8.5"/><path d="M3.5 12h17"/></svg></span>
            <div class="share-link-scope"><button type="button" data-scope aria-haspopup="menu" aria-expanded="false" disabled>仅受邀成员可访问</button>
            <p class="share-message" data-scope-note>仅受邀成员可通过链接访问</p></div>
            <button type="button" data-role aria-haspopup="menu" aria-expanded="false" hidden>可阅读</button></div>
          <div data-access-menu role="menu" hidden></div>
        </section>
        <form data-password-form hidden aria-label="密码设置"><h3>密码设置</h3>
          <label>访问密码<input type="text" name="password" minlength="8" maxlength="18" required autocomplete="off" spellcheck="false"></label>
          <p data-password-hint>8–18 位，包含英文字母、数字、英文符号中的至少两类。</p>
          <button type="button" data-edit-password>修改密码</button><button type="button" data-generate-password>随机生成</button>
          <button type="submit" data-save-password>保存密码</button><button type="button" data-copy-password>复制链接与密码</button>
          <button type="button" data-disable-password>关闭密码</button><button type="button" data-cancel-password>关闭</button>
          <p data-password-status role="status"></p></form>
        <p class="share-message" data-access-error role="status"></p><button type="button" data-reload-link hidden>重新加载链接权限</button>
        <input type="text" aria-label="分享链接" readonly hidden>
        <div class="share-link-buttons"><button type="button" data-copy><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 14 4-4m-1.5-2.8 2.1-2.1a4.3 4.3 0 0 1 6.1 6.1l-3.1 3.1a4.3 4.3 0 0 1-6.1 0M11.5 16.8l-2.1 2.1a4.3 4.3 0 0 1-6.1-6.1l3.1-3.1a4.3 4.3 0 0 1 6.1 0"/></svg>复制链接</button>
          <button type="button" data-secure-link aria-label="加密分享" title="加密分享" hidden disabled><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <g fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="m8.3 11.4 5.4-6.7a3.9 3.9 0 0 1 6.2 4.8l-2.6 3.2M13.8 10.4a3.9 3.9 0 0 0-5.5.6l-4.4 5.4a3.7 3.7 0 0 0 5.8 4.5l1.7-2.1"/><path d="M15.5 16v-1.6a2.5 2.5 0 0 1 5 0V16"/></g>
            <rect x="13" y="15" width="10" height="8" rx="1.6" fill="currentColor"/></svg></button></div>
        <p class="share-message" role="status" data-link-status></p>
      </section>
    </div>`;
  const el=name=>dialog.querySelector('[data-'+name+']');
  const heading=dialog.querySelector('.document-share-heading');
  const invitesHead=el('invites-head');
  const manageBtn=el('manage');
  const field=dialog.querySelector('input[type=search]');
  const inviteRoleBtn=el('invite-role');
  inviteRoleBtn.append(createCollaboratorChevronIcon());
  const inviteNotify=el('invite-notify');
  const inviteNote=el('invite-note');
  const link=dialog.querySelector('[aria-label="分享链接"]');
  const linkControls=mountShareAccess({dialog,link,linkPath,shareURL,request,canManage,paragraph,signal:own.signal});
  const selected=new Set(), pending=new Set();
  let members=[],membersReady=false,membersLoading,inviting=false,mayGrantDelete=false,canTransferOwner=false,view,memberReturn='share',inviteReturn='members';
  let inviteRole='reader';
  let activeContactPicker=null;
  const memberList=mountCollaboratorList({dialog,memberName,memberAvatar,change,transferOwner,signal:own.signal});
  let displayedPreview;

  // Floating role selector menu for the invite bar (same crisp Image 2 style, zero popover API)
  const inviteRoleMenu=document.createElement('div');
  inviteRoleMenu.className='share-member-menu share-invite-role-menu';
  inviteRoleMenu.setAttribute('role','menu');
  inviteRoleMenu.setAttribute('aria-label','邀请权限');
  inviteRoleMenu.hidden=true;
  dialog.append(inviteRoleMenu);

  function dismissInviteRoleMenu(restoreFocus=false) {
    if(inviteRoleMenu.hidden)return false;
    inviteRoleMenu.hidden=true;
    inviteRoleBtn.setAttribute('aria-expanded','false');
    if(restoreFocus && inviteRoleBtn.isConnected)inviteRoleBtn.focus({preventScroll:true});
    return true;
  }

  function placeInviteRoleMenu() {
    if(inviteRoleMenu.hidden)return;
    const rect=inviteRoleBtn.getBoundingClientRect();
    const pos=computeCollaboratorMenuPosition(
      rect,
      {width:inviteRoleMenu.offsetWidth,height:inviteRoleMenu.offsetHeight},
      {width:window.innerWidth,height:window.innerHeight},
    );
    inviteRoleMenu.style.left=`${pos.left}px`;
    inviteRoleMenu.style.top=`${pos.top}px`;
  }

  function setInviteRole(nextRole) {
    inviteRole=nextRole in collaboratorRoleNames ? nextRole : 'reader';
    const label=collaboratorRoleNames[inviteRole];
    el('invite-role-label').textContent=label;
    inviteRoleBtn.setAttribute('aria-label','邀请权限，'+label);
  }

  function toggleInviteRoleMenu() {
    if(inviting)return;
    if(!inviteRoleMenu.hidden)return dismissInviteRoleMenu(true);
    displayCandidates(false);
    inviteRoleMenu.replaceChildren();
    populateRoleMenuSection({
      container:inviteRoleMenu,
      currentRole:inviteRole,
      idPrefix:'share-invite-role',
      onSelect:role=>{
        setInviteRole(role);
        dismissInviteRoleMenu(true);
      },
    });
    inviteRoleBtn.setAttribute('aria-expanded','true');
    inviteRoleMenu.hidden=false;
    placeInviteRoleMenu();
    const target=inviteRoleMenu.querySelector('[role=menuitemradio][aria-checked=true]:enabled')
      || inviteRoleMenu.querySelector('button:enabled');
    target?.focus({preventScroll:true});
  }

  inviteRoleBtn.onclick=event=>{event.stopPropagation();toggleInviteRoleMenu();};
  inviteRoleMenu.addEventListener('pointerdown',event=>event.stopPropagation());
  inviteRoleMenu.onkeydown=event=>{
    if(event.key==='Escape' || event.key==='Tab'){
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();}
      dismissInviteRoleMenu(true);
      return;
    }
    if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
    event.preventDefault();
    const options=Array.from(inviteRoleMenu.querySelectorAll('button:enabled'));
    if(!options.length)return;
    const index=options.indexOf(document.activeElement);
    const next={Home:0,End:options.length-1,ArrowDown:index+1,ArrowUp:index-1}[event.key];
    options[(next+options.length)%options.length].focus();
  };

  function applyMemberPayload(data) {
    mayGrantDelete=data.can_delete===true;
    members=data.members || [];
    membersReady=true;
    const nonInvitable=members.filter(m=>!m.can_invite);
    canTransferOwner=typeof data.can_transfer_owner==='boolean'
      ? data.can_transfer_owner
      : (nonInvitable.length===1 && nonInvitable[0]?.is_owner===true);
  }

  function move() {
    if(!dialog.open || !trigger?.isConnected)return;
    const box=trigger.getBoundingClientRect(),padding=8;
    const left=Math.min(Math.max(padding,box.right-dialog.offsetWidth),innerWidth-dialog.offsetWidth-padding);
    const below=box.bottom+6;
    dialog.style.left=left+'px';
    dialog.style.top=(below + dialog.offsetHeight <= innerHeight-padding ? below : Math.max(padding,innerHeight-dialog.offsetHeight-padding))+'px';
    if(!inviteRoleMenu.hidden)placeInviteRoleMenu();
  }
  function paintPreview({preview,count}) {
    manageBtn.title=count==null?'管理协作者':'管理协作者（'+count+'）';
    if(displayedPreview?.length===preview.length && preview.every((member,index)=>{
      const previous=displayedPreview[index];
      return member.id===previous.id && memberName(member)===memberName(previous) && member.avatar_url===previous.avatar_url;
    }))return;
    displayedPreview=preview;
    const previews=preview.map(memberAvatar);
    const arrow=document.createElement('span');arrow.className='share-member-arrow';arrow.setAttribute('aria-hidden','true');
    manageBtn.replaceChildren(...previews,arrow);
  }
  function renderMembers() {
    if(collaboratorPreview && membersReady)paintPreview(collaboratorPreview.current);
    if(collaboratorPreview && view!=='members')return;
    const invited=invitedMembers(members);
    if(!collaboratorPreview)paintPreview({preview:invited.slice(0,2),count:invited.length});
    if(view==='members'){
      memberList.render(invited,mayGrantDelete,pending,canTransferOwner);
      if(membersReady && !invited.length)el('list').textContent='暂无协作者';
    }
  }
  function renderCandidates() {
    const query=field.value.trim().toLocaleLowerCase();
    const rows=members.filter(m=>m.can_invite && !hasMemberAccess(m) && !selected.has(m.id) &&
      (memberName(m)+' '+(m.username || '')).toLocaleLowerCase().includes(query)).map(member=>{
      const row=document.createElement('button');row.type='button';row.className='share-person-row';row.append(memberIdentity(member));
      row.setAttribute('role','option');row.setAttribute('aria-selected','false');row.tabIndex=-1;
      row.onclick=()=>{
        selected.add(member.id);
        field.value='';
        displayCandidates(false);
        if(view==='share'){inviteReturn='share';show('invite');}
        else renderSelection();
        field.focus();
      };
      return row;
    });
    el('candidates').replaceChildren(...rows);
    if(!rows.length)el('candidates').textContent='未找到可添加的成员';
  }
  function renderSelection() {
    const chosen=members.filter(m=>selected.has(m.id));
    el('chosen').replaceChildren(...chosen.map(member=>{
      const chip=document.createElement('span');
      chip.className='share-chosen-chip';
      const nameSpan=document.createElement('span');
      nameSpan.className='share-chosen-name';
      nameSpan.textContent=memberName(member);
      const removeBtn=document.createElement('button');
      removeBtn.type='button';
      removeBtn.className='share-chosen-remove';
      removeBtn.disabled=inviting;
      removeBtn.textContent='×';
      removeBtn.setAttribute('aria-label','取消选择'+memberName(member));
      removeBtn.onclick=event=>{
        event.stopPropagation();
        selected.delete(member.id);
        renderSelection();
        if(!el('candidates').hidden)renderCandidates();
      };
      chip.append(memberAvatar(member),nameSpan,removeBtn);
      return chip;
    }));
    const inInvite=view==='invite';
    field.placeholder=chosen.length?'':'搜索成员';
    inviteRoleBtn.hidden=!inInvite && !chosen.length;
    el('invite-compose').hidden=!inInvite;
    inviteNote.hidden=!inviteNotify.checked;
    inviteRoleBtn.disabled=inviting;
    inviteNotify.disabled=inviting;
    inviteNote.disabled=inviting;
    el('invite-cancel').disabled=inviting;
    el('invite').disabled=inviting || !chosen.length;
    field.disabled=inviting;
    el('choose').disabled=inviting;
    el('add-members').disabled=inviting;
  }
  async function persist(member,role,canDelete,options={}) {
    collaboratorPreview?.invalidate();
    clearDirectoryCache(path);
    const body={user_id:member.id,role,can_delete:role!=='remove' && canDelete};
    if(role!=='remove' && options.notify){
      body.notify=true;
      const trimmedNote=String(options.note || '').trim();
      if(trimmedNote)body.note=trimmedNote;
    }
    const result=await request(path,{method:'PATCH',body,signal:own.signal});
    member.invited=role!=='remove';
    member.role=role==='remove'?'':role;
    member.can_delete=role!=='remove' && Boolean(result?.can_delete ?? canDelete);
    member.can_edit=role==='editor' || role==='manager' || member.inherited_role==='editor' || member.inherited_role==='manager';
    collaboratorPreview?.update(members);
  }
  async function change(member,role,canDelete) {
    if(pending.has(member.id))return;
    pending.add(member.id);renderMembers();el('member-status').textContent='';
    try {await persist(member,role,canDelete);el('member-status').textContent='已更新协作者权限';}
    catch(error){el('member-status').textContent=errorText(error,'权限更新失败，请重试');}
    finally {pending.delete(member.id);if(dialog.open)renderMembers();}
  }
  async function transferOwner(member) {
    if(pending.has(member.id))return;
    const confirmed=await openMacConfirm({
      title:'移交所有权',
      message:`确定将此${isFolder?'文件夹':'文档'}的所有权移交给「${memberName(member)}」吗？\n移交后你将保留「可管理」权限。`,
      confirmText:'确认移交',
      cancelText:'取消',
    });
    if(!confirmed || !dialog.open || own.signal.aborted)return;
    pending.add(member.id);renderMembers();el('member-status').textContent='';
    try {
      collaboratorPreview?.invalidate();
      clearDirectoryCache(path);
      await request(path,{method:'PATCH',body:{user_id:member.id,transfer_owner:true},signal:own.signal});
      canTransferOwner=false;
      onOwnerChanged?.();
      if(await fetchMembers() && dialog.open)el('member-status').textContent=`已将所有权移交给${memberName(member)}`;
    } catch(error) {
      if(dialog.open)el('member-status').textContent=errorText(error,'移交所有权失败，请重试');
    } finally {
      pending.delete(member.id);
      if(dialog.open)renderMembers();
    }
  }
  el('invite').onclick=async()=>{
    if(inviting || !selected.size)return;
    inviting=true;const role=inviteRole;
    const notify=Boolean(inviteNotify.checked);
    const note=notify ? inviteNote.value.trim() : '';
    renderSelection();el('member-status').textContent='';
    const targets=members.filter(m=>selected.has(m.id));
    try {
      const results=await Promise.allSettled(targets.map(async member=>{
        await persist(member,role,false,{notify,note});
        selected.delete(member.id);
      }));
      const failed=results.find(r=>r.status==='rejected');
      if(failed)throw failed.reason;
      setInviteRole('reader');
      inviteNote.value='';
      inviteNotify.checked=true;
      if(view==='invite')show(inviteReturn==='members'?'members':'share');
      el('member-status').textContent='已添加协作者';
    } catch(error){el('member-status').textContent=errorText(error,'添加失败，请重试剩余成员');}
    finally {inviting=false;if(dialog.open){renderMembers();renderCandidates();renderSelection();}}
  };
  el('invite-cancel').onclick=()=>{
    selected.clear();
    field.value='';
    inviteNote.value='';
    inviteNotify.checked=true;
    setInviteRole('reader');
    dismissInviteRoleMenu();
    show(inviteReturn==='members'?'members':'share');
  };
  inviteNotify.onchange=()=>{inviteNote.hidden=!inviteNotify.checked;};

  function displayCandidates(open) {
    el('candidates').hidden=!open;
    el('invite-combo').setAttribute('aria-expanded',String(open));
  }
  function candidates() {
    if(inviting)return;
    dismissInviteRoleMenu();
    if(!membersReady){
      el('candidates').textContent='正在加载成员…';displayCandidates(true);void loadMembers();
      return;
    }
    renderCandidates();displayCandidates(true);
  }
  field.oninput=candidates;field.onclick=candidates;
  el('invite-combo').onclick=event=>{
    if(event.target===el('invite-combo') || event.target===el('chosen'))field.focus();
  };
  function chooseMembers(pickerTrigger) {
    if(activeContactPicker?.open)return;
    dismissInviteRoleMenu();
    displayCandidates(false);
    // Open contact picker synchronously (0ms) even if members are still fetching!
    activeContactPicker=chooseShareContacts({
      members,
      ready:membersReady,
      selected,
      trigger:pickerTrigger,
      signal:own.signal,
      onRetry:()=>void loadMembers(),
      confirm:draft=>{
        selected.clear();for(const id of draft)selected.add(id);
        field.value='';displayCandidates(false);
        if(selected.size && view!=='invite'){
          inviteReturn=view==='members'?'members':'share';
          show('invite');
        } else {
          renderSelection();
        }
      },
    });
    if(!membersReady)void loadMembers();
  }
  el('choose').onclick=()=>chooseMembers(el('choose'));
  el('add-members').onclick=()=>{
    inviteReturn='members';
    show('invite');
    field.focus({preventScroll:true});
  };
  field.onkeydown=event=>{
    if(event.key==='Backspace' && !field.value && selected.size){
      const last=[...selected].at(-1);
      selected.delete(last);
      renderSelection();
      if(!el('candidates').hidden)renderCandidates();
      return;
    }
    if(event.key==='ArrowDown' || event.key==='ArrowUp'){
      event.preventDefault();candidates();
      const rows=el('candidates').querySelectorAll('button');
      (event.key==='ArrowDown' ? rows[0] : rows[rows.length-1])?.focus();
    }
  };
  el('candidates').onkeydown=event=>{
    if(event.key==='Escape'){event.preventDefault();displayCandidates(false);field.focus();return;}
    if(event.key!=='ArrowDown' && event.key!=='ArrowUp')return;
    event.preventDefault();
    const next=event.key==='ArrowDown'?event.target.nextElementSibling:event.target.previousElementSibling;
    (next || field).focus();
  };
  dialog.addEventListener('focusin',event=>{
    if(event.target!==field && !el('candidates').contains(event.target))displayCandidates(false);
  });
  function show(next) {
    view=next;
    memberList.dismiss();
    dismissInviteRoleMenu();
    linkControls.reset();
    dialog.dataset.shareView=next;
    el('back').hidden=next==='share';
    el('back').setAttribute('aria-label',next==='invite'?(inviteReturn==='members'?'返回管理协作者':'返回分享'):next==='members' && memberReturn==='settings'?'返回权限设置':'返回分享');
    el('close').hidden=next==='members' || next==='invite';
    el('invites').hidden=(next!=='share' && next!=='invite') || !canManage;
    el('members').hidden=next!=='members';
    invitesHead.hidden=next==='invite';
    // In invite view, place collaborator avatar preview cleanly in the header right (matching Image 3).
    if(next==='invite'){
      manageBtn.hidden=false;
      heading.insertBefore(manageBtn,el('close'));
    } else {
      manageBtn.hidden=false;
      invitesHead.append(manageBtn);
    }
    el('settings').hidden=next!=='share' || !canManage;
    el('permissions').hidden=next!=='settings';
    el('link-settings').hidden=next!=='settings' || !linkPath;
    el('link').hidden=(next!=='share' && next!=='settings') || !shareURL;
    dialog.querySelector('.share-link-buttons').hidden=next!=='share';
    dialog.querySelector('h2').textContent=({members:'管理协作者',settings:'权限设置',invite:'邀请协作者'})[next]||(isFolder?'分享文件夹':'分享文档');
    displayCandidates(false);el('member-status').textContent='';
    renderSelection();
    if(next==='members' && dialog.open){
      if(membersReady)renderMembers();else void loadMembers();
    }
    if(dialog.open)dialog.querySelector('h2').focus({preventScroll:true});
  }
  function loadMembers(options) {
    if(!membersLoading)membersLoading=fetchMembers(options).finally(()=>{membersLoading=null;});
    return membersLoading;
  }
  async function fetchMembers({silent=false}={}) {
    if(!silent && !membersReady){
      el('manage').disabled=!collaboratorPreview;
      el('member-retry').hidden=true;
      el('invites').setAttribute('aria-busy','true');
      el('member-status').textContent=view==='members'?'正在加载协作者…':'';
    }
    try {
      const data=await request(path,{cache:'no-store',signal:own.signal});if(!dialog.open)return;
      writeDirectoryCache(path,data);
      applyMemberPayload(data);
      collaboratorPreview?.update(members);
      renderMembers();
      renderSelection();
      activeContactPicker?.update(members,true,'');
      manageBtn.disabled=false;
      el('member-retry').hidden=true;
      if(!silent)el('member-status').textContent='';
      if((view==='share' || view==='invite') && field===document.activeElement && !el('candidates').hidden)candidates();
      return true;
    }catch(error){
      if(dialog.open){
        const msg=errorText(error,'无法读取协作者');
        activeContactPicker?.update(members,false,msg);
        if(!silent){
          if(collaboratorPreview?.clearOnDenial(error))paintPreview(collaboratorPreview.current);
          displayCandidates(false);el('member-status').textContent=msg;el('member-retry').hidden=false;
        }
      }
    }
    finally{el('invites').removeAttribute('aria-busy');}
  }
  el('copy').onclick=async()=>{
    link.hidden=false;link.className='share-clipboard-input';
    try {await copyShareLink(link);el('link-status').textContent='链接已复制';link.hidden=true;}
    catch {link.className='';link.focus();link.select();el('link-status').textContent='请按 Ctrl+C 或 ⌘C 复制链接。';}
  };
  manageBtn.onclick=()=>{memberReturn=view==='invite'?'share':'share';show('members');};
  el('edit-members').onclick=()=>{memberReturn='settings';show('members');};
  el('settings').onclick=()=>show('settings');
  const back=()=>{
    if(view==='invite'){
      selected.clear();field.value='';inviteNote.value='';inviteNotify.checked=true;setInviteRole('reader');
      show(inviteReturn==='members'?'members':'share');
    } else if(view==='members'){
      show(memberReturn);
    } else {
      show('share');
    }
  };
  el('back').onclick=back;
  function close() {
    dialog.close();
    remove();
  }
  el('member-retry').onclick=()=>void loadMembers();el('close').onclick=close;
  dialog.addEventListener('pointerdown',event=>{
    if(!inviteRoleMenu.hidden && !inviteRoleBtn.contains(event.target) && !inviteRoleMenu.contains(event.target)){
      dismissInviteRoleMenu();
      if(event.target===dialog){event.stopImmediatePropagation();event.preventDefault();return;}
    }
    if(event.target===dialog) {
      const b=dialog.getBoundingClientRect();
      if(event.clientX<b.left || event.clientX>b.right || event.clientY<b.top || event.clientY>b.bottom){event.preventDefault();close();return;}
    }
    if(event.target!==field && !el('candidates').contains(event.target))displayCandidates(false);
  });
  dialog.addEventListener('cancel',event=>{
    event.preventDefault();
    if(memberList.dismiss(true))return;
    if(dismissInviteRoleMenu(true))return;
    if(linkControls.dismiss())return;
    if(!el('candidates').hidden){displayCandidates(false);field.focus();}
    else if(view!=='share')back();
    else close();
  });
  signal?.addEventListener('abort',close,{once:true});
  const resize=new ResizeObserver(move);
  function remove(){
    if(!dialog.isConnected)return;
    own.abort();resize.disconnect();signal?.removeEventListener('abort',close);dialog.remove();
    shareTrigger?.setAttribute('aria-expanded','false');
    if(trigger?.isConnected)trigger.focus({preventScroll:true});
  }
  dialog.addEventListener('close',remove,{once:true});

  // Hydrate synchronously from short-lived cache if available so contact picker & members render in 0ms.
  const cached=canManage ? readDirectoryCache(path) : null;
  if(cached){
    applyMemberPayload(cached);
    const invited=invitedMembers(members);
    paintPreview({preview:invited.slice(0,2),count:invited.length});
  }

  document.body.append(dialog);show(canManage && (initialView==='members' || !shareURL)?'members':'share');
  dialog.querySelector('h2').autofocus=true;
  dialog.showModal();shareTrigger?.setAttribute('aria-expanded','true');move();resize.observe(dialog);
  window.addEventListener('resize',move,{signal:own.signal});
  if(canManage){
    if(collaboratorPreview && !cached){
      paintPreview(collaboratorPreview.current);
      if(view==='share')void collaboratorPreview.read().then(summary=>{
        if(dialog.open && !membersReady)paintPreview(summary);
      }).catch(()=>{});
    }
    // Always prefetch full member directory immediately on open so clicking "+" is instant!
    void loadMembers({silent:Boolean(cached)});
  }
  if(linkPath)void linkControls.load();
}
