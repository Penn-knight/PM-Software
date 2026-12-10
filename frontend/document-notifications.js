const documentActions = new Map([
  ['评论提到了你','在文档评论中提到了你'],
  ['文档评论回复了你','回复了你的评论'],
  ['文档评论','发表了文档评论'],
  ['文档更新','更新了文档'],
]);

const displayInBell = item => item && item.title!=='文档协作邀请' && item.title!=='文件夹协作邀请';
const badgeRefreshInterval = 30_000;

export function mountDocumentNotifications({dialog,request,path,accountID,guest,signal,userName}) {
  const trigger=dialog.querySelector('[data-office-notifications]');
  trigger.disabled=true;
  if (guest) return {setReady(){},refresh(){}};
  const badge=document.createElement('span');
  badge.className='office-notification-badge';badge.hidden=true;
  badge.setAttribute('aria-hidden','true');
  trigger.append(badge);
  const picker=trigger.parentElement;
  const panel=document.createElement('section');
  panel.id='office-notifications';panel.hidden=true;panel.tabIndex=-1;
  panel.setAttribute('role','dialog');panel.setAttribute('aria-label','当前文档通知');
  trigger.setAttribute('aria-controls',panel.id);
  panel.innerHTML=`<header><h2>当前文档通知</h2><button type="button" data-mute><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4.5a4.5 4.5 0 0 1 7.5 3.4c0 3.5.5 4.7 2 6.4 M12 15H3l1.3-2c.9-1.4 1.2-2.6 1.2-4.6 M8 17a2.3 2.3 0 0 0 4 0 M2.5 2.5l15 15"/></svg><span>关闭通知</span></button><button type="button" data-read-all>全部已读</button></header>
    <div class="office-notification-list"></div><div class="office-notification-empty" hidden>
      <svg width="120" height="120" viewBox="0 0 120 120" aria-hidden="true"><ellipse cx="60" cy="100" rx="37" ry="4" fill="#edf0f5"/><circle cx="60" cy="58" r="43" fill="#f2f5fb"/><g stroke="#bcc9df" stroke-width="2" stroke-linejoin="round"><path fill="#fff" d="M48 24h28l11 11v43H48z"/><path fill="#e1e8f6" d="M76 24v12h11"/><path d="M54 45h22m-22 8h18m-18 8h12" stroke-linecap="round"/></g><path d="m26 62 12-13 9 4-9 12h47l-6-10 8-5 10 14-4 26H30z" fill="#d1dcf1"/><path d="M26 63h21l6 8h16l6-8h22l-4 28H30z" fill="#b9cbed"/><path d="m34 75 2 10h49" fill="none" stroke="#dae5f8" stroke-width="2" stroke-linecap="round"/></svg>
      <strong>暂无通知</strong><p>当有人在当前文档提及你，评论你编辑的内容，或回复了你的评论，你将在这里收到通知</p></div>
    <p role="status"></p><button type="button" data-retry hidden>重试</button>`;
  picker.append(panel);
  const mute=panel.querySelector('[data-mute]'),readAll=panel.querySelector('[data-read-all]');
  const list=panel.querySelector('.office-notification-list'),empty=panel.querySelector('.office-notification-empty');
  const status=panel.querySelector('[role=status]'),retry=panel.querySelector('[data-retry]');
  const pathMute=path+'/notification-mute',pathNotifications=path+'/notifications';
  const seenKey=accountID ? 'document-notifications-seen:'+accountID+':'+path : null;
  function storedSeenID() {
    try {return seenKey ? Number(localStorage.getItem(seenKey)) || 0 : 0;}
    catch {return 0;}
  }
  let seenThrough=storedSeenID(),latestUnreadID=0,lastBadgeCheck=-Infinity,badgeCheck;
  let generation=0,muted=false,items=[],pending=null;
  const current=version=>version===generation && !signal.aborted && !panel.hidden;
  function showCount(count) {
    badge.hidden=count===0;
    badge.textContent=count>99?'99+':count?String(count):'';
    const description=count+' 条新通知';
    if(count)trigger.setAttribute('aria-description',description);
    else trigger.removeAttribute('aria-description');
    trigger.title=count?'消息通知，'+description:'消息通知';
  }
  function rememberSeen(id) {
    if(id<=seenThrough)return;
    seenThrough=Math.max(id,storedSeenID());
    try {if(seenKey)localStorage.setItem(seenKey,String(seenThrough));} catch {}
  }
  async function checkBadge(force=false) {
    if(trigger.disabled || signal.aborted || document.hidden)return;
    if(!force && Date.now()-lastBadgeCheck<badgeRefreshInterval)return;
    const after=seenThrough,version=generation;
    if(badgeCheck?.after===after && badgeCheck.version===version)return;
    const check=badgeCheck={after,version};
    lastBadgeCheck=Date.now();
    try {
      const data=await request(pathNotifications+'?view=badge&after_id='+after,{cache:'no-store',signal});
      if(check!==badgeCheck || version!==generation || after!==seenThrough || signal.aborted || trigger.disabled)return;
      let count=data?.count,latest=data?.latest_id;
      // Earlier servers return the full list for the same URL.
      if(Array.isArray(data?.notifications)) {
        count=0;latest=0;
        for(const row of data.notifications) {
          if(displayInBell(row) && !row.read_at && row.id>after) {
            count++;latest=Math.max(latest,row.id);
          }
        }
      }
      if(!Number.isSafeInteger(count) || count<0 || !Number.isSafeInteger(latest))return;
      latestUnreadID=latest;
      if(panel.hidden)showCount(count);
      else if(count)void load(true);
    } catch(error) {
      if(check===badgeCheck && [401,403,404].includes(error?.status))showCount(0);
    } finally {
      if(check===badgeCheck)badgeCheck=null;
    }
  }
  window.addEventListener('storage',event=>{
    if(!seenKey || event.key!==seenKey || !(Number(event.newValue)>seenThrough))return;
    seenThrough=Number(event.newValue);
    if(latestUnreadID<=seenThrough)showCount(0);
    if(panel.hidden)void checkBadge(true);
  },{signal});
  function draw() {
    mute.disabled=false;mute.querySelector('span').textContent=muted?'开启通知':'关闭通知';
    readAll.disabled=items.every(item=>item.read_at);
    empty.hidden=items.length>0;list.replaceChildren();
    const localNames=new Map();
    for(const item of items) {
      const row=document.createElement('button'),title=document.createElement('strong'),body=document.createElement('span');
      row.type='button';row.dataset.unread=String(!item.read_at);
      const action=documentActions.get(item.title);
      if(action) {
        let name=item.actor?.display_name?.trim();
        const id=Number(item.actor_id || item.actor?.id);
        if(!name && id>0) {
          if(!localNames.has(id))localNames.set(id,userName?.(id)?.trim() || '成员 #'+id);
          name=localNames.get(id);
        }
        title.textContent=(name || '有人')+action;
      } else {
        title.textContent=item.title;
      }
      body.textContent=item.comment_content || item.content;
      row.append(title,body);list.append(row);
      row.onclick=()=>{if(!item.read_at)markRead([item]);};
    }
  }
  function fail(action,error) {
    status.textContent=error?.message || '通知加载失败';retry.hidden=false;retry.onclick=action;
  }
  function position() {
    if(panel.hidden)return;
    const anchor=trigger.getBoundingClientRect();
    panel.style.left=Math.max(8,Math.min(anchor.right-panel.offsetWidth,innerWidth-panel.offsetWidth-8))+'px';
    const top=Math.min(anchor.bottom+8,Math.max(8,innerHeight-panel.offsetHeight-8));
    panel.style.top=top+'px';
  }
  function close(restore=false) {
    if(panel.hidden)return;
    generation++;panel.hidden=true;trigger.setAttribute('aria-expanded','false');
    if(restore && trigger.isConnected && !trigger.disabled)trigger.focus({preventScroll:true});
  }
  async function load(keepList=false) {
    const version=++generation;
    if(!keepList){list.replaceChildren();empty.hidden=true;status.textContent='加载中…';}
    mute.disabled=readAll.disabled=list.inert=true;retry.hidden=true;
    try {
      if(pending)await pending;
      if(!current(version))return;
      const [policy,data]=await Promise.all([
        request(pathMute,{cache:'no-store',signal}),
        request(pathNotifications,{cache:'no-store',signal}),
      ]);
      if(!current(version))return;
      if(typeof policy?.subscribed!=='boolean'||!Array.isArray(data?.notifications))throw Error('通知加载失败，请重试');
      muted=policy.subscribed;
      items=data.notifications.filter(displayInBell);
      rememberSeen(items.reduce((latest,row)=>Math.max(latest,Number(row.id)||0),0));
      status.textContent='';draw();
    } catch(error) {if(current(version))fail(()=>load(),error);}
    finally {if(current(version)){list.inert=false;position();}}
  }
  function mutate(work) {
    if(pending || panel.hidden)return;
    const version=generation;
    mute.disabled=readAll.disabled=true;status.textContent='';retry.hidden=true;
    pending=(async()=>{
      try {await work();if(current(version))draw();}
      catch(error){if(current(version)){draw();fail(load,error);}}
      finally{pending=null;}
    })();
  }
  function markRead(rows) {
    mutate(async()=>{
      for(let first=0;first<rows.length;first+=500) {
        const batch=rows.slice(first,first+500);
        const result=await request(pathNotifications,{method:'POST',body:{ids:batch.map(row=>row.id)},signal});
        if(!result?.ok)throw Error('未能标记为已读，请重试');
        for(const row of batch)row.read_at=true;
      }
    });
  }
  mute.onclick=()=>mutate(async()=>{
    const result=await request(pathMute,{method:'PUT',body:{subscribed:!muted},signal});
    if(typeof result?.subscribed!=='boolean')throw Error('通知设置未能保存，请重试');
    muted=result.subscribed;
  });
  readAll.onclick=()=>markRead(items.filter(item=>!item.read_at));
  trigger.onclick=()=>{
    if(!panel.hidden){close();return;}
    rememberSeen(latestUnreadID);showCount(0);
    panel.hidden=false;trigger.setAttribute('aria-expanded','true');
    position();panel.focus({preventScroll:true});void load();
  };
  dialog.addEventListener('pointerdown',e=>{if(!picker.contains(e.target))close();},{signal});
  picker.addEventListener('focusout',e=>{if(e.relatedTarget && !picker.contains(e.relatedTarget))close();},{signal});
  picker.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!panel.hidden){e.preventDefault();e.stopPropagation();close(true);}
  },{signal});
  window.addEventListener('resize',position,{signal});
  return {
    setReady(ready){
      trigger.disabled=!ready;
      if(ready)void checkBadge(true);
      else {generation++;close();showCount(0);}
    },
    refresh(changed,focused){
      if(changed && !panel.hidden)void load(true);
      else void checkBadge(changed || focused);
    }
  };
}
