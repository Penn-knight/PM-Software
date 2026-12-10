import {wordInsertIcon} from './document-word-insert.js?v=11';
import {createCallout} from './document-word-callout.js?v=1';
import {toggleTableHeader,distributeTableColumns} from './document-word-table.js?v=6';

const types=[['p','正文'],['h1','标题 1'],['h2','标题 2'],['h3','标题 3'],['ol','有序列表'],['ul','无序列表'],['task','任务'],['pre','代码块'],['blockquote','引用'],['callout','高亮块'],['sync','同步块']];
const alignments=[['left','左对齐'],['center','居中对齐'],['right','右对齐']];
const inks=[['黑','#1f2329'],['灰','#8f959e'],['红','#d83931'],['橙','#de7802'],['黄','#dc9b04'],['绿','#2ea121'],['蓝','#245bdb'],['紫','#6425d0']];
const fills=[['默认','#fff'],['浅灰','rgba(239,240,241,.6)'],['红','#fde2e2'],['橙','#feead2'],['黄','#ffffcc'],['绿','#d9f5d6'],['蓝','#e1eaff'],['紫','#ece2fe'],
  ['灰','rgba(222,224,227,.7)'],['深灰','rgba(187,191,196,.5)'],['深红','#fbbfbc'],['深橙','#fed4a4'],['深黄','#fffca3'],['深绿','#b7edb1'],['深蓝','#bacefd'],['深紫','#cdb2fa']];
const iconMarkup={
  '问问豆包':'<path d="M6.5 2C3.3 4.6 2 7.2 2 10a2.5 2.5 0 1 0 2.5-2.5c-.7 0-1.2.2-1.7.5M14 2c-3.2 2.6-4.5 5.2-4.5 8a2.5 2.5 0 1 0 2.5-2.5c-.7 0-1.2.2-1.7.5"/>',
  '同步块':'<rect x="2.2" y="2.4" width="7.2" height="7.2" rx="1.6"/><path d="M9.6 6.4h2.6a1.6 1.6 0 0 1 1.6 1.6v4.2a1.6 1.6 0 0 1-1.6 1.6H8a1.6 1.6 0 0 1-1.6-1.6V9.6"/>',
  '缩进':'<path d="M2.2 3.4h11.6M7.2 8h6.6M2.2 12.6h11.6"/><path d="M2.4 6 5.5 8 2.4 10z" fill="currentColor" stroke="none"/>',
  '缩进和对齐':'<path d="M2 2.5h12M2 5.5h7M2 8.5h11M2 11.5h8M2 14h12"/>',
  '颜色':'<path d="M8 2a6 6 0 1 0 0 12c2 0 2-1 1.2-2.2-.4-.7.2-1.6 1.4-1.6H12c2 0 3-1.3 2-3.8M6 5.3h.1M4.3 8.2h.1M7.2 10.3h.1M9 8l4.4-5"/>',
  '在下方添加':'<rect x="2.4" y="2.4" width="11.2" height="11.2" rx="2.2"/><path d="M8 5.2v5.6M5.2 8h5.6"/>',
  '评论':'<path d="M2 2.5h12v8H9l-2 2.5-2-2.5H2zM5 6h6"/>',
  '复制':'<rect x="3" y="5.2" width="7.8" height="8.4" rx="1.4"/><path d="M5.6 5.2V3.6a1.4 1.4 0 0 1 1.4-1.4h4.8a1.4 1.4 0 0 1 1.4 1.4v6.8a1.4 1.4 0 0 1-1.4 1.4h-1"/>',
  '剪切':'<circle cx="4.5" cy="11.5" r="2"/><circle cx="11.5" cy="11.5" r="2"/><path d="M6 10 11.8 2.6M10 10 4.2 2.6"/>',
  '删除':'<path d="M2.4 4.2h11.2M5.8 4.2V2.7a.7.7 0 0 1 .7-.7h3a.7.7 0 0 1 .7.7v1.5M4 4.2l.5 8.6a1 1 0 0 0 1 .9h5a1 1 0 0 0 1-.9l.5-8.6M6.6 6.8v4.3M9.4 6.8v4.3"/>',
  '翻译':'<path d="M1 8a7 7 0 0 1 12-4l1 2M15 8a7 7 0 0 1-12 4l-1-2M5.8 10l2-5h.6l2 5M6.5 8.5h3"/>',
  '分享':'<path d="M2.2 3.5h11.2M2.2 7.2h7.6M2.2 10.9h4.6M8.2 13.2c.5-2.1 2-3.5 4.8-3.5M11.1 7.8l2.4 1.9-2.4 2"/>',
  '保存为模板':'<path d="M5.6 12.2H4.2a2.4 2.4 0 0 1-.4-4.7 3 3 0 0 1 5.6-1.3M11.8 4.2a2.2 2.2 0 1 1-2.2 2.2 2.2 2.2 0 0 1 2.2-2.2zM9.8 7.6 13.8 13.5H5.8z"/>',
  '复制链接':'<path d="M6.4 9.6 9.6 6.4M7.2 11.4l-1.5 1.5a2.4 2.4 0 1 1-3.4-3.4l1.5-1.5M8.8 4.6l1.5-1.5a2.4 2.4 0 1 1 3.4 3.4l-1.5 1.5"/>',
  '标题行':'<rect x="2.2" y="2.6" width="11.6" height="3.6" rx="0.8" fill="currentColor" fill-opacity="0.32" stroke="none"/><rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.6"/><path d="M2.2 6.2h11.6M2.2 9.8h11.6M6.1 6.2v7.2M9.9 6.2v7.2"/>',
  '标题列':'<rect x="2.2" y="2.6" width="3.8" height="10.8" rx="0.8" fill="currentColor" fill-opacity="0.32" stroke="none"/><rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.6"/><path d="M6 2.6v10.8M9.9 2.6v10.8M6 6.2h7.8M6 9.8h7.8"/>',
  '均分列宽':'<rect x="2.4" y="8.8" width="11.2" height="4.2" rx="1"/><path d="M3 5h10M4.7 3.4 3 5l1.7 1.6M11.3 3.4 13 5l-1.7 1.6"/>'
};
function icon(name){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('aria-hidden','true');svg.setAttribute('viewBox','0 0 16 16');
  svg.innerHTML=iconMarkup[name] || '';return svg;
}
function makeHandleTableIcon(){
  const span=document.createElement('span');
  span.className='word-insert-icon word-insert-vector word-block-table-icon';
  span.setAttribute('aria-hidden','true');
  span.innerHTML='<svg viewBox="0 0 20 20" focusable="false"><rect x="2.5" y="3" width="15" height="4.4" rx="1.2" fill="currentColor" fill-opacity="0.22" stroke="none"/><rect x="2.5" y="3" width="15" height="14" rx="2.3"/><path d="M2.5 7.4h15M2.5 12.2h15M7.6 7.4v9.6"/></svg>';
  return span;
}
const isRegularTable=el=>Boolean(el?.matches?.('table:not([data-word-columns]):not([data-word-sheet])'));

function newBlock(tag){
  if(tag==='callout')return createCallout();
  if(tag==='sync'){
    const block=document.createElement('div');block.dataset.wordSync=crypto.randomUUID?.() || ('sync-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
    block.append(document.createElement('br'));return block;
  }
  if(tag==='task'){
    const block=document.createElement('p'),input=document.createElement('input');
    input.type='checkbox';input.setAttribute('aria-label','完成待办');
    block.append(input,document.createTextNode(' '));return block;
  }
  const el=document.createElement(tag);
  el.append(document.createElement('br'));
  return el;
}

function blockType(block){
  if(block.hasAttribute('data-word-callout'))return 'callout';
  if(block.hasAttribute('data-word-sync'))return 'sync';
  if(block.matches('p') && block.firstElementChild?.matches('input[type=checkbox]'))return 'task';
  return block.localName;
}
function convert(block,tag){
  const oldType=blockType(block);
  if(oldType===tag)return block;
  const out=['callout','sync','task'].includes(tag)?newBlock(tag):document.createElement(tag);
  if(block.dataset.blockId)out.dataset.blockId=block.dataset.blockId;
  if(oldType!=='callout' && tag!=='callout')out.style.cssText=block.style.cssText;
  if(oldType==='task')block.firstElementChild.remove();
  if(oldType==='callout'){
    const body=block.querySelector('[data-word-callout-body]');
    if(body)block.replaceChildren(...body.childNodes);
  }
  if(tag==='callout' || tag==='sync' || tag==='task'){
    if(tag==='callout'){
      const body=out.querySelector('[data-word-callout-body]');
      if(block.matches('p,h1,h2,h3,h4,h5,h6,blockquote,pre'))body.firstElementChild.replaceChildren(...block.childNodes);
      else if(block.matches('ul,ol'))body.replaceChildren(block.cloneNode(true));
      else body.replaceChildren(...block.childNodes);
      for(const child of body.querySelectorAll('[data-block-id]'))child.removeAttribute('data-block-id');
    }else{
      if(tag==='sync')out.replaceChildren();
      if(block.matches('ul,ol') && tag==='sync'){const list=block.cloneNode(true);list.removeAttribute('data-block-id');out.append(list);}
      else if(block.matches('ul,ol') || oldType==='callout')out.append(block.innerText);
      else out.append(...block.childNodes);
    }
    block.replaceWith(out);return out;
  }
  if(oldType==='callout' && block.children.length===1 && block.firstElementChild.matches('p'))block.replaceChildren(...block.firstElementChild.childNodes);
  const wasList=block.matches('ul,ol'),isList=tag==='ul' || tag==='ol';
  if(tag==='pre'){out.textContent=block.innerText;}
  else if(isList && !wasList){const li=document.createElement('li');li.append(...block.childNodes);out.append(li);}
  else if(wasList && !isList){
    const next=[];
    for(const item of [...block.children]){
      const para=next.length?document.createElement(tag):out;
      para.style.cssText=block.style.cssText;
      next.push(para);
      for(const child of [...item.childNodes]) {
        if(child.nodeType===1 && child.matches('ul,ol'))next.push(child);else para.append(child);
      }
    }
    if(next.length){block.replaceWith(...next);return out;}
  }else out.append(...block.childNodes);
  if(!out.hasChildNodes())out.append(document.createElement('br'));
  block.replaceWith(out);return out;
}

export function mountWordBlockMenu({workspace,page,scroll,readOnly,canComment=!readOnly,changed,comment,clipboardHTML,clipboardLink,onBlockAction}) {
  let target=null,targetID='',main=null,sub=null,opener=null,previousSelection=null,openTable=null;
  const events=new AbortController(), options={signal:events.signal};
  const handle=document.createElement('button');handle.type='button';handle.className='word-block-handle';handle.hidden=true;
  handle.setAttribute('aria-label','段落操作');handle.setAttribute('aria-haspopup','menu');handle.setAttribute('aria-expanded','false');
  handle.title='段落操作（Shift+F10）';
  const typeMark=document.createElement('span');
  const typeLabels=new Map([...types,['table','表格'],['hr','分割线']]);
  typeMark.className='word-block-type';typeMark.setAttribute('aria-hidden','true');
  handle.append(typeMark);
  handle.insertAdjacentHTML('beforeend','<svg class="word-block-grip" viewBox="0 0 10 16" aria-hidden="true" fill="currentColor"><circle cx="3" cy="4" r="1.05"/><circle cx="7" cy="4" r="1.05"/><circle cx="3" cy="8" r="1.05"/><circle cx="7" cy="8" r="1.05"/><circle cx="3" cy="12" r="1.05"/><circle cx="7" cy="12" r="1.05"/></svg>');
  const message=document.createElement('span');message.className='word-block-message';message.setAttribute('role','status');message.hidden=true;
  const highlight=document.createElement('div'),dropLine=document.createElement('div');
  highlight.className='word-block-highlight';dropLine.className='word-block-drop-line';
  for(const overlay of [highlight,dropLine]){overlay.hidden=true;overlay.setAttribute('aria-hidden','true');}
  workspace.append(handle,highlight,dropLine,message);
  function blockOf(node){
    let el=node?.nodeType===1?node:node?.parentElement;
    const cell=el?.closest('td,th');
    if(cell && page.contains(cell) && cell.isContentEditable){
      const parentTable=cell.closest('table');
      if(parentTable?.matches('[data-word-columns]')){
        const line=el.closest('p,div');
        if(line && cell.contains(line) && isInsertLine(line))return line;
        if(isInsertLine(cell))return cell;
      }
    }
    while(el && el!==page && el.parentElement!==page)el=el.parentElement;
    return el?.parentElement===page?el:null;
  }
  function isInsertLine(el){return el.matches('p,div,td,th') && !el.matches('[data-word-sync],[data-word-sync-reference]') && !el.textContent.trim() && [...el.children].every(child=>child.matches('br'));}
  function current(){return target && page.contains(target)?target:[...page.children].find(el=>el.dataset.blockId===targetID);}
  function track(block){
    if(!block)return;target=block;targetID=block.dataset.blockId;position();
  }
  function closeSub(){
    page.dispatchEvent(new Event('word-insert-below-close'));
    sub?.remove();sub=null;opener?.setAttribute('aria-expanded','false');opener=null;
    if(main)main.hidden=false;
  }
  function close(returnFocus=false,{keepTableSelection=false}={}){
    closeSub();main?.remove();main=null;handle.setAttribute('aria-expanded','false');
    highlight.hidden=true;
    const prevTable=openTable;openTable=null;
    if(prevTable && !keepTableSelection){
      page.dispatchEvent(new CustomEvent('word-table-clear-selection',{detail:{table:prevTable}}));
    }
    if(returnFocus){
      page.focus({preventScroll:true});
      if(previousSelection && page.contains(previousSelection.commonAncestorContainer)) {
        const s=getSelection();s.removeAllRanges();s.addRange(previousSelection);
      }else if(current()) getSelection().collapse(current(),0);
    }
    previousSelection=null;
  }
  function fitPanel(panel,x,y) {
    const w=panel.offsetWidth,h=panel.offsetHeight;
    panel.style.left=Math.max(4,Math.min(x,window.innerWidth-w-4))+'px';
    panel.style.top=Math.max(4,Math.min(y,window.innerHeight-h-4))+'px';
  }
  function placeSub(){
    if(!sub || !opener)return;
    if(window.innerWidth<620){
      main.hidden=false;
      const parentRect=main.getBoundingClientRect();
      main.hidden=true;fitPanel(sub,parentRect.left,parentRect.top);return;
    }
    main.hidden=false;
    const row=opener.getBoundingClientRect(), bounds=main.getBoundingClientRect();
    fitPanel(sub,bounds.right+sub.offsetWidth+8<=innerWidth?bounds.right+3:bounds.left-sub.offsetWidth-3,row.top);
  }
  function position(){
    const block=current(), area=scroll.getBoundingClientRect();
    const box=block?.getBoundingClientRect();
    if(!box || box.bottom<=area.top || box.top>=area.bottom || !page.isConnected){handle.hidden=true;if(main)close();return;}
    target=block;handle.hidden=false;
    const insert=!readOnly && isInsertLine(block);
    handle.classList.toggle('word-block-add',insert);
    const type=blockType(block),image=block.matches('img')?block:block.firstElementChild?.matches('img:only-child') && block.firstElementChild;
    let label=typeLabels.get(type) || (/^h[4-6]$/.test(type)?type.toUpperCase():'正文');
    if(image)label=image.hasAttribute('data-word-drawing')?image.title.replace(/^编辑/,''):'图片';
    else if(block.hasAttribute('data-word-sheet'))label='电子表格';
    else if(block.hasAttribute('data-word-columns'))label='分栏';
    else if(block.hasAttribute('data-word-base'))label='表格';
    else if(block.hasAttribute('data-word-poll'))label='投票';
    else if(block.hasAttribute('data-word-sync-reference'))label='同步块';
    else if(block.dataset.teamType)label=block.dataset.teamType;
    const regularTable=isRegularTable(block);
    const iconKey=regularTable?'__table__':label;
    if(typeMark.dataset.label!==iconKey){
      typeMark.dataset.label=iconKey;
      typeMark.dataset.tableIcon=regularTable?'1':'';
      if(regularTable)typeMark.replaceChildren(makeHandleTableIcon());
      else if(label==='正文' || /^H[4-6]$/.test(label))typeMark.textContent=label==='正文'?'T':label;
      else typeMark.replaceChildren(wordInsertIcon(label,true,'基础'));
    }
    handle.dataset.blockKind=regularTable?'table':'block';
    handle.setAttribute('aria-label',insert?'插入内容块':(regularTable?'表格操作':'段落操作'));
    handle.title=insert?'插入内容块':(regularTable?'表格操作（点击选中整个表格）':'段落操作（Shift+F10）');
    const y=regularTable
      ? Math.min(area.bottom-handle.offsetHeight,Math.max(area.top,box.top-handle.offsetHeight-10))
      : Math.min(area.bottom-handle.offsetHeight,Math.max(area.top,box.top));
    const x=regularTable
      ? Math.max(area.left+2,box.left-handle.offsetWidth-12)
      : Math.max(area.left+2,box.left-handle.offsetWidth-(insert?4:7));
    handle.style.left=x+'px';handle.style.top=y+'px';
    if(main){
      if(regularTable){
        highlight.hidden=true;
      }else{
        Object.assign(highlight.style,{left:box.left+'px',top:Math.max(area.top,box.top)+'px',width:box.width+'px',height:Math.max(0,Math.min(box.bottom,area.bottom)-Math.max(box.top,area.top))+'px'});
        highlight.hidden=false;
      }
      main.hidden=false;
      const below=y+handle.offsetHeight+4, bottom=Math.min(window.innerHeight,area.bottom)-16;
      const above=bottom-below<132 && y-area.top>bottom-below;
      main.style.maxHeight=Math.max(48,above?y-area.top-8:bottom-below)+'px';
      fitPanel(main,x,above?y-main.offsetHeight-4:below);placeSub();
    }
  }
  function focusBlock(block,atStart=true){
    if(!block)return;
    page.focus({preventScroll:true});
    const range=document.createRange();range.selectNodeContents(block);range.collapse(atStart);
    const s=getSelection();s.removeAllRanges();s.addRange(range);track(block);
  }
  function modify(block,action){
    close();if(readOnly || !block?.isConnected)return;
    const next=action() || block;changed();focusBlock(next);
  }
  function remove(block){
    let next=block.nextElementSibling || block.previousElementSibling;
    if(!next){next=newBlock('p');block.after(next);}
    block.remove();return next;
  }
  async function copy(block,cut) {
    close();
    const original=block.outerHTML;
    const html=!cut && clipboardHTML ? clipboardHTML(block) : original;
    const text=!cut && clipboardLink?.(html) || block.innerText;
    let copied=false;
    try {
      if(navigator.clipboard?.write && window.ClipboardItem){
        await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([text],{type:'text/plain'}),'text/html':new Blob([html],{type:'text/html'})})]);copied=true;
      }else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);copied=true;}
    }catch{}
    if(!copied && block.isConnected) {
      page.focus();const r=document.createRange();r.selectNodeContents(block);
      const s=getSelection();s.removeAllRanges();s.addRange(r);
      try{copied=document.execCommand('copy');}catch{}
    }
    if(!copied){message.textContent='已选中段落，请使用系统复制快捷键。';message.hidden=false;return;}
    if(cut && !readOnly && block.parentElement===page && block.outerHTML===original)modify(block,()=>remove(block));
  }
  function item(panel,label,run,{disabled=false,parent=false,active=false,back=false,toggle=false}={}){
    const btn=document.createElement('button');btn.type='button';btn.textContent=label;
    btn.setAttribute('role',toggle?'menuitemcheckbox':(active?'menuitemradio':'menuitem'));btn.setAttribute('aria-label',label);
    if(toggle)btn.setAttribute('aria-checked',String(Boolean(active)));
    else if(active)btn.setAttribute('aria-checked','true');
    btn.disabled=disabled;if(parent){btn.setAttribute('aria-haspopup','menu');btn.setAttribute('aria-expanded','false');}
    if(back)btn.className='word-block-back';
    if(toggle)btn.classList.add('word-block-toggle');
    if(panel===main && iconMarkup[label])btn.prepend(icon(label));
    if(toggle){
      const sw=document.createElement('span');
      sw.className='word-block-switch';
      sw.setAttribute('aria-hidden','true');
      btn.append(sw);
    }
    btn.onclick=()=>run(btn,true);
    if(panel===main)btn.onpointerenter=e=>{if(e.pointerType==='mouse' && window.innerWidth>=620 && !btn.disabled){if(parent)run(btn,false);else closeSub();}};
    panel.append(btn);return btn;
  }
  function panel(label){
    const node=document.createElement('div');node.className='word-block-menu';node.setAttribute('role','menu');node.setAttribute('aria-label',label);workspace.append(node);
    node.onkeydown=e=>{
      const buttons=[...node.querySelectorAll('button:not(:disabled)')].filter(b=>b.getClientRects().length);
      const i=buttons.indexOf(document.activeElement);
      if(e.key==='Escape' || e.key==='ArrowLeft' && sub){
        e.preventDefault();e.stopPropagation();if(sub){const trigger=opener;closeSub();trigger?.focus();}else close(true);
      }else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
        e.preventDefault();(buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length])?.focus();
      }else if(e.key==='ArrowRight' && e.target.hasAttribute('aria-haspopup')){e.preventDefault();e.target.click();}
      else if(e.key==='Tab'){e.preventDefault();close(true);}
    };
    return node;
  }
  function openSub(trigger,keyboard,build){
    if(opener!==trigger){
      closeSub();opener=trigger;sub=panel(trigger.textContent);
      item(sub,'返回',()=>{const btn=opener;closeSub();btn.focus();},{back:true});
      build(sub);trigger.setAttribute('aria-expanded','true');placeSub();
    }
    if(keyboard)sub.querySelector('button:not(.word-block-back):not(:disabled)')?.focus();
  }
  function open(block,keyboard=false){
    if(!block || workspace.classList.contains('word-suggesting'))return;
    close();track(block);message.hidden=true;
    const s=getSelection();previousSelection=s?.rangeCount && page.contains(s.anchorNode)?s.getRangeAt(0).cloneRange():null;
    const regularTable=isRegularTable(block);
    main=panel(regularTable?'表格操作':'段落操作');handle.setAttribute('aria-expanded','true');
    main.classList.add('word-block-main');
    if(regularTable){
      main.classList.add('word-block-table-menu');
      openTable=block;
      page.dispatchEvent(new CustomEvent('word-table-select-all',{detail:{table:block,suppressToolbar:true}}));
    }
    function separator(){const line=document.createElement('div');line.setAttribute('role','separator');main.append(line);}
    function external(label,action){
      const btn=item(main,label,()=>{
        const selected=current();close();
        if(selected)Promise.resolve(onBlockAction(action,selected)).catch(error=>{
          message.textContent=error.message || '操作失败，请重试';message.hidden=false;
        });
      },{disabled:!onBlockAction});
      return btn;
    }
    function section(name,build,disabled=false){item(main,name,(btn,key)=>openSub(btn,key,build),{parent:true,disabled});}
    if(regularTable){
      if(!readOnly){
        item(main,'同步块',()=>{
          const tbl=current();
          if(!tbl)return;
          modify(tbl,()=>{
            const wrapper=newBlock('sync');
            wrapper.replaceChildren();
            if(tbl.dataset.blockId){wrapper.dataset.blockId=tbl.dataset.blockId;delete tbl.dataset.blockId;}
            tbl.replaceWith(wrapper);
            wrapper.append(tbl);
            return wrapper;
          });
          message.textContent='已转为同步块';message.hidden=false;
        });
        separator();
        section('缩进',node=>{
          for(const [delta,name] of [[1,'增加缩进'],[-1,'减少缩进']]){
            const old=parseFloat(block.style.marginLeft)||0;
            item(node,name,()=>modify(current(),()=>{
              const tbl=current();
              tbl.style.marginLeft=Math.min(288,Math.max(0,(parseFloat(tbl.style.marginLeft)||0)+delta*24))+'pt';
              page.dispatchEvent(new Event('word-table-refresh-chrome'));
              return tbl;
            }),{disabled:delta<0?old<=0:old>=288});
          }
        });
        separator();
        item(main,'剪切',()=>{const el=current();if(el)void copy(el,true);});
      }
      item(main,'复制',()=>{const el=current();if(el)void copy(el,false);});
      if(!readOnly){
        item(main,'删除',()=>modify(current(),()=>remove(current())));
        separator();
        external('分享','share');
        external('保存为模板','template');
      }
      external('复制链接','link');
      if(!readOnly){
        separator();
        item(main,'标题行',btn=>{
          const tbl=current();if(!tbl)return;
          const active=toggleTableHeader(tbl,'row');
          btn.setAttribute('aria-checked',String(active));
          changed();
          page.dispatchEvent(new Event('word-table-refresh-chrome'));
        },{toggle:true,active:block.dataset.headerRow==='1'});
        item(main,'标题列',btn=>{
          const tbl=current();if(!tbl)return;
          const active=toggleTableHeader(tbl,'col');
          btn.setAttribute('aria-checked',String(active));
          changed();
          page.dispatchEvent(new Event('word-table-refresh-chrome'));
        },{toggle:true,active:block.dataset.headerCol==='1'});
        item(main,'均分列宽',()=>{
          const tbl=current();if(!tbl)return;
          distributeTableColumns(tbl);
          changed();
          page.dispatchEvent(new Event('word-table-refresh-chrome'));
          close();
        });
        separator();
        item(main,'在下方添加',(btn,key)=>{
          if(btn.getAttribute('aria-expanded')!=='true')closeSub();
          page.dispatchEvent(new CustomEvent('word-insert-below',{detail:{block:current(),anchor:btn,keyboard:key,done:()=>close()}}));
        },{parent:true});
      }
      position();if(keyboard)main.querySelector('button:not(:disabled)')?.focus();
      return;
    }
    if(!readOnly){
      const assistant=item(main,'问问豆包',()=>{},{disabled:true});assistant.title='当前未接入豆包';
      separator();
      const quick=document.createElement('div');quick.className='word-block-quick';quick.setAttribute('role','group');quick.setAttribute('aria-label','快速转换段落');main.append(quick);
      const convertible=block.matches('p,h1,h2,h3,h4,h5,h6,ol,ul,pre,blockquote,[data-word-callout],[data-word-sync]') ||
        (block.matches('div') && !Object.keys(block.dataset).some(key=>key.startsWith('word')));
      for(const [tag,label] of types){
        const key=item(quick,label,()=>modify(current(),()=>convert(current(),tag)),{disabled:!convertible,active:blockType(block)===tag});
        key.setAttribute('aria-label','转换为'+label);key.title='转换为'+label;
        if(tag==='p')key.textContent='T';else key.replaceChildren(wordInsertIcon(label,true,'基础'));
      }
      separator();
      section('缩进和对齐',node=>{
        for(const [value,label] of alignments)item(node,label,()=>modify(current(),()=>{current().style.textAlign=value;}),{active:(current()?.style.textAlign || 'left')===value});
        for(const [delta,name] of [[1,'增加缩进'],[-1,'减少缩进']]){
          const old=parseFloat(block.style.marginLeft)||0;
          item(node,name,()=>modify(current(),()=>{current().style.marginLeft=Math.min(288,Math.max(0,(parseFloat(current().style.marginLeft)||0)+delta*24))+'pt';}),{disabled:delta<0?old<=0:old>=288});
        }
      });
      section('颜色',node=>{
        node.classList.add('word-block-colors');
        function paint(el,key,value){
          for(const child of el.querySelectorAll('[style],font[color]')){
            child.style[key]='';
            if(key==='color')child.removeAttribute('color');
          }
          el.style[key]=value;
        }
        for(const [key,label,colors] of [['color','字体颜色',inks],['backgroundColor','背景颜色',fills]]){
          const line=document.createElement('div'),caption=document.createElement('span');line.className='word-block-swatches';caption.textContent=label;line.append(caption);node.append(line);
          for(const [name,color] of colors){
            const b=item(line,label+' · '+name,()=>modify(current(),()=>paint(current(),key,name==='默认'?'':color)));
            b.title=b.textContent;b.textContent=key==='color'?'A':'';
            b.className=key==='color'?'word-block-ink':'word-block-fill';
            b.style.color=color;
            const value=block.style[key];
            b.setAttribute('aria-checked',String(value?value===b.style.color:name===colors[0][0]));
            b.setAttribute('role','menuitemradio');
          }
        }
        const reset=item(node,'恢复默认',()=>modify(current(),()=>{paint(current(),'color','');paint(current(),'backgroundColor','');}));
        reset.className='word-block-reset';
      });
      separator();
    }
    if(canComment)item(main,'评论',()=>{
      const el=current(),range=el && previousSelection?.intersectsNode(el)?previousSelection.cloneRange():null;
      close();if(el)void comment(el,range);
    });
    if(!readOnly)item(main,'剪切',()=>{const el=current();if(el)void copy(el,true);});
    item(main,'复制',()=>{const el=current();if(el)void copy(el,false);});
    if(!readOnly){
      external('翻译','translate');
      item(main,'删除',()=>modify(current(),()=>remove(current())));
      separator();
      external('分享','share');
      external('保存为模板','template');
    }
    external('复制链接','link');
    if(!readOnly){
      separator();
      item(main,'在下方添加',(btn,keyboard)=>{
        if(btn.getAttribute('aria-expanded')!=='true')closeSub();
        page.dispatchEvent(new CustomEvent('word-insert-below',{detail:{block:current(),anchor:btn,keyboard,done:()=>close()}}));
      },{parent:true});
    }
    position();if(keyboard)main.querySelector('button:not(:disabled)')?.focus();
  }
  let gesture=null,suppressClick=false;
  function dropTarget(x,y){
    const bounds=page.getBoundingClientRect(),view=scroll.getBoundingClientRect();
    if(!page.childElementCount || x<bounds.left-54 || x>bounds.right || y<Math.max(bounds.top,view.top) || y>Math.min(bounds.bottom,view.bottom))return null;
    let low=0,high=page.children.length;
    while(low<high){
      const middle=(low+high)>>>1,rect=page.children[middle].getBoundingClientRect();
      if(y<rect.top+rect.height/2)high=middle;else low=middle+1;
    }
    const before=page.children[low] || null;
    const top=before?before.getBoundingClientRect().top:page.lastElementChild.getBoundingClientRect().bottom;
    return {before,left:bounds.left,width:bounds.width,top};
  }
  handle.onpointerdown=e=>{
    if(e.button!==0 || !e.isPrimary)return;
    e.preventDefault();suppressClick=false;
    const block=current();
    if(readOnly || !block || block.parentElement!==page || handle.classList.contains('word-block-add'))return;
    gesture={id:e.pointerId,fromX:e.clientX,fromY:e.clientY,block,dragging:false};
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove=e=>{
    if(gesture?.id!==e.pointerId)return;
    if(!gesture.dragging){
      if(Math.hypot(e.clientX-gesture.fromX,e.clientY-gesture.fromY)<5)return;
      gesture.dragging=true;handle.dataset.dragging='';close();
    }
    const view=scroll.getBoundingClientRect();
    if(e.clientY<view.top+25)scroll.scrollBy(0,-16);
    else if(e.clientY>view.bottom-25)scroll.scrollBy(0,16);
    const dest=dropTarget(e.clientX,e.clientY);
    dropLine.hidden=!dest;
    if(dest)Object.assign(dropLine.style,{left:dest.left+'px',top:dest.top+'px',width:dest.width+'px'});
  };
  function endDrag(e){
    if(gesture?.id!==e.pointerId)return;
    const {block,dragging}=gesture;gesture=null;dropLine.hidden=true;delete handle.dataset.dragging;
    if(handle.hasPointerCapture(e.pointerId))handle.releasePointerCapture(e.pointerId);
    if(!dragging)return;
    suppressClick=true;
    const dest=e.type==='pointerup' && block.parentElement===page && dropTarget(e.clientX,e.clientY);
    if(dest && dest.before!==block && dest.before!==block.nextElementSibling){
      page.insertBefore(block,dest.before);changed();focusBlock(block);
    }
  }
  handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=endDrag;
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape' || e.defaultPrevented)return;
    if(gesture?.dragging){e.preventDefault();endDrag({pointerId:gesture.id});}
    else if(main){e.preventDefault();close(true);}
  },options);
  handle.onclick=e=>{
    if(suppressClick){suppressClick=false;return;}
    if(handle.classList.contains('word-block-add')){
      page.dispatchEvent(new CustomEvent('word-insert',{detail:{block:current(),anchor:handle}}));return;
    }
    if(main)close(true);else open(current(),e.detail===0);
  };
  page.addEventListener('word-block-menu-close',()=>{
    if(main)close(false,{keepTableSelection:true});
  },options);
  document.addEventListener('pointermove',e=>{
    if(main || gesture || handle.getAttribute('aria-expanded')==='true' || handle.contains(e.target))return;
    const block=blockOf(e.target);
    if(block){track(block);return;}
    const cur=current();
    if(e.target?.closest?.('.word-table-chrome, .word-table-sel-tools, .word-table-sel-popover')){
      if(isRegularTable(cur))return;
      const nearby=[...page.children].find(el=>{
        if(!isRegularTable(el))return false;
        const r=el.getBoundingClientRect();
        return e.clientX>=r.left-76 && e.clientX<=r.right+24 && e.clientY>=r.top-60 && e.clientY<=r.bottom+24;
      });
      if(nearby){track(nearby);return;}
    }
    const rect=cur?.getBoundingClientRect();
    const hRect=!handle.hidden?handle.getBoundingClientRect():null;
    if(rect && hRect){
      const minX=Math.min(hRect.left,rect.left)-14, maxX=Math.max(hRect.right,rect.right)+14;
      const minY=Math.min(hRect.top,rect.top)-14, maxY=Math.max(hRect.bottom,rect.bottom)+14;
      if(isRegularTable(cur) && e.clientX>=minX && e.clientX<=maxX && e.clientY>=minY && e.clientY<=maxY)return;
      if(!isRegularTable(cur) && e.clientX>=hRect.left-8 && e.clientX<=rect.left+4 && e.clientY>=Math.min(hRect.top,rect.top)-4 && e.clientY<=Math.max(hRect.bottom,rect.bottom)+4)return;
    }
    target=null;targetID='';handle.hidden=true;
  },options);
  document.addEventListener('selectionchange',()=>{if(!main && page.contains(getSelection()?.anchorNode))track(blockOf(getSelection().anchorNode));},options);
  page.addEventListener('keydown',e=>{
    if((e.shiftKey && e.key==='F10') || (e.altKey && e.shiftKey && e.code==='KeyM')){
      const block=blockOf(getSelection()?.anchorNode) || page.firstElementChild;
      if(block){e.preventDefault();e.stopPropagation();open(block,true);}
    }
  },options);
  document.addEventListener('pointerdown',e=>{
    if(main && workspace.contains(e.target) && e.target.closest('.word-add-panel,.word-add-sub'))return;
    if(main && e.target!==handle && !handle.contains(e.target) && !main.contains(e.target) && !sub?.contains(e.target))close();
    if(!message.hidden)message.hidden=true;
  },options);
  scroll.addEventListener('scroll',position,{passive:true,signal:events.signal});
  window.addEventListener('resize',position,options);
  const observer=new MutationObserver(()=>{if(targetID)position();});observer.observe(page,{childList:true});
  return {destroy(){events.abort();observer.disconnect();gesture=null;close();handle.remove();highlight.remove();dropLine.remove();message.remove();}};
}
