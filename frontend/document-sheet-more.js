import {documentLanguages} from './document-translation-languages.js?v=1';

const groups=[
  [['follow','关注文档更新']],
  [['shortcut','添加快捷方式到'],['move','移动到'],['pin','添加到“置顶”'],['favorite','添加到收藏']],
  [['template','保存为我的模板'],['duplicate','创建副本'],['download','下载为'],['translate','翻译为']],
  [['print','打印']],
  [['version','另存为版本']],
  [['info','文档信息'],['mentions','提及的人'],['history','历史记录'],['comments','历史评论']],
  [['report','举报']],
  [['delete','删除']]
];
const icons={
  width:'M3 4v12m14-12v12 M5 10h10 M7 8l-2 2 2 2m6-4 2 2-2 2',
  presentation:'M2 3h16v10H2z M10 13v3m-4 2 4-2 4 2',followComments:'M2 3h16v10H9l-5 4v-4H2z M6 7h8',
  search:'M13 9a5 5 0 1 1-10 0 5 5 0 0 1 10 0z M12 13l5 5',
  translateEnglish:'M2 5h10 M7 2v3 M4 7c1 3 4 6 7 7 M10 5c0 4-3 8-7 10 M12 17l3-8 3 8 M13 14h4',
  widgets:'M3 3h5v5H3z M12 3h5v5h-5z M3 12h5v5H3z M12 14.5h5 M14.5 12v5',
  other:'M3 10h1m5 0h1m5 0h1',
  follow:'M4 14h12l-2-3V8a4 4 0 0 0-8 0v3z M8 17h4',shortcut:'M3 4h6l2 2h6v9H9 M3 15l6-6 M5 9h4v4',
  move:'M2 5h7l2 2h7v10H2z M6 11h7m-3-3 3 3-3 3', pin:'m6 3 8 0-1 5 3 3H4l3-3z M10 11v6',
  favorite:'m10 2 2.4 5 5.4.8-4 3.9.9 5.4-4.7-2.6-4.8 2.6.9-5.4-4-3.9 5.4-.8z',
  template:'M4 3h12v14H4z M7 6h6 M7 9h6 M7 12h3', duplicate:'M7 7h9v10H7z M4 13V3h9',
  download:'M10 2v10 M6 8l4 4 4-4 M3 14v3h14v-3',translate:'M2 5h10 M7 2v3 M4 7c1 3 4 6 7 7 M10 5c0 4-3 8-7 10 M12 17l3-8 3 8 M13 14h4',
  print:'M5 7V3h10v4 M5 14H2V7h16v7h-3 M5 11h10v6H5z', version:'M3 3h11l3 3v11H3z M6 3v5h7V3 M6 17v-6h8v6',
  info:'M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M10 9v5 M10 6v.5',
  mentions:'M14 7v5c0 3 4 2 4-2a8 8 0 1 0-4 7 M14 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  history:'M3 10a7 7 0 1 1 2 5 M2 5v5h5 M10 5v5l3 2',comments:'M2 3h16v11H9l-5 3v-3H2z M5 7h10 M5 10h7',
  report:'M4 18V3c4-3 7 3 12 0v9c-5 3-8-3-12 0',delete:'M3 5h14 M7 5V3h6v2 M5 5l1 12h8l1-12 M8 8v6 M12 8v6'
};


export function mountSheetMore({header,guest,library,controller,path,request,signal,currentFile,fileName,canEdit,canCopy,history,download,copy,info,getRevision,deleted,notice,word}) {
  const trigger=header.querySelector('[data-office-more]'),picker=trigger.parentElement,menu=picker.querySelector('[role=menu]');
  const sub=document.createElement('div'),buttons=new Map(),follow=document.createElement('span');
  sub.className='office-sheet-submenu';sub.setAttribute('role','menu');sub.hidden=true;picker.append(sub);
  menu.classList.add('office-sheet-more');menu.replaceChildren();
  follow.className='office-follow-switch';follow.setAttribute('role','switch');follow.setAttribute('aria-label','关注文档更新');
  let parent=null, epoch=0, subscribed=false, subscriptionReady=false, writing=false;
  const libraryCommands=['pin','favorite','template','delete','move','shortcut'];
  function button(id,label,container) {
    const b=document.createElement('button');
    b.type='button';b.tabIndex=-1;b.dataset.command=id;b.setAttribute('role','menuitem');
    if(icons[id]) b.innerHTML='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+icons[id]+'"/></svg>';
    const name=document.createElement('span');name.textContent=label;b.append(name);container.append(b);return b;
  }
  for(const group of word?.groups || groups) {
    const section=document.createElement('div');section.setAttribute('role','group');menu.append(section);
    for(const [id,label] of group) {
      const b=button(id,label,section);buttons.set(id,b);
      if(word && id==='shortcut'){
        const hint=document.createElement('span');hint.className='word-shortcut-help';hint.textContent='?';
        hint.title='在其他文件夹中创建此文档的快捷方式';hint.setAttribute('aria-hidden','true');b.append(hint);
      }
      if(['history','duplicate'].includes(id))b.setAttribute('data-office-'+id,'');
      if(id==='follow'){b.setAttribute('aria-label',label);b.append(follow);}
      if(id==='followComments'){const toggle=follow.cloneNode();toggle.setAttribute('aria-label',label);b.setAttribute('aria-label',label);b.append(toggle);}
      if(word ? word.submenus.has(id) : ['download','translate'].includes(id)){b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');}
      if(word?.primary(id)){
        const options=document.createElement('span');options.className='word-more-options';options.dataset.openOptions='';options.setAttribute('aria-hidden','true');
        options.title='选择目标语言';b.classList.add('word-more-primary');b.append(options);
      }
    }
  }
  let commentSubscribed=false,commentReady=false,writingComment=false;
  function update() {
    const flags=library?.state()||{};
    for(const [id,b] of buttons) {
      const label=word?.label(id);if(label)b.querySelector('span').textContent=label;
      b.hidden=Boolean(guest && !['width','presentation','search','download','translate','translateEnglish','print','info','mentions','comments'].includes(id));
      const lacksPermission=id==='move' && !flags.canManage || id==='delete' && !flags.canDelete;
      b.disabled=libraryCommands.includes(id)&&(!library||lacksPermission||(id==='template'&&!flags.canTemplate)) ||
        id==='duplicate'&&!canCopy() || id==='version'&&!canEdit() || id==='history'&&!history ||
        id==='download'&&!download || id==='follow'&&(!subscriptionReady||writing) ||
        id==='followComments'&&(!commentReady||writingComment) || Boolean(word?.disabled(id));
    }
    for(const section of menu.children)section.hidden=[...section.children].every(b=>b.hidden);
    buttons.get('pin').querySelector('span').textContent=flags.pinned?'从“置顶”中移除':'添加到“置顶”';
    buttons.get('favorite').querySelector('span').textContent=flags.favorite?'取消收藏':'添加到收藏';
    follow.setAttribute('aria-checked',String(subscribed));
    buttons.get('followComments')?.querySelector('[role=switch]').setAttribute('aria-checked',String(commentSubscribed));
  }
  const enabled=panel=>[...panel.querySelectorAll('button:not([hidden]):not(:disabled)')];
  function closeSub(){if(parent)parent.setAttribute('aria-expanded','false');parent=null;sub.hidden=true;}
  function close(restore=false){
    ++epoch;closeSub();menu.hidden=true;trigger.setAttribute('aria-expanded','false');
    if(restore)trigger.focus({preventScroll:true});
  }
  async function open(last=false) {
    const version=++epoch;
    menu.hidden=false;trigger.setAttribute('aria-expanded','true');update();
    const items=enabled(menu);(last?items.at(-1):items[0])?.focus({preventScroll:true});
    if(guest)return;
    if(word && !writingComment)void request(path+'/comment-subscription',{cache:'no-store',signal}).then(result=>{
      if(version===epoch&&!writingComment&&!signal.aborted){commentSubscribed=Boolean(result.subscribed);commentReady=true;update();}
    }).catch(()=>{if(version===epoch){commentReady=false;update();}});
    if(writing)return;
    try {
      const result=await request(path+'/subscription',{cache:'no-store',signal});
      if(version!==epoch||signal.aborted||writing)return;
      subscribed=Boolean(result.subscribed);subscriptionReady=true;update();
    }catch(error){if(!signal.aborted && version===epoch){subscriptionReady=false;update();notice(error.message||'关注状态读取失败');}}
  }
  function positionSub(){
    if(!parent||sub.hidden)return;
    const a=parent.getBoundingClientRect(),box=menu.getBoundingClientRect(),w=sub.offsetWidth;
    const left=innerWidth-box.right>=w+6 ? box.right-1 : Math.min(box.left-w+1,innerWidth-w-6);
    sub.style.left=Math.max(6,left)+'px';
    const inset=sub.clientTop+parseFloat(getComputedStyle(sub).paddingTop);
    sub.style.top=Math.max(6,Math.min(a.top-inset,innerHeight-sub.offsetHeight-6))+'px';
  }
  function expand(b,focus=false){
    if(b.disabled||!b.hasAttribute('aria-haspopup')){closeSub();return;}
    if(parent!==b){
      closeSub();parent=b;b.setAttribute('aria-expanded','true');sub.replaceChildren();sub.setAttribute('aria-label',b.textContent);
      if(word){
        for(const [id,label,checked,kind] of word.submenus.get(b.dataset.command)()) {
          if(id===null){const caption=document.createElement('small');caption.textContent=label;sub.append(caption);continue;}
          const option=button(id,label,sub);
          if(kind==='switch'){
            const toggle=follow.cloneNode();toggle.setAttribute('aria-label',label);toggle.setAttribute('aria-checked',String(checked));option.append(toggle);
            option.setAttribute('aria-label',label);
          }else if(checked!==undefined){option.setAttribute('role','menuitemradio');option.setAttribute('aria-checked',String(checked));}
          option.disabled=word.disabled(id);
          if(word.reason?.(id))option.title=word.reason(id);
        }
      } else if(b.dataset.command==='download'){
        for(const [label,items] of [['表格下载为',[['xlsx','本地 Excel 表格(.xlsx)']]],['当前工作表下载为',[['png','图片(.png)'],['csv','本地 CSV 文件(.csv)']]]]){
          const caption=document.createElement('small');caption.textContent=label;sub.append(caption);
          for(const [id,title] of items)button(id,title,sub);
        }
      } else {
        if(controller().translationLanguage?.())button('lang-original','显示原文',sub);
        for(const [id,title] of documentLanguages)button('lang-'+id,title,sub);
      }
      sub.hidden=false;positionSub();
    }
    if(focus)enabled(sub)[0]?.focus();
  }
  async function act(b,options=false){
    const id=b.dataset.command;
    if(b.hasAttribute('aria-haspopup') && (!word?.primary(id)||options)){expand(b,true);return;}
    close(true);
    try {
      if(libraryCommands.includes(id)) {
        const result=await library.run(id,currentFile);
        if(result?.deleted&&!signal.aborted)deleted();
      } else if(id==='follow') {
        writing=true;
        const result=await request(path+'/subscription',{method:'PUT',body:{subscribed:!subscribed},signal});
        subscribed=Boolean(result.subscribed);
      } else if(id==='followComments') {
        writingComment=true;
        const result=await request(path+'/comment-subscription',{method:'PUT',body:{subscribed:!commentSubscribed},signal});
        commentSubscribed=Boolean(result.subscribed);
      } else if(id==='duplicate')await copy();
      else if(id==='info')info();
      else if(id==='history')await history(trigger);
      else if(id==='xlsx'||id==='docx'){const file=await currentFile();if(!signal.aborted&&!trigger.disabled)await download(file,fileName());}
      else if(word?.handles(id)) await word.run(id);
      else if(['png','print','csv'].includes(id))await controller().runFile(id);
      else if(id.startsWith('lang-'))await controller().translateView(id.slice(5));
      else if(id==='mentions'||id==='comments')controller().showSheetActivity(id);
      else if(id==='version'){
        const title=fileName().replace(/\.(xlsx|docx)$/i,'');
        const [{number},{promptVersionName}]=await Promise.all([
          request(path+'/versions/next-name',{cache:'no-store',signal}),import('./document-version-prompt.js?v=1')
        ]);
        if(!Number.isSafeInteger(number)||number<1)throw new Error('版本序号读取失败');
        const name=await promptVersionName(title,number,signal);
        if(name?.trim()&&!signal.aborted){
          const revision=await getRevision();
          await request(path+'/versions',{method:'POST',body:{revision,label:name.trim()},signal});if(!signal.aborted)notice('版本已保存');
        }
      } else if(id==='report'){
        const {openDocumentReport}=await import('./document-report.js?v=1');
        if(signal.aborted || trigger.disabled)return;
        const submitted=await openDocumentReport(form=>request(path+'/report',{method:'POST',body:form,signal}),signal);
        if(submitted&&!signal.aborted)notice('举报已提交给管理员审核');
      }
    }catch(error){if(!signal.aborted)notice(error.message||'操作失败，请重试');}
    finally{if(id==='follow')writing=false;if(id==='followComments')writingComment=false;if(!signal.aborted)update();}
  }
  trigger.onclick=()=>menu.hidden?void open():close();
  for(const panel of [menu,sub]) panel.onclick=e=>{
    const b=e.target.closest('button');if(b&&!b.disabled)void act(b,Boolean(e.target.closest('[data-open-options]')));
  };
  menu.onpointerover=e=>{
    const b=e.target.closest('button');
    if(!b || e.pointerType==='touch')return;
    const box=menu.getBoundingClientRect();
    // When the submenu must cover its parent, wait for a click or arrow key.
    if(Math.max(box.left,innerWidth-box.right)>=box.width+6)expand(b);
  };
  picker.onkeydown=e=>{
    if(menu.hidden){if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();void open(e.key==='ArrowUp');}return;}
    const withinSub=sub.contains(document.activeElement),current=withinSub?sub:menu;
    if(e.key==='Escape'||e.key==='ArrowLeft'&&withinSub){
      e.preventDefault();e.stopPropagation();
      if(withinSub){const b=parent;closeSub();b?.focus();}else close(true);
    }else if(e.key==='ArrowRight'&&!withinSub&&document.activeElement.hasAttribute('aria-haspopup')){
      e.preventDefault();expand(document.activeElement,true);
    }else if(['Home','End','ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();const items=enabled(current),i=items.indexOf(document.activeElement);
      const next=e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowDown'?1:items.length-1))%items.length;
      if(!withinSub)closeSub();items[next]?.focus();
    }
  };
  picker.addEventListener('focusout',e=>{if(!picker.contains(e.relatedTarget))close();});
  header.closest('dialog').addEventListener('pointerdown',e=>{if(!picker.contains(e.target))close();},{signal});
  window.addEventListener('resize',positionSub,{signal});menu.addEventListener('scroll',positionSub,{signal});
  return {close,ready:word?.ready};
}
