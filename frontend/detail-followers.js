import { applyMemberAvatarColor } from './member-avatar.js?v=2';
const followerReadCacheByApi = new WeakMap();
const followerInflightByApi = new WeakMap();
const FOLLOWER_CACHE_TTL_MS = 15000;
function getApiMap(wm, apiFn) {
  let map = wm.get(apiFn);
  if (!map) { map = new Map(); wm.set(apiFn, map); }
  return map;
}
export function mountDetailFollowers(root,{kind,item,api,getUsers,imageSource,onSaved}) {
  const lifetime=new AbortController();
  const endpoint=`/api/v1/work-item-followers?type=${kind}&id=${Number(item.id)}`;
  const readCache = typeof api === 'function' ? getApiMap(followerReadCacheByApi, api) : null;
  const inflightMap = typeof api === 'function' ? getApiMap(followerInflightByApi, api) : null;
  const cachedEntry = readCache?.get(endpoint);
  const hasFreshCache = Boolean(cachedEntry && Date.now() - cachedEntry.ts < FOLLOWER_CACHE_TTL_MS);
  let data=hasFreshCache ? cachedEntry.data : {follower_ids:[...new Set([item.created_by,...(item.follower_ids||[])].map(Number).filter(id=>id>0))],automatic_ids:[],candidate_ids:[],can_edit:false},query='',open=false,busy=false,loaded=hasFreshCache;
  let draft=null,saveError='';
  const peopleByID = new Map();
  const availableIDs = new Set();
  function indexPeople() {
    peopleByID.clear();
    availableIDs.clear();
    for (const person of [...(data.users || []), ...getUsers()]) {
      const id = Number(person.id);
      if (!peopleByID.has(id)) peopleByID.set(id, person);
      if (person.status !== 'disabled' && person.status !== 'inactive') availableIDs.add(id);
    }
  }
  const name=id=>{const user=peopleByID.get(Number(id));return user?.display_name||user?.username||`用户 #${id}`;};
  const alive=()=>!lifetime.signal.aborted&&root.isConnected;
  function validate(result){if(!Array.isArray(result?.follower_ids)||!Array.isArray(result?.automatic_ids)||!Array.isArray(result?.candidate_ids))throw new Error('未返回关注者数据');return result;}
  function avatar(id){
    const user=peopleByID.get(Number(id)), label=name(id);
    const node=document.createElement(user?.avatar_url?'img':'span');node.className='detail-follower-avatar';node.title=label;
    if(user?.avatar_url){node.src=imageSource(user.avatar_url);node.alt=label;}else{applyMemberAvatarColor(node,user||{id});node.textContent=Array.from(label)[0];node.setAttribute('aria-label',label);}
    return node;
  }
  function showError(message){const error=root.querySelector('[data-followers-error]');if(error)error.textContent=message;}
  function render(){
    indexPeople();
    root.innerHTML='<div class="detail-followers-heading">关注者</div><div class="detail-followers-avatars"><div class="detail-followers-avatar-stack"></div><span class="detail-followers-total">共<span data-followers-count></span></span></div><div class="detail-followers-picker" hidden></div><p class="detail-followers-error" data-followers-error role="status"></p>';
    root.querySelector('[data-followers-count]').textContent=String(data.follower_ids.length);
    const row=root.querySelector('.detail-followers-avatars');
    const stack=row.querySelector('.detail-followers-avatar-stack');
    for(const id of data.follower_ids)stack.append(avatar(id));
    if(!loaded||data.can_edit){const add=document.createElement('button');add.type='button';add.className='detail-followers-add';add.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>';add.setAttribute('aria-label','添加关注者');add.setAttribute('aria-expanded',String(open));add.disabled=!loaded||busy;add.onclick=()=>{if(open){void closeAndSave();return;}draft??=new Set(data.follower_ids);open=true;query='';render();root.querySelector('input').focus();};row.append(add);}
    if(open)renderPicker();
    if(saveError){showError(saveError);const retry=document.createElement('button');retry.type='button';retry.className='ghost-button';retry.textContent='重试';retry.disabled=busy;retry.onclick=()=>void closeAndSave();root.querySelector('[data-followers-error]').append(retry);}
    else if(busy)showError('正在保存关注者…');
  }
  function renderPicker(){
    const picker=root.querySelector('.detail-followers-picker');picker.hidden=false;
    picker.innerHTML='<input type="search" placeholder="添加关注者" aria-label="搜索关注者" /><div class="detail-followers-options" role="listbox" aria-label="关注者列表" aria-multiselectable="true"></div>';
    const search=picker.querySelector('input');search.value=query;
    const list=picker.querySelector('.detail-followers-options'), automatic=new Set(data.automatic_ids.map(Number));
    const ids=[...new Set([...data.candidate_ids,...data.follower_ids].map(Number))].sort((a,b)=>a-b).filter(id=>data.follower_ids.includes(id)||availableIDs.has(id));
    for(const id of ids){
      const selected=draft.has(id),option=document.createElement('button');
      option.type='button';option.className='detail-followers-option';option.dataset.name=name(id).toLocaleLowerCase();option.dataset.followerId=id;
      option.setAttribute('role','option');option.setAttribute('aria-label',name(id));option.setAttribute('aria-selected',String(selected));
      option.disabled=busy||automatic.has(id);if(automatic.has(id))option.title='创建者自动关注';
      const text=document.createElement('span');text.className='detail-followers-option-name';text.textContent=name(id);option.append(avatar(id),text);
      if(selected){const check=document.createElement('span');check.className='detail-followers-check';check.setAttribute('aria-hidden','true');check.innerHTML='<svg viewBox="0 0 16 16"><path d="m3 8 3 3 7-7"/></svg>';option.append(check);}
      option.onclick=()=>toggle(id);list.append(option);
    }
    const empty=document.createElement('p');empty.className='detail-followers-empty';empty.textContent='未找到关注者';picker.append(empty);
    function filter(){let visible=0;for(const option of list.children){option.hidden=!option.dataset.name.includes(query.trim().toLocaleLowerCase());if(!option.hidden)visible++;}empty.hidden=visible>0;}
    search.oninput=()=>{query=search.value;filter();};filter();
  }
  function toggle(id){
    if(busy||!draft||data.automatic_ids.includes(id))return;
    if(draft.has(id))draft.delete(id);else draft.add(id);
    saveError='';showError('');renderPicker();
    root.querySelector(`[data-follower-id="${id}"]`)?.focus({preventScroll:true});
  }
  async function closeAndSave(){
    if(busy)return;
    open=false;saveError='';
    if(!draft||(draft.size===data.follower_ids.length&&data.follower_ids.every(id=>draft.has(id)))){draft=null;render();return;}
    const next=[...draft];busy=true;render();
    try{readCache?.delete(endpoint);inflightMap?.delete(endpoint);const result=validate(await api(endpoint,{method:'PATCH',body:{follower_ids:next}}));readCache?.set(endpoint,{ts:Date.now(),data:result});if(!alive())return;data=result;draft=null;onSaved(result.follower_ids);}
    catch(error){saveError=`保存失败：${error.message||'请重试'}`;}
    finally{busy=false;}
    if(alive())render();
  }
  document.addEventListener('click',event=>{const path=event.composedPath();if(open&&!busy&&!path.includes(root.querySelector('.detail-followers-picker'))&&!path.includes(root.querySelector('.detail-followers-add')))void closeAndSave();},{capture:true,signal:lifetime.signal});
  root.addEventListener('keydown',event=>{if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();if(busy)return;void closeAndSave().then(()=>{if(alive())root.querySelector('.detail-followers-add')?.focus();});}},{signal:lifetime.signal});
  async function load(){try{let req=inflightMap?.get(endpoint);if(!req){req=Promise.resolve(api(endpoint)).then(res=>{const validated=validate(res);readCache?.set(endpoint,{ts:Date.now(),data:validated});return validated;}).finally(()=>{if(inflightMap?.get(endpoint)===req)inflightMap.delete(endpoint);});inflightMap?.set(endpoint,req);}const result=await req;if(!alive())return;data=result;loaded=true;render();}catch(error){readCache?.delete(endpoint);if(alive()){showError('关注者读取失败');const retry=document.createElement('button');retry.type='button';retry.className='ghost-button';retry.textContent='重试';retry.onclick=()=>{retry.remove();void load();};root.querySelector('[data-followers-error]').append(retry);}}}
  render();if(!hasFreshCache)void load();
  return {destroy:()=>lifetime.abort()};
}
