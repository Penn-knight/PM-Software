const item=(label,id,shortcut)=>({label,id,shortcut});
const section=(label,items)=>({label,items});
export function gridCommands(axis,size,span,canShow,grouped,rect){
  const row=axis==='row', name=row?'行':'列',dim=row?'行高':'列宽';
  const insert=(a,dir)=>item('向'+dir+'插入 '+(axis?span:a==='row'?rect.bottom-rect.top+1:rect.right-rect.left+1)+' '+(a==='row'?'行':'列'),'insert-'+a+'-'+dir);
  const insertRows=[insert('row','上'),insert('row','下')],insertCols=[insert('column','左'),insert('column','右')];
  const delRow=item('删除行','delete-row'),delCol=item('删除列','delete-column');
  return [
    item('复制','copy','Ctrl+C'),item('复制为图片','image'),item('剪切','cut','Ctrl+X'),item('粘贴','paste','Ctrl+V'),
    section('选择性粘贴',[item('仅粘贴值','values','Ctrl+Shift+V'),item('仅粘贴格式','formats','Ctrl+Alt+V'),item('仅粘贴公式','formulas'),item('仅粘贴数据验证','validations'),item('将行与列转置','transpose')]),
    ...(axis?[...(row?insertRows:insertCols),item(dim+'设为 '+size+' 像素…','size'),item(dim+'自适应','fit'),row?delRow:delCol,item('隐藏'+name,'hide'),...(canShow?[item('取消隐藏'+name,'show')]:[])]:[
      section('插入',[...insertRows,...insertCols,item('插入单元格，现有单元格右移','right'),item('插入单元格，现有单元格下移','down')]),
      section('删除',[delRow,delCol,item('删除单元格，下方单元格上移','up'),item('删除单元格，右侧单元格左移','left')])]),
    section('清除',[item('清除内容','clear-content'),item('清除格式','clear-format'),item('清除全部','clear-all'),item('清除数据验证','clear-validation')]),
    item('查看单元格详情','details'),item('设置单元格数字格式','number'),
    ...(axis==='column'?[section('排序',[item('升序','asc'),item('降序','desc'),item('自定义排序','custom')])]:[]),
    item('复制选区链接','link'),...(axis?[item('合并单元格','merge')]:[]),item('设置保护范围','protect'),
    ...(axis?[item(grouped?'取消分组':'分组','group')]:[item('添加评论','comment','Ctrl+Alt+M'),item('添加备注','note','Shift+F2')]),
    item('数据验证','validation'),item('删除重复项','duplicates'),...(!axis?[item('单元格历史记录','history')]:[])
  ];
}

export function mountGridMenu({editor,grid,prepare,run,enabled}){
  const menu=document.createElement('div');
  menu.className='sheet-context-menu';menu.popover='auto';menu.setAttribute('role','menu');editor.append(menu);
  let child,parentButton,context;
  function closeChild(){child?.remove();child=null;parentButton?.setAttribute('aria-expanded','false');parentButton=null;}
  function close(){closeChild();if(menu.matches(':popover-open'))menu.hidePopover();}
  function place(panel,x,y){
    const view=document.documentElement;
    panel.style.left=Math.max(4,Math.min(x,view.clientWidth-panel.offsetWidth-4))+'px';
    panel.style.top=Math.max(4,Math.min(y,view.clientHeight-panel.offsetHeight-4))+'px';
  }
  function fill(panel,items){
    for(const command of items){
      const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');
      button.textContent=command.label;button.disabled=!command.items&&!enabled(command.id);
      if(command.shortcut||command.items){const hint=document.createElement('span');hint.setAttribute('aria-hidden','true');hint.textContent=command.shortcut||'›';button.append(hint);}
      if(panel===menu && ['插入','删除','清除','查看单元格详情','复制选区链接','设置保护范围','单元格历史记录'].includes(command.label) ||
          panel===menu && command.id?.startsWith('insert-') && ['上','左'].includes(command.id.slice(-1)))button.classList.add('sheet-menu-section-start');
      panel.append(button);
      if(command.items){
        button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
        const open=focus=>{
          if(child && parentButton===button){if(focus)child.querySelector('button:enabled')?.focus();return;}
          closeChild();parentButton=button;button.setAttribute('aria-expanded','true');child=document.createElement('div');child.className=menu.className;child.popover='manual';child.setAttribute('role','menu');menu.append(child);
          fill(child,command.items);child.showPopover();
          const b=button.getBoundingClientRect();place(child,b.right+child.offsetWidth+4>innerWidth?b.left-child.offsetWidth:b.right,b.top);
          if(focus)child.querySelector('button:enabled')?.focus();
        };
        button.onmouseenter=()=>open(false);button.onclick=()=>open(true);
        button.onkeydown=e=>{if(e.key==='ArrowRight'){e.preventDefault();open(true);}};
      }else{
        if(panel===menu)button.onmouseenter=closeChild;
        button.onclick=()=>{close();grid.focus({preventScroll:true});run(command.id,context);};
      }
    }
  }
  function open(target,x,y){
    close();context=prepare(target);if(!context)return;
    menu.replaceChildren();menu.setAttribute('aria-label',context.label);
    fill(menu,context.items);menu.showPopover();place(menu,x,y);menu.querySelector('button:enabled')?.focus({preventScroll:true});
  }
  menu.onkeydown=e=>{
    const panel=e.target.closest('[role=menu]'),buttons=[...panel.children].filter(n=>n.tagName==='BUTTON'&&!n.disabled);
    const i=buttons.indexOf(document.activeElement);
    if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();e.stopPropagation();close();grid.focus();return;}
    if(e.key==='ArrowLeft'&&child){const origin=parentButton;closeChild();origin?.focus();return;}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();buttons[(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}
  };
  menu.addEventListener('beforetoggle',e=>{if(e.newState==='closed')closeChild();});
  grid.addEventListener('scroll',close,{passive:true});
  grid.addEventListener('contextmenu',e=>{const t=e.target.closest('.sheet-heading,[data-address]');if(!t)return;e.preventDefault();open(t,e.clientX,e.clientY);});
  grid.addEventListener('keydown',e=>{if(e.target!==grid||!(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'))return;
    const t=grid.querySelector('.sheet-heading[aria-selected=true],.sheet-active');if(t){e.preventDefault();const b=t.getBoundingClientRect();open(t,b.left,b.bottom);}
  });
  return close;
}

