import {sheetPalette} from './document-sheet-palette.js?v=1';

export function updateSheetReferences(sheets,oldName,newName) {
  const escaped=oldName.replaceAll("'","''"),old=oldName.toLowerCase();
  const token=/"(?:[^"]|"")*"|'(?:[^']|'')+'!|(?<![\p{L}\p{N}_.\]])[\p{L}\p{N}_.]+!/gu;
  function rewrite(formula) {
    return formula.replace(token,match=>{
      if(match.startsWith('"'))return match;
      const sheet=match.slice(0,-1);
      if(sheet.toLowerCase()!==old && sheet.toLowerCase()!=="'"+escaped.toLowerCase()+"'")return match;
      return newName===null?'#REF!':"'"+newName.replaceAll("'","''")+"'!";
    });
  }
  for(const sheet of sheets)for(const cell of Object.values(sheet.cells)){
    if(cell.f)cell.f=rewrite(cell.f);
    if(cell.l?.Target?.startsWith('#'))cell.l.Target=rewrite(cell.l.Target);
  }
}

export function renameTabInline(tab,siblings,commit,done) {
  const input=document.createElement('input'),oldName=tab.textContent;
  input.type='text';input.value=oldName;input.dataset.sheet=tab.dataset.sheet;
  input.className='sheet-tab-rename';input.setAttribute('aria-label','工作表名称');
  input.style.width=Math.max(86,tab.offsetWidth)+'px';
  let editing=true;
  function finish(save,focus=false) {
    if(!editing)return;
    const name=input.value.trim(),isDifferent=name!==oldName;
    let error='';
    if(!name || name.length>31 || /[\[\]:*?/\\]/.test(name) || /^'|'$/.test(name))error='请输入有效的工作表名称（最多 31 个字符）';
    else if(isDifferent && siblings().some(sheet=>sheet.name.toLowerCase()===name.toLowerCase()))error='工作表名称已被使用';
    if(save && error && focus){input.setCustomValidity(error);input.reportValidity();return;}
    editing=false;done();input.replaceWith(tab);
    if(focus)tab.focus({preventScroll:true});
    if(save&&!error&&isDifferent)commit(name);
  }
  input.oninput=()=>input.setCustomValidity('');
  input.onkeydown=e=>{
    e.stopPropagation();
    if(e.isComposing)return;
    if(e.key==='Escape'||e.key==='Enter'){e.preventDefault();finish(e.key==='Enter',true);}
  };
  input.onblur=()=>finish(true);
  tab.replaceWith(input);input.focus();input.select();
  return ()=>finish(false);
}

function colorMenu(parent,item,selected,apply) {
  const palette=document.createElement('div');
  palette.className='sheet-tab-colors';palette.popover='auto';
  palette.setAttribute('role','menu');palette.setAttribute('aria-label','工作表标签颜色');
  parent.append(palette);
  function button(label,fn) {
    const el=document.createElement('button');
    el.type='button';el.tabIndex=-1;el.setAttribute('role','menuitem');
    el.textContent=label;el.onclick=fn;return el;
  }
  const reset=button('恢复默认',()=>apply('')),grid=document.createElement('div');
  grid.className='sheet-tab-swatches';
  palette.append(reset,grid);
  for(const color of sheetPalette){
    const swatch=button('',()=>apply(color));
    swatch.style.setProperty('--swatch',color);
    swatch.setAttribute('aria-label',color);swatch.title=color;
    swatch.setAttribute('role','menuitemradio');
    swatch.setAttribute('aria-checked',String(color===selected?.toUpperCase()));
    grid.append(swatch);
  }
  const custom=document.createElement('input');
  custom.type='color';custom.value=selected||'#3370ff';custom.hidden=true;
  custom.onchange=()=>apply(custom.value.toUpperCase());
  palette.append(button('更多颜色',()=>custom.click()),custom);
  item.setAttribute('aria-haspopup','menu');item.setAttribute('aria-expanded','false');
  const open=focus=>{
    if(!palette.matches(':popover-open'))palette.showPopover({source:item});
    const rect=parent.getBoundingClientRect(),edge=4,viewport=document.documentElement;
    let x=rect.right;
    if(x+palette.offsetWidth>viewport.clientWidth-edge)x=rect.left-palette.offsetWidth;
    palette.style.left=Math.max(edge,Math.min(x,viewport.clientWidth-palette.offsetWidth-edge))+'px';
    palette.style.top=Math.max(edge,Math.min(item.getBoundingClientRect().top,viewport.clientHeight-palette.offsetHeight-edge))+'px';
    item.setAttribute('aria-expanded','true');
    if(focus)(grid.querySelector('[aria-checked=true]')||reset).focus();
  };
  const close=()=>{if(palette.matches(':popover-open'))palette.hidePopover();};
  palette.addEventListener('beforetoggle',e=>{if(e.newState==='closed')item.setAttribute('aria-expanded','false');});
  item.onmouseenter=()=>open(false);
  item.onclick=()=>open(true);
  item.onkeydown=e=>{if(e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();open(true);}};
  palette.onkeydown=e=>{
    e.stopPropagation();
    if(e.key==='ArrowLeft' && !grid.contains(e.target) || e.key==='Escape'){
      e.preventDefault();close();item.focus();return;
    }
    if(e.key==='Tab'){close();parent.hidePopover();return;}
    const all=[...palette.querySelectorAll('button')],i=all.indexOf(document.activeElement);
    const step=grid.contains(e.target)?11:1;
    const next={ArrowRight:i+1,ArrowLeft:i-1,ArrowDown:i+step,ArrowUp:i-step,Home:0,End:all.length-1}[e.key];
    if(next!==undefined){e.preventDefault();all[Math.max(0,Math.min(next,all.length-1))].focus();}
  };
  return close;
}

export function mountSheetTabMenu({editor,tabs,activate,items,run}) {
  const panel=document.createElement('div');
  panel.className='sheet-tab-menu';
  panel.popover='auto';
  panel.id='tab-menu-'+crypto.getRandomValues(new Uint32Array(1))[0];
  panel.setAttribute('role','menu');
  panel.setAttribute('aria-label','工作表操作');
  panel.tabIndex=-1;
  editor.append(panel);
  let target=null;

  function close(restoreFocus=false) {
    if(!panel.matches(':popover-open'))return;
    panel.hidePopover();
    if(restoreFocus && target?.isConnected)target.focus({preventScroll:true});
  }
  function open(tab) {
    close();
    const id=tab.dataset.sheet;
    activate(id);
    // Switching sheets can replace the tab buttons. Anchor to the current element.
    tab=Array.from(tabs.children).find(node=>node.dataset.sheet===id);
    if(!tab)return;
    const commands=items(id);
    if(!commands.length)return;
    target=tab;
    panel.replaceChildren();
    let hideColors=()=>{};
    for(const command of commands){
      const item=document.createElement('button');
      item.type='button';item.tabIndex=-1;item.setAttribute('role','menuitem');
      item.textContent=command.label;item.disabled=!!command.disabled;
      if(command.title)item.title=command.title;
      panel.append(item);
      if(command.value==='color' && !command.disabled){
        hideColors=colorMenu(panel,item,command.color,color=>{close(true);run('color',tab.dataset.sheet,color);});
      }else{
        item.onmouseenter=()=>hideColors();
        item.onfocus=()=>hideColors();
        item.onclick=()=>{close(true);run(command.value,tab.dataset.sheet);};
      }
    }
    panel.showPopover({source:tab});
    tab.setAttribute('aria-expanded','true');
    const viewport=document.documentElement;
    const rect=tab.getBoundingClientRect();
    panel.style.left=Math.max(4,Math.min(rect.left,viewport.clientWidth-panel.offsetWidth-4))+'px';
    panel.style.top=Math.max(4,Math.min(rect.bottom+2,viewport.clientHeight-panel.offsetHeight-4))+'px';
    (panel.querySelector(':scope > button:enabled')||panel).focus({preventScroll:true});
  }
  panel.addEventListener('beforetoggle',e=>{
    if(e.newState==='closed')target?.setAttribute('aria-expanded','false');
  });
  tabs.addEventListener('contextmenu',e=>{
    const tab=e.target.closest('[role=tab]');
    if(!tab)return;
    e.preventDefault();
    open(tab);
  });
  tabs.addEventListener('keydown',e=>{
    const tab=e.target.closest('[role=tab]');
    if(!tab || !(e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey))return;
    e.preventDefault();
    open(tab);
  });
  panel.onkeydown=e=>{
    if(e.key==='Escape' || e.key==='Tab'){
      close(true);
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault();}
      return;
    }
    const buttons=[...panel.querySelectorAll(':scope > button:enabled')],index=buttons.indexOf(document.activeElement);
    if(!buttons.length)return;
    const next={ArrowDown:(index+1)%buttons.length,ArrowUp:(index+buttons.length-1)%buttons.length,Home:0,End:buttons.length-1}[e.key];
    if(next!==undefined){e.preventDefault();buttons[next].focus();}
  };
  return {id:panel.id,close};
}
