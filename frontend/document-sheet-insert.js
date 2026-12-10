import {openMacConfirm,openMacPrompt} from './mac-dialog.js?v=2';
import {inputCell} from './document-spreadsheet-model.js?v=9';

function safeTarget(value) {
  if(typeof value!=='string' || !value.trim())return '';
  try {
    const url=new URL(value);
    return ['https:','http:','mailto:'].includes(url.protocol)?url.href:'';
  }catch{return '';}
}

function externalLink(target,text) {
  const link=document.createElement('a');
  link.href=target;link.target='_blank';link.rel='noopener noreferrer';
  link.textContent=text;return link;
}

export function showCellLink(cell,source,value) {
  const target=safeTarget(source?.l?.Target);
  if(!target)return;
  const link=externalLink(target,value || target);
  link.tabIndex=-1;link.title='Ctrl / ⌘ + 单击打开链接';
  link.className='sheet-cell-link';
  link.onpointerdown=e=>{if(e.ctrlKey || e.metaKey)e.stopPropagation();};
  // A regular click selects the cell so it can still be edited or copied.
  link.onclick=e=>{
    if(!e.detail)return;
    e.preventDefault();
    if(e.ctrlKey || e.metaKey)window.open(target,'_blank','noopener,noreferrer');
  };
  cell.replaceChildren(link);
}

export function mountSheetInsert({editor,grid,current,keyAt,change,date1904,insertAxis,notes,onPivot,onChart,onPicture,onFloatingPicture,onSparkline,onAttachment,onDateReminder,onMemo,selectedKeys,notify}) {
  const trigger=document.createElement('button');
  trigger.type='button';trigger.setAttribute('aria-haspopup','menu');trigger.setAttribute('aria-expanded','false');
  trigger.dataset.sheetInsert='';
  trigger.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="10" r="6.5"/><path d="M9 7v6m-3-3h6"/></svg>插入';
  editor.querySelector('[data-action=clear-format]').after(trigger);
  const menu=document.createElement('div');
  menu.className='sheet-menu sheet-insert-menu';menu.popover='auto';
  menu.id=editor.querySelector('[role=toolbar]').id+'-insert';menu.setAttribute('role','menu');menu.setAttribute('aria-label','插入');
  trigger.setAttribute('aria-controls',menu.id);trigger.popoverTargetElement=menu;
  editor.append(menu);
  const items=document.createElement('div');items.className='sheet-menu-items';menu.append(items);
  const close=()=>{if(menu.matches(':popover-open'))menu.hidePopover();};

  async function editLink() {
    const sheet=current(),key=keyAt(),target=sheet.cells[key]?.l?.Target || '';
    const url=await openMacPrompt({title:target?'编辑链接':'插入链接',label:'链接地址',defaultValue:target,placeholder:'https://',
      confirmText:'保存',validate:value=>safeTarget(value.trim())?'':'请输入完整的网页地址或 mailto 邮件地址'});
    if(!url || !editor.isConnected || sheet!==current() || (sheet.cells[key]?.l?.Target||'')!==target)return;
    const next=safeTarget(url.trim());
    if(!next || next===target)return;
    change(()=>{
      const cell=sheet.cells[key] ||= {t:'z'};
      if(cell.t==='z' || (!cell.f && (cell.v==null || cell.v==='' || cell.v===target))) {
        cell.t='s';cell.v=next;
      }
      // Imported relationship metadata describes the old target.
      cell.l=cell.l?.Tooltip?{Target:next,Tooltip:cell.l.Tooltip}:{Target:next};
    });
    grid.focus({preventScroll:true});
  }
  async function insertDate(time,choose=false) {
    const now=new Date(),two=n=>String(n).padStart(2,'0');
    const sheet=current(),key=keyAt(),before=JSON.stringify(sheet.cells[key]);
    let iso=now.getFullYear()+'-'+two(now.getMonth()+1)+'-'+two(now.getDate());
    if(choose){
      iso=await openMacPrompt({title:'选择日期',label:'日期',inputType:'date',defaultValue:iso,confirmText:'插入日期',
        validate:value=>inputCell(value,null,date1904()).t==='n'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?'':'请选择有效日期'});
      if(!iso || !editor.isConnected || current()!==sheet || keyAt()!==key || before!==JSON.stringify(sheet.cells[key]))return;
    }
    const value=time?(now.getHours()*3600+now.getMinutes()*60+now.getSeconds())/86400:inputCell(iso,null,date1904()).v;
    change(()=>{
      const cell=sheet.cells[key] ||= {};
      Object.assign(cell,{t:'n',v:value,z:time?'hh:mm:ss':'yyyy-mm-dd'});
      delete cell.f;delete cell.F;delete cell.w;delete cell.checkbox;
    });
    grid.focus({preventScroll:true});
  }
  async function insertCheckboxes() {
    const sheet=current(),targets=[];
    selectedKeys(key=>targets.push([key,JSON.stringify(sheet.cells[key])]));
    if(!targets.length)return;
    if(targets.some(([key])=>sheet.cells[key]?.f || sheet.cells[key]?.F)){notify('选区含公式，请只选择普通单元格');return;}
    const filled=targets.some(([key])=>{const c=sheet.cells[key];return c?.t!=='b' && c?.v!=null && c.v!=='';});
    if(filled && !await openMacConfirm({title:'插入复选框？',message:'已有文本或数字将替换为未勾选的复选框。',confirmText:'插入复选框'}))return;
    if(!editor.isConnected || current()!==sheet || targets.some(([key,before])=>before!==JSON.stringify(sheet.cells[key])))return;
    if(targets.every(([key])=>sheet.cells[key]?.checkbox))return;
    change(()=>{
      for(const [key] of targets) {
        const c=sheet.cells[key] ||= {};
        if(c.t!=='b')c.v=false;
        c.t='b';c.checkbox=true;delete c.w;
      }
    });
    grid.focus({preventScroll:true});
  }
  function command(label,run) {
    const button=document.createElement('button');
    button.type='button';button.tabIndex=-1;button.setAttribute('role','menuitem');button.textContent=label;
    button.onclick=()=>{close();run();};
    items.append(button);
  }
  function separator() {const line=document.createElement('hr');line.setAttribute('role','separator');items.append(line);}
  const quickActions={
    '链接':editLink,'选择日期':()=>insertDate(false,true),'当前日期':()=>insertDate(false),'当前时间':()=>insertDate(true),'复选框':insertCheckboxes,
    '下拉列表':()=>{
      const picker=editor.querySelector('[aria-label="下拉列表"]');
      picker.value='edit';picker.dispatchEvent(new Event('change',{bubbles:true}));
    },
    '日期提醒':onDateReminder,'图片':onPicture,'浮动图片':onFloatingPicture,'图表':onChart,'迷你图':onSparkline,'数据透视表':onPivot,'附件':onAttachment,'备注':onMemo,'批注':notes,
  };
  function open() {
    items.replaceChildren();
    const sheet=current(),key=keyAt(),cell=sheet.cells[key],target=safeTarget(cell?.l?.Target);
    function group(labels){for(const label of labels)if(quickActions[label])command(label,quickActions[label]);}
    group(['复选框','下拉列表','选择日期','当前日期','当前时间','日期提醒']);
    if(cell?.reminder)command('移除日期提醒',()=>{if(current()===sheet && sheet.cells[key]===cell)change(()=>{delete cell.reminder;});});
    separator();
    group(['图片','浮动图片','图表','迷你图','数据透视表','附件']);
    if(cell?.picture)command('移除图片',()=>{if(current()===sheet && sheet.cells[key]===cell)change(()=>{delete cell.picture;});});
    if(cell?.sparkline)command('移除迷你图',()=>{if(current()===sheet && sheet.cells[key]===cell)change(()=>{delete cell.sparkline;});});
    if(cell?.attachment)command('移除附件',()=>{if(current()===sheet && sheet.cells[key]===cell)change(()=>{delete cell.attachment;});});
    command(cell?.l?'编辑链接':'链接',editLink);
    if(target) {
      const link=externalLink(target,'打开链接');
      link.setAttribute('role','menuitem');link.tabIndex=-1;link.onclick=()=>{close();grid.focus({preventScroll:true});};
      items.append(link);
    }
    if(cell?.l)command('移除链接',()=>{
      if(current()===sheet && sheet.cells[key]===cell && cell.l)change(()=>{delete cell.l;});
      grid.focus({preventScroll:true});
    });
    separator();
    command('工作表',()=>editor.querySelector('[data-action=add-sheet]').click());
    command('在上方插入行',()=>insertAxis('row',false));
    command('在下方插入行',()=>insertAxis('row',true));
    command('在左侧插入列',()=>insertAxis('column',false));
    command('在右侧插入列',()=>insertAxis('column',true));
    if(onMemo)command(cell?.memo?'编辑备注':'备注',onMemo);
    command('批注',notes);
    menu.showPopover({source:trigger});
    const box=trigger.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(box.left,document.documentElement.clientWidth-menu.offsetWidth-4))+'px';
    menu.style.top=Math.max(4,Math.min(box.bottom+4,document.documentElement.clientHeight-menu.offsetHeight-4))+'px';
    items.firstElementChild.focus({preventScroll:true});
  }
  trigger.onclick=e=>{e.preventDefault();if(menu.matches(':popover-open'))close();else open();};
  trigger.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();open();}};
  menu.ontoggle=e=>trigger.setAttribute('aria-expanded',String(e.newState==='open'));
  menu.onkeydown=e=>{
    if(e.key==='Escape'||e.key==='Tab'){
      close();trigger.focus({preventScroll:true});
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();}
      return;
    }
    const commands=[...items.querySelectorAll('[role=menuitem]')],index=commands.indexOf(e.target);
    const next={ArrowDown:(index+1)%commands.length,ArrowUp:(index+commands.length-1)%commands.length,Home:0,End:commands.length-1}[e.key];
    if(next!==undefined){e.preventDefault();commands[next].focus({preventScroll:true});}
  };
  grid.addEventListener('keydown',e=>{
    if(e.target===grid && (e.ctrlKey||e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase()==='k'){
      e.preventDefault();void editLink();
    }
  });
  return {close,run:label=>quickActions[label]?.()};
}
