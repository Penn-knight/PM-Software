export function mountOfficeMenus({dialog,sheet,closeSheetMore,changeMode}) {
  const morePicker=dialog.querySelector('.office-more-picker');
  const moreButton=morePicker.querySelector('button');
  if (sheet) {
    return {update(_value,_canEdit,ready) {
      moreButton.disabled=!ready;
      closeSheetMore();
    }};
  }
  const modePicker=dialog.querySelector('.office-mode-picker');
  const modeButton=modePicker.querySelector('button');
  const valueLabel=modeButton.querySelector('span');
  const modeIcon=modeButton.querySelector('path');
  const editIcon=modeIcon.getAttribute('d');
  const modes=modePicker.querySelector('[role="menu"]');
  const moreMenu=morePicker.querySelector('[role="menu"]');
  const choices=[
    {value:'edit',title:'编辑',hint:'可编辑文档',icon:editIcon},
    {value:'suggest',title:'修订',hint:'提出修改建议',icon:'M10 3H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-5 M7 7H5.8 M7 10H5.8 M10 14l.7-3.3 5.9-6a1.1 1.1 0 0 1 1.6 1.6l-6 6z'},
    {value:'read',title:'阅读',hint:'仅查看或评论文档',icon:'M1.5 10s3-5.5 8.5-5.5 8.5 5.5 8.5 5.5-3 5.5-8.5 5.5S1.5 10 1.5 10z M12.4 10a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 1 1 4.8 0z'}
  ];
  modeButton.setAttribute('aria-label','文档模式');
  modes.id='office-document-modes';
  modeButton.setAttribute('aria-controls',modes.id);
  modes.setAttribute('aria-label','选择文档模式');
  for (const {value,title,hint,icon} of choices) {
    const item=document.createElement('button'),detail=document.createElement('small');
    item.type='button';item.value=value;item.tabIndex=-1;
    item.setAttribute('role','menuitemradio');item.setAttribute('aria-label',title);
    const text=document.createElement('span'),name=document.createElement('span');
    name.textContent=title;detail.textContent=hint;detail.id='office-mode-hint-'+value;
    item.setAttribute('aria-describedby',detail.id);
    const glyph=modeIcon.parentElement.cloneNode(true);
    glyph.querySelector('path').setAttribute('d',icon);
    text.className='office-mode-text';text.append(name,detail);item.append(glyph,text);modes.append(item);
    item.onclick=()=>changeMode(value);
  }
  function bind(picker,trigger,menu) {
    const enabled=()=>[...menu.querySelectorAll('button:not(:disabled):not([hidden])')];
    function close(restore=false) {
      if (menu.hidden) return;
      menu.hidden=true;trigger.setAttribute('aria-expanded','false');
      if (restore) trigger.focus({preventScroll:true});
    }
    function open(last=false) {
      menu.hidden=false;trigger.setAttribute('aria-expanded','true');
      if(menu===modes)menu.style.left=Math.min(0,document.documentElement.clientWidth-trigger.getBoundingClientRect().left-menu.offsetWidth-4)+'px';
      const items=enabled();
      (last ? items.at(-1) : items.find(b=>b.getAttribute('aria-checked')==='true') || items[0])?.focus();
    }
    trigger.onclick=()=>menu.hidden?open():close();
    menu.addEventListener('click',event=>{if(event.target.closest('button'))close(menu.contains(document.activeElement));});
    picker.addEventListener('focusout',event=>{if(!picker.contains(event.relatedTarget))close();});
    dialog.addEventListener('pointerdown',event=>{if(!picker.contains(event.target))close();});
    picker.onkeydown=event=>{
      if(event.key==='Escape' && !menu.hidden) {event.preventDefault();event.stopPropagation();close(true);return;}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
      event.preventDefault();
      if(menu.hidden){open(event.key==='ArrowUp' || event.key==='End');return;}
      const items=enabled(),index=items.indexOf(document.activeElement);
      const next=event.key==='Home'?0:event.key==='End'?items.length-1:
        (index+(event.key==='ArrowDown'?1:items.length-1))%items.length;
      items[next]?.focus();
    };
    return close;
  }
  const closeModes=bind(modePicker,modeButton,modes),closeMore=closeSheetMore || bind(morePicker,moreButton,moreMenu);
  function update(value,canEdit,ready) {
    const {title,icon}=choices.find(choice=>choice.value===value);
    valueLabel.textContent=ready?title:'模式';
    modeButton.setAttribute('aria-description',ready?'当前模式：'+title:'');
    modeIcon.setAttribute('d',icon);
    modeButton.dataset.mode=value;modeButton.disabled=!ready;moreButton.disabled=!ready;
    for(const item of modes.children) {
      item.disabled=!canEdit && item.value!=='read';
      item.setAttribute('aria-checked',String(item.value===value));
    }
    closeModes();closeMore();
  }
  update('read',false,false);
  return {update};
}
