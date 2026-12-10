import {mountInsertPanel} from './document-word-insert.js?v=11';
import {createSWOTDiagram} from './document-word-drawing.js?v=2';
import {mountSelectionTools} from './document-word-selection.js?v=8';

const templates = [
  ['会议记录（简洁版）', '<h1>会议记录</h1><h2>会议议题</h2><p><br></p><h2>讨论与结论</h2><p><br></p><h2>行动项</h2><table><tr><th>事项</th><th>负责人</th><th>截止日期</th></tr><tr><td><br></td><td><br></td><td><br></td></tr></table>'],
  ['工作周报', '<h1>工作周报</h1><h2>本周完成</h2><ul><li><br></li></ul><h2>下周计划</h2><ul><li><br></li></ul><h2>需要协助</h2><p><br></p>'],
  ['待办清单', '<h1>待办清单</h1><p><input type="checkbox" aria-label="完成待办"> 待办事项</p>'],
  ['项目方案', '<h1>项目方案</h1><h2>背景与目标</h2><p><br></p><h2>交付范围</h2><p><br></p><h2>里程碑</h2><table><tr><th>阶段</th><th>交付物</th><th>日期</th></tr><tr><td><br></td><td><br></td><td><br></td></tr></table>']
];

export function mountDocumentHeader({column,readOnly,values,change,signal}) {
  const header=document.createElement('div');header.className='word-document-header';column.prepend(header);
  const cover=document.createElement('img');cover.alt='文档封面';
  const icon=document.createElement('div');icon.className='word-document-icon';
  const controls=document.createElement('div');controls.className='word-header-controls';
  header.append(cover,icon,controls);
  function action(parent,name,run){
    const button=document.createElement('button');button.type='button';button.textContent=name;button.onclick=run;parent.append(button);return button;
  }
  const picker=document.createElement('div');picker.className='word-icon-choices';picker.hidden=true;
  let iconButton,coverButton,remove;
  if(!readOnly){
    iconButton=action(controls,'添加图标',()=>{
      picker.hidden=!picker.hidden;iconButton.setAttribute('aria-expanded',String(!picker.hidden));
    });
    function pick(value){picker.hidden=true;iconButton.setAttribute('aria-expanded','false');change('icon',value);iconButton.focus();}
    for(const [value,name] of [['📄','文档'],['📌','图钉'],['🗓️','日历'],['💡','灵感'],['✅','任务'],['📚','资料']]){
      const option=action(picker,value,()=>pick(value));option.setAttribute('aria-label',name+'图标');
    }
    action(picker,'移除图标',()=>pick(''));header.append(picker);
    const input=document.createElement('input');input.type='file';input.accept='image/jpeg,image/png,image/webp';input.hidden=true;
    const error=document.createElement('span');error.setAttribute('role','status');
    let revision=0;
    coverButton=action(controls,'添加封面',()=>input.click());
    remove=action(controls,'移除封面',()=>{revision++;change('cover','');});
    controls.append(input,error);
    input.onchange=async()=>{
      const file=input.files[0];input.value='';if(!file)return;
      const ticket=++revision,previous=values().cover;error.textContent='';
      let bitmap;
      try{
        bitmap=await createImageBitmap(file);
        if(signal.aborted || ticket!==revision || previous!==values().cover)return;
        const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=300;
        const scale=Math.max(canvas.width/bitmap.width,canvas.height/bitmap.height);
        const w=bitmap.width*scale,h=bitmap.height*scale;
        const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(bitmap,(canvas.width-w)/2,(canvas.height-h)/2,w,h);change('cover',canvas.toDataURL('image/jpeg',.88));
      }catch{if(!signal.aborted)error.textContent='图片读取失败，请重新选择。';}
      finally{bitmap?.close();}
    };
    document.addEventListener('pointerdown',e=>{
      if(!header.contains(e.target)){picker.hidden=true;iconButton.setAttribute('aria-expanded','false');}
    },{signal});
    header.addEventListener('keydown',e=>{
      if(e.key==='Escape' && !picker.hidden){e.preventDefault();e.stopPropagation();picker.hidden=true;iconButton.setAttribute('aria-expanded','false');iconButton.focus();}
    },{signal});
  }
  return ()=>{
    const current=values();header.hidden=readOnly && !current.icon && !current.cover;
    cover.hidden=!current.cover;
    if(current.cover && cover.getAttribute('src')!==current.cover)cover.src=current.cover;
    if(!current.cover)cover.removeAttribute('src');
    icon.hidden=!current.icon;icon.textContent=current.icon || '';
    controls.hidden=readOnly;
    if(!readOnly){iconButton.textContent=current.icon?'更换图标':'添加图标';coverButton.textContent=current.cover?'更换封面':'添加封面';remove.hidden=!current.cover;}
  };
}

export function mountWritingTools({page, tools, scroll, selection, restore, command, changed, upload, teamContext, signal, onBlockAction, onFind}) {
  const column = page.parentElement;
  const emptyLine = block => block?.matches('p,div,td,th') && !block.textContent.trim() &&
    [...block.children].every(el => el.matches('br'));
  const blank = () => page.children.length === 1 && emptyLine(page.firstElementChild);
  function button(label, run) {
    const el = document.createElement('button');
    el.type = 'button'; el.textContent = label; el.onclick = run;
    return el;
  }
  function focusStart(block) {
    page.focus({preventScroll:true});
    getSelection().collapse(block, 0);
  }
  function update() {
    column.classList.toggle('word-empty', blank());
  }
  update();
  const observer = new MutationObserver(update);
  observer.observe(page,{childList:true,characterData:true,subtree:true});
  signal.addEventListener('abort', () => observer.disconnect(), {once:true});

  const menu = document.createElement('div');
  menu.className = 'word-insert-menu'; menu.hidden = true;
  menu.setAttribute('role','dialog'); menu.setAttribute('aria-label','快速插入');
  const choices = document.createElement('div'); menu.append(choices);
  const floating = document.createElement('div');
  floating.className = 'word-selection-tools'; floating.hidden = true;
  floating.setAttribute('role','toolbar'); floating.setAttribute('aria-label','选中文字格式');
  const workspace = tools.parentElement;
  workspace.append(menu,floating);
  let origin,options=[],enabled=[],active=-1;
  function place(el, rect, above) {
    const y = above ? rect.top-el.offsetHeight-6 : rect.bottom+6;
    el.style.left = Math.max(6,Math.min(rect.left,innerWidth-el.offsetWidth-6))+'px';
    el.style.top = Math.max(6,Math.min(y,innerHeight-el.offsetHeight-6))+'px';
  }
  const entries = [
    ...['正文','标题 1','标题 2','标题 3','标题 4','标题 5','标题 6','引用','代码块'].map((name,i) =>
      [name,()=>command('formatBlock',['p','h1','h2','h3','h4','h5','h6','blockquote','pre'][i])]),
    ...['无序列表','有序列表','表格','图片','链接','批注'].map(name=>[name,()=>tools.querySelector('[aria-label="'+name+'"]').click()]),
    ['待办事项',()=>command('insertHTML','<input type="checkbox" aria-label="完成待办"> &nbsp;')],
    ['分割线',()=>command('insertHorizontalRule')],
    ...[
      ['读书笔记','<h2>读书笔记</h2><h3>书名与作者</h3><p><br></p><h3>内容摘录</h3><p><br></p><h3>我的思考</h3><p><br></p>'],
      ['个人总结','<h2>个人总结</h2><h3>目标与成果</h3><p><br></p><h3>经验与反思</h3><p><br></p><h3>下一步计划</h3><p><br></p>'],
      ['工作汇报','<h1>工作汇报</h1><h2>工作进展</h2><ul><li><br></li></ul><h2>问题与风险</h2><p><br></p><h2>下一步计划</h2><ul><li><br></li></ul>'], ...templates
    ].map(([name,html])=>['模板 · '+name,()=>command('insertHTML',html)]),
    ['模板 · SWOT 分析思维导图',()=>command('insertHTML',createSWOTDiagram().outerHTML)]
  ];
  const insertPanel=mountInsertPanel({workspace,page,commands:new Map(entries),changed,upload,teamContext,signal});
  const validOrigin=()=>origin && page.contains(origin) && origin.isContentEditable && origin.textContent.startsWith('/');
  function closeMenu() {
    menu.hidden = true;
    page.removeAttribute('aria-activedescendant');
    origin = null;options=[];enabled=[];active=-1;
  }
  function select(index,scroll=false) {
    if(index<0 || index>=enabled.length)return;
    enabled[active]?.removeAttribute('aria-current');
    active=index;
    const current=enabled[index];current.setAttribute('aria-current','true');
    page.setAttribute('aria-activedescendant',current.id);
    if(scroll)current.scrollIntoView({block:'nearest'});
  }
  function filter() {
    choices.replaceChildren();
    enabled=[];active=-1;page.removeAttribute('aria-activedescendant');
    const term=origin.textContent.slice(1).trim().toLocaleLowerCase();
    let candidates=options;
    if(term && !origin.closest('td,th')){
      const direct=entries.filter(([label])=>label.startsWith('模板 · ') && label.slice(5).toLocaleLowerCase().includes(term));
      const template=options.find(item=>item.name==='模板');
      if(template)candidates=[...options,...direct.map(([name,run])=>({...template,name,run}))];
    }
    let section,previous;
    for (const {group,name,alias,icon,run,disabled} of candidates) {
      if(term && ![name,alias,group].some(value=>value?.toLocaleLowerCase().includes(term)))continue;
      if(previous!==group){
        section=document.createElement('section');section.setAttribute('aria-label',group);
        const caption=document.createElement('div');caption.className='word-slash-caption';caption.textContent=group;
        section.append(caption);choices.append(section);previous=group;
      }
      const item=button(name, () => {
        const block=validOrigin()?origin:null;
        closeMenu();
        if(!block)return;
        block.replaceChildren(document.createElement('br'));
        focusStart(block);changed();run();
      });
      item.disabled=Boolean(disabled);
      const glyph=document.createElement('span');glyph.className='word-slash-icon';glyph.setAttribute('aria-hidden','true');
      glyph.append(icon());item.prepend(glyph);item.dataset.group=group;
      section.append(item);item.onmousedown=e=>e.preventDefault();
      if(!item.disabled){
        const index=enabled.length;
        item.id='word-slash-'+index;enabled.push(item);item.onpointermove=()=>select(index);
      }
    }
    if (!choices.children.length) choices.textContent = '没有匹配的内容块';
    choices.scrollTop=0;select(0);
  }
  page.addEventListener('beforeinput', e => {
    if (e.isComposing || e.inputType !== 'insertText' || e.data !== '/') return;
    const range = selection();
    if (!range?.collapsed) return;
    const node = range.startContainer;
    const block = (node.nodeType === 1 ? node : node.parentElement).closest('p,div,td,th');
    if (!block || !page.contains(block) || !block.isContentEditable || !emptyLine(block)) return;
    origin=block;options=insertPanel.entries(block);
  },{signal});
  // Feishu-style live Markdown block shortcuts (# / ## / ### / - / 1. / [] / > / ``` / ---)
  function tryMarkdownShortcut(triggerKey) {
    if (!page.isContentEditable || workspace.classList.contains('word-suggesting') || !menu.hidden) return false;
    const range = selection();
    if (!range?.collapsed) return false;
    const node = range.startContainer;
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || el.closest('pre,code,[contenteditable="false"]')) return false;
    const block = el.closest('p,div');
    if (!block || block.parentElement !== page || !block.isContentEditable || block.hasAttribute('data-word-sync')) return false;
    const prefixRange = document.createRange();
    prefixRange.selectNodeContents(block);
    prefixRange.setEnd(range.startContainer, range.startOffset);
    const prefix = prefixRange.toString();
    if (!prefix || prefix.length > 8) return false;
    const afterRange = document.createRange();
    afterRange.selectNodeContents(block);
    afterRange.setStart(range.startContainer, range.startOffset);
    let replacement = null, caretTarget = null;
    const headingMatch = triggerKey === ' ' && /^(#{1,4})$/.exec(prefix);
    if (headingMatch) {
      replacement = document.createElement('h' + headingMatch[1].length);
    } else if (triggerKey === ' ' && (prefix === '-' || prefix === '*')) {
      replacement = document.createElement('ul');
      const li = document.createElement('li');
      replacement.append(li);
      caretTarget = li;
    } else if (triggerKey === ' ' && prefix === '1.') {
      replacement = document.createElement('ol');
      const li = document.createElement('li');
      replacement.append(li);
      caretTarget = li;
    } else if (triggerKey === ' ' && (prefix === '[]' || prefix === '[ ]')) {
      replacement = document.createElement('p');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.setAttribute('aria-label', '完成待办');
      const spacer = document.createTextNode(' ');
      replacement.append(box, spacer);
      const rest = afterRange.extractContents();
      if (rest.textContent) replacement.append(rest);
      if (block.dataset.blockId) replacement.dataset.blockId = block.dataset.blockId;
      block.replaceWith(replacement);
      const s = getSelection();
      s.collapse(spacer, spacer.length);
      changed();
      return true;
    } else if (triggerKey === ' ' && prefix === '>') {
      replacement = document.createElement('blockquote');
    } else if ((triggerKey === ' ' || triggerKey === 'Enter') && prefix === '```' && !afterRange.toString().trim()) {
      replacement = document.createElement('pre');
      replacement.append(document.createElement('br'));
      if (block.dataset.blockId) replacement.dataset.blockId = block.dataset.blockId;
      block.replaceWith(replacement);
      focusStart(replacement);
      changed();
      return true;
    } else if ((triggerKey === ' ' || triggerKey === 'Enter') && prefix === '---' && !afterRange.toString().trim()) {
      const hr = document.createElement('hr');
      const next = document.createElement('p');
      next.append(document.createElement('br'));
      block.replaceWith(hr, next);
      focusStart(next);
      changed();
      return true;
    }
    if (!replacement) return false;
    const target = caretTarget || replacement;
    const rest = afterRange.extractContents();
    if (rest.childNodes.length && (rest.textContent || rest.querySelector('*'))) target.append(rest);
    else target.append(document.createElement('br'));
    if (block.dataset.blockId) replacement.dataset.blockId = block.dataset.blockId;
    block.replaceWith(replacement);
    focusStart(target);
    changed();
    return true;
  }
  page.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === ' ' || e.key === 'Enter') && tryMarkdownShortcut(e.key)) {
      e.preventDefault();
    }
  }, {signal});
  page.addEventListener('input',()=>{
    if(!origin)return;
    if(!validOrigin()){closeMenu();return;}
    filter();floating.hidden=true;menu.hidden=false;
    const line=origin.getBoundingClientRect(),below=innerHeight-line.bottom-14;
    const above=below<140 && line.top>below;
    menu.style.maxHeight=Math.max(80,Math.min(643,above?line.top-14:below))+'px';
    place(menu,line,above);
  },{signal});
  page.addEventListener('keydown',e=>{
    if(menu.hidden || e.isComposing || e.keyCode===229)return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();closeMenu();
    } else if (e.key === 'Enter' && enabled[active]) {
      e.preventDefault(); enabled[active]?.click();
    } else if (enabled.length && ['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault();select((active+(e.key==='ArrowDown'?1:enabled.length-1))%enabled.length,true);
    } else if(['Enter','Tab'].includes(e.key))closeMenu();
  },{signal});
  const selectionTools=mountSelectionTools({floating,page,tools,restore,selection,command,changed,signal,onBlockAction,onFind});
  page.addEventListener('word-selection-close',()=>{selectionTools.close();floating.hidden=true;},{signal});
  let dragging=false;
  function updateSelection() {
    const range = selection();
    if(!menu.hidden && (!range?.collapsed || !origin?.contains(range.startContainer)))closeMenu();
    if(workspace.classList.contains('word-table-selecting')){
      floating.hidden=true;selectionTools.close();return;
    }
    if(floating.contains(document.activeElement) && !floating.hidden)return;
    floating.hidden = true;
    if (dragging || !range || range.collapsed || !menu.hidden || !page.contains(document.activeElement)){selectionTools.close();return;}
    const startCell=(range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement)?.closest?.('td,th');
    const endCell=(range.endContainer.nodeType===1?range.endContainer:range.endContainer.parentElement)?.closest?.('td,th');
    if (startCell && endCell && startCell!==endCell && startCell.closest('table')===endCell.closest('table') && !startCell.closest('table[data-word-columns]')) {
      selectionTools.close();return;
    }
    const rect = range.getBoundingClientRect(), viewport = scroll.getBoundingClientRect();
    if (!rect.width || rect.bottom<viewport.top || rect.top>viewport.bottom) return;
    selectionTools.setRange(range);floating.hidden=false;place(floating,rect,rect.top-viewport.top>44);
  }
  page.addEventListener('pointerdown',()=>{dragging=true;selectionTools.close();floating.hidden=true;},{signal});
  document.addEventListener('pointerup',()=>{if(dragging){dragging=false;updateSelection();}},{signal});
  document.addEventListener('pointercancel',()=>{dragging=false;},{signal});
  document.addEventListener('selectionchange',updateSelection,{signal});
  scroll.addEventListener('scroll',()=>{closeMenu();updateSelection();},{signal,passive:true});
  window.addEventListener('resize',()=>{closeMenu();updateSelection();},{signal});
  document.addEventListener('pointerdown',e=>{
    if (!menu.hidden && !menu.contains(e.target) && !origin?.contains(e.target)) closeMenu();
    if (!floating.contains(e.target)){floating.hidden=true;selectionTools.close();}
  },{signal});
}
