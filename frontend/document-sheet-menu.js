// The ribbon and the menu invoke the same controls so both use the current sheet selection.
const groups = [
  ['表格', [
    {label:'下载为 Excel 工作簿', file:'xlsx', viewing:true},
    {label:'下载当前工作表为 CSV', file:'csv', viewing:true},
    {label:'下载当前工作表为图片 (.png)', file:'png', viewing:true},
    {label:'打印当前工作表', file:'print', viewing:true},
    {label:'页面设置', file:'page-setup', viewing:true},
    {label:'历史版本', file:'history', viewing:true},
    {label:'历史评论', file:'comments', viewing:true},
    {label:'历史编辑记录', file:'edits', viewing:true},
  ]],
  ['编辑', [
    {label:'撤销', selector:'[data-action=undo]'},
    {label:'重做', selector:'[data-action=redo]'},
    {label:'剪切', clip:'cut'},
    {label:'复制', clip:'copy', viewing:true},
    {label:'复制为图片', clip:'image', viewing:true},
    {label:'粘贴', clip:'paste'},
    {label:'仅粘贴值', clip:'values'},
    {label:'仅粘贴格式', clip:'formats'},
    {label:'仅粘贴公式', clip:'formulas'},
    {label:'仅粘贴数据验证', clip:'validations'},
    {label:'将行与列转置', clip:'transpose'},
    {label:'删除选中行', structure:'delete-row'},
    {label:'删除选中列', structure:'delete-column'},
    {label:'删除单元格，右侧单元格左移', structure:'shift-left'},
    {label:'删除单元格，下方单元格上移', structure:'shift-up'},
    {label:'查找和替换', viewLabel:'查找', selector:'[data-sheet-find]', viewing:true},
  ]],
  ['插入', [
    {label:'工作表', selector:'[data-action=add-sheet]'},
    {label:'在上方插入行', structure:'insert-row'},
    {label:'在下方插入行', structure:'insert-row-after'},
    {label:'在左侧插入列', structure:'insert-column'},
    {label:'在右侧插入列', structure:'insert-column-after'},
    {label:'插入单元格，现有单元格右移', structure:'shift-right'},
    {label:'插入单元格，现有单元格下移', structure:'shift-down'},
    ...['复选框','下拉列表','选择日期','当前日期','当前时间','日期提醒','图片','浮动图片','图表','迷你图','数据透视表','链接','附件','备注'].map(label=>({label,insert:label})),
    {label:'评论', selector:'[data-sheet-notes]'},
  ]],
  ['格式', [
    {label:'设置单元格数字格式', structure:'number'},
    {label:'加粗', selector:'[data-style=bold]'},
    {label:'斜体', selector:'[data-style=italic]'},
    {label:'下划线', selector:'[data-style=underline]'},
    {label:'删除线', selector:'[data-style=strike]'},
    {label:'自动对齐', data:'align-auto'},
    {label:'左对齐', selector:'[data-horizontal=left]'},
    {label:'居中对齐', selector:'[data-horizontal=center]'},
    {label:'右对齐', selector:'[data-horizontal=right]'},
    {label:'顶部对齐', selector:'[data-vertical=top]'},
    {label:'垂直居中', selector:'[data-vertical=center]'},
    {label:'底部对齐', selector:'[data-vertical=bottom]'},
    {label:'文本溢出', selector:'[data-flow=overflow]'},
    {label:'截断文本', selector:'[data-flow=clip]'},
    {label:'自动换行', selector:'[data-flow=wrap]'},
    {label:'合并选区', selector:'[data-sheet-merge]', value:'merge'},
    {label:'按行横向合并', selector:'[data-sheet-merge]', value:'across'},
    {label:'按列纵向合并', selector:'[data-sheet-merge]', value:'down'},
    {label:'拆分单元格', selector:'[data-sheet-merge]', value:'split'},
    {label:'格式刷', selector:'[data-action=paint-format]'},
    {label:'清除格式', selector:'[data-action=clear-format]'},
    {label:'条件格式', selector:'[data-sheet-conditions]'},
    {label:'高亮重复值', data:'duplicates'},
    {label:'设置行高', structure:'row-height'},
    {label:'设置列宽', structure:'column-width'},
    {label:'自动行高', structure:'auto-height'},
    {label:'列宽自适应', structure:'auto-width'},
  ]],
  ['数据', [
    {label:'筛选行', data:'quick-filter', viewing:true},
    {label:'按列筛选', selector:'[data-sheet-filter-button]', viewing:true},
    {label:'新建筛选视图', data:'filter-view', viewing:true},
    {label:'按当前列升序', selector:'[data-sheet-sort]', value:'asc'},
    {label:'按当前列降序', selector:'[data-sheet-sort]', value:'desc'},
    {label:'自定义排序', selector:'[data-sheet-sort]', value:'custom'},
    {label:'设置保护范围', structure:'protect'},
    {label:'分列', data:'split'},
    {label:'数据验证', data:'validation', viewing:true},
    {label:'清理首尾空格', data:'trim'},
    {label:'删除重复项', structure:'duplicates'},
    {label:'数据透视表', insert:'数据透视表'},
    {label:'设置下拉列表', selector:'[aria-label="下拉列表"]', value:'edit'},
    {label:'插入函数…', selector:'[aria-label="插入公式"]', value:'library'},
  ]],
  ['查看', [
    {label:'高亮所在行列', option:'highlightRowColumn', viewing:true},
    {label:'网格线', option:'gridlines', viewing:true},
    {label:'查找替换', viewLabel:'查找', selector:'[data-sheet-find]', viewing:true},
    {label:'查看批注', selector:'[data-sheet-notes]', viewing:true},
    {label:'冻结至当前行', selector:'[data-sheet-freeze]', value:'selection-row'},
    {label:'冻结至当前列', selector:'[data-sheet-freeze]', value:'selection-col'},
    {label:'冻结首行和首列', selector:'[data-sheet-freeze]', value:'both'},
    {label:'冻结至当前行列', selector:'[data-sheet-freeze]', value:'selection'},
    {label:'取消冻结', selector:'[data-sheet-freeze]', value:'none'},
    {label:'收起/展开工具栏', selector:'[data-ribbon-collapse]', viewing:true},
    {label:'缩放…', view:'zoom', viewing:true},
    {label:'查看图表', chart:true, viewing:true},
    {label:'全屏模式', view:'fullscreen', viewing:true},
  ]],
  ['帮助', [{label:'键盘快捷键',view:'shortcuts',viewing:true}]],
];

export function mountSheetMenu({editor,toolbar,readOnly,getViewOptions,setViewOption,runDataAction,runInsertAction,runStructure,runView,runFile,runClipboard,runChart,hasHistory}) {
  const trigger=document.createElement('button');
  trigger.className='sheet-menu-trigger';
  trigger.type='button';
  trigger.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="10" r="7"/><path d="M6 7.5h6M6 10h6M6 12.5h4"/></svg><span>菜单</span>';
  trigger.setAttribute('aria-haspopup','menu');
  trigger.setAttribute('aria-expanded','false');
  toolbar.prepend(trigger);

  // A native popover stays above the scrollable ribbon and dismisses on outside clicks.
  const panel=document.createElement('div');
  panel.className='sheet-menu sheet-main-menu';
  panel.id=toolbar.id+'-menu';
  panel.popover='auto';
  trigger.popoverTargetElement=panel;
  panel.innerHTML='<div class="sheet-menu-groups" role="menu" aria-label="工作表菜单"></div><div class="sheet-menu-items" role="menu"></div>';
  editor.append(panel);
  const categories=panel.firstElementChild, commands=panel.lastElementChild;
  commands.id=panel.id+'-commands';
  const actions={data:runDataAction,insert:runInsertAction,structure:runStructure,view:runView,file:runFile,clip:runClipboard,chart:runChart};
  trigger.setAttribute('aria-controls',panel.id);
  let current;

  function item(text) {
    const button=document.createElement('button');
    button.type='button';
    button.tabIndex=-1;
    button.setAttribute('role','menuitem');
    button.textContent=text;
    return button;
  }
  function place() {
    const bounds=trigger.getBoundingClientRect();
    // Keep categories under the pointer as longer command lists open.
    const categoryHeight=categories.scrollHeight + panel.offsetHeight - categories.offsetHeight;
    panel.style.left='clamp(4px, '+bounds.left+'px, calc(100vw - '+(panel.offsetWidth+4)+'px))';
    panel.style.setProperty('--sheet-menu-top','clamp(4px, '+(bounds.bottom+4)+'px, calc(100dvh - '+(categoryHeight+4)+'px))');
  }
  function close(refocus=false) {
    if(panel.matches(':popover-open'))panel.hidePopover();
    trigger.setAttribute('aria-expanded','false');
    if(refocus)trigger.focus({preventScroll:true});
  }
  function showCategory(category,label,entries) {
    current=category;
    for(const other of categories.children)other.setAttribute('aria-expanded',String(other===current));
    commands.setAttribute('aria-label',label+'命令');
    commands.replaceChildren();
    for(const entry of entries){
      const command=item(readOnly && entry.viewLabel ? entry.viewLabel : entry.label);
      const control=entry.selector&&editor.querySelector(entry.selector);
      const action=Object.keys(actions).find(name=>Object.hasOwn(entry,name));
      if(entry.option){
        command.setAttribute('role','menuitemcheckbox');
        command.setAttribute('aria-checked',String(getViewOptions()[entry.option]));
        command.onclick=()=>{
          const checked=setViewOption(entry.option,!getViewOptions()[entry.option]);
          command.setAttribute('aria-checked',String(checked));
        };
      }else if(action){
        if(entry.file==='history'&&!hasHistory)continue;
        command.onclick=()=>{close(true);actions[action](entry[action]);};
      }else if(control && !control.hidden){
        command.disabled=control.disabled;
        if(control.hasAttribute('aria-pressed')){
          command.setAttribute('role','menuitemcheckbox');
          command.setAttribute('aria-checked',control.getAttribute('aria-pressed'));
        }
        command.onclick=()=>{
          close(true);
          if(entry.value!==undefined){
            control.value=entry.value;
            control.dispatchEvent(new Event('change',{bubbles:true}));
          }else control.click();
        };
      }else continue;
      commands.append(command);
    }
    commands.scrollTop=0;
  }
  function open() {
    categories.replaceChildren();
    for(const [label,entries] of groups){
      const allowed=entries.filter(entry=>!readOnly||entry.viewing);
      if(!allowed.length)continue;
      const category=item(label);
      category.setAttribute('aria-haspopup','menu');
      category.setAttribute('aria-controls',commands.id);
      category.onfocus=()=>showCategory(category,label,allowed);
      category.onpointerenter=event=>{if(event.pointerType==='mouse'&&category!==current)category.focus();};
      category.onclick=()=>{
        showCategory(category,label,allowed);
        commands.querySelector('button:not(:disabled)')?.focus();
      };
      categories.append(category);
    }
    panel.showPopover({source:trigger});
    trigger.setAttribute('aria-expanded','true');
    categories.firstElementChild.focus({preventScroll:true});
    place();
  }
  trigger.onclick=e=>{e.preventDefault();if(panel.matches(':popover-open'))close(true);else open();};
  trigger.onkeydown=e=>{
    if(e.key==='ArrowDown' || e.key==='ArrowUp'){
      e.preventDefault();open();
      if(e.key==='ArrowUp')categories.lastElementChild.focus();
    }
  };
  panel.ontoggle=e=>trigger.setAttribute('aria-expanded',String(e.newState==='open'));
  panel.onkeydown=e=>{
    const target=e.target, side=target.parentElement;
    if(e.key==='Escape' || e.key==='Tab'){
      close(true);
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault();}
      return;
    }
    if(side!==categories && side!==commands)return;
    const items=[...side.querySelectorAll('button:not(:disabled)')];
    const index=items.indexOf(target);
    let next;
    if(e.key==='ArrowDown')next=items[(index+1)%items.length];
    if(e.key==='ArrowUp')next=items[(index+items.length-1)%items.length];
    if(e.key==='Home')next=items[0];
    if(e.key==='End')next=items.at(-1);
    if(e.key==='ArrowRight' && side===categories)next=commands.querySelector('button:not(:disabled)');
    if(e.key==='ArrowLeft' && side===commands)next=current;
    if(next){e.preventDefault();next.focus();}
  };
}
