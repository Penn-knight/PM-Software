const paths = {
  freeze:'M3 4.5h14v12H3z M3 8h14 M7.5 4.5v12',
  conditions:'M3 4h14v12H3z M3 8h14 M8 4v12 M11 13l2-3 2 1',
  list:'M3 5h14M3 10h8M3 15h6m4-3 2.5 3 2.5-3',
  formula:'M15.5 4H5l6 6-6 6h10.5',
  more:'M3 10h.5m6 0h.5m6 0h.5'
};

function glyph(name) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',paths[name]);svg.append(path);
  return svg;
}

// The visible icon and the original select share a hit area and a single tab stop.
function selectTool(control,icon,label) {
  const wrapper=document.createElement('label');
  wrapper.className='sheet-ribbon-select';
  const caption=document.createElement('span');caption.textContent=label;
  caption.setAttribute('aria-hidden','true');
  wrapper.append(glyph(icon),caption,control);
  return wrapper;
}

export function mountSheetRibbon({toolbar,readOnly,filterButton,sortTool}) {
  const find=selector=>toolbar.querySelector(selector);
  const view=find('.sheet-view-tools'), edit=find('.sheet-edit-tools');
  const tools=document.createElement('div');
  tools.className='sheet-ribbon-data';tools.setAttribute('role','group');
  tools.setAttribute('aria-label','工作表数据工具');
  if(!readOnly)tools.append(selectTool(find('[data-sheet-freeze]'),'freeze','冻结'));
  else edit.append(find('[data-sheet-freeze]'));
  tools.append(filterButton);
  if(!readOnly){
    const condition=find('[data-sheet-conditions]');
    condition.prepend(glyph('conditions'));
    tools.append(sortTool,condition,selectTool(find('[aria-label="下拉列表"]'),'list','下拉列表'),
      selectTool(find('[aria-label="插入公式"]'),'formula','公式'));
  }
  // Keep the original controls alive when changing layout, including dirty filter inputs.
  if(!readOnly){
    const insertGroup=document.createElement('div');
    insertGroup.className='sheet-insert-tools sheet-ribbon-commands';
    const insert=find('[data-sheet-insert]');
    insert.parentElement.after(insertGroup);
    insertGroup.append(insert);
    find('[aria-label="行列与排序"]').remove();
    find('[data-sheet-data-tools]').remove();
  }
  view.remove();
  for(const control of [find('.sheet-menu-trigger'),find('[data-sheet-insert]'),...tools.children]){
    const icon=control?.querySelector('svg');
    if(!icon)continue;
    const row=document.createElement('span');
    row.className='sheet-command-icon';row.setAttribute('aria-hidden','true');
    icon.before(row);row.append(icon);
  }
  const right=toolbar.lastElementChild;
  const scroll=document.createElement('div');scroll.className='sheet-ribbon-scroll';
  toolbar.insertBefore(scroll,right);scroll.append(edit);scroll.hidden=readOnly;
  const more=document.createElement('button');
  more.type='button';more.className='sheet-more-trigger';more.hidden=true;
  more.append(glyph('more'),document.createTextNode('更多'));
  more.setAttribute('aria-expanded','false');tools.id=toolbar.id+'-data';
  more.setAttribute('aria-controls',tools.id);
  toolbar.insertBefore(more,right);toolbar.insertBefore(tools,right);
  const numberGroup=find('.sheet-number-tools');
  let compact=false,dataWidth=0,numberWidth=0;
  function place() {
    const b=more.getBoundingClientRect();
    tools.style.left=Math.max(4,Math.min(b.left,document.documentElement.clientWidth-tools.offsetWidth-4))+'px';
    tools.style.top=Math.max(4,Math.min(b.bottom+4,document.documentElement.clientHeight-tools.offsetHeight-4))+'px';
  }
  function layout() {
    if(!toolbar.clientWidth)return;
    // Include the static command groups in the measurement even when the strip scrolls.
    if(!compact){
      dataWidth=tools.offsetWidth;
      numberWidth=(numberGroup?.offsetWidth||0)+(parseFloat(getComputedStyle(edit).columnGap)||0);
    }
    const css=getComputedStyle(toolbar),gap=parseFloat(css.columnGap)||0;
    const insets=parseFloat(css.paddingInlineStart)+parseFloat(css.paddingInlineEnd)+gap*3;
    const shouldFold=!readOnly && toolbar.clientWidth < edit.offsetWidth + (compact?numberWidth:0) + right.offsetWidth
      + toolbar.firstElementChild.offsetWidth + dataWidth + insets;
    if(compact===shouldFold){if(compact&&tools.matches(':popover-open'))place();return;}
    compact=shouldFold;more.hidden=!compact;
    if(compact){
      tools.popover='auto';more.popoverTargetElement=tools;
      tools.prepend(numberGroup);
    }else{
      if(tools.matches(':popover-open'))tools.hidePopover();
      edit.append(numberGroup);more.popoverTargetElement=null;tools.removeAttribute('popover');
      tools.style.removeProperty('top');tools.style.removeProperty('left');
    }
  }
  more.onclick=e=>{
    e.preventDefault();
    if(tools.matches(':popover-open'))tools.hidePopover();
    else{tools.showPopover({source:more});place();}
  };
  tools.ontoggle=()=>more.setAttribute('aria-expanded',String(tools.matches(':popover-open')));
  const observer=new ResizeObserver(layout);
  observer.observe(toolbar);layout();
  return ()=>observer.disconnect();
}
