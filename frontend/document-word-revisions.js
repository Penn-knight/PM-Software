const selector = 'ins[data-word-revision],del[data-word-revision]';
const validID = /^[\w-]{1,90}$/;
const key = () => globalThis.crypto?.randomUUID?.() || 'change-' + Date.now().toString(36) + Math.random().toString(36).slice(2);
const parentOf = node => node.nodeType === 1 ? node : node.parentElement;
const paragraphTags = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,pre';

export function revisionInfo(node) {
  if (!node.matches(selector) || !validID.test(node.dataset.wordRevision)) return null;
  const author = (node.dataset.author || '').slice(0,160);
  const date = node.getAttribute('datetime') || '';
  return {id:node.dataset.wordRevision, kind:node.localName, author, date:Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : '',
    ...(node.dataset.wordBreak==='paragraph'?{paragraph:true}:{})};
}

export function revisionNode({id,kind,author,date,paragraph}) {
  const element = document.createElement(kind === 'del' ? 'del' : 'ins');
  element.dataset.wordRevision = id;
  element.dataset.author = author;
  if (date) element.dateTime = date;
  if (paragraph) element.dataset.wordBreak='paragraph';
  return element;
}

function appendText(element,text) {
  for (const [index,part] of text.replace(/\r\n?/g,'\n').split('\n').entries()) {
    if (index) element.append(document.createElement('br'));
    if (part) element.append(document.createTextNode(part));
  }
}

function selectedLeaves(range,page) {
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root.nodeType === 3 ? root.parentElement : root,NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const leaves = [];
  for (let leaf=walker.nextNode();leaf;leaf=walker.nextNode()) {
    if ((leaf.nodeType !== 3 && leaf.nodeName !== 'BR') || !range.intersectsNode(leaf)) continue;
    if (parentOf(leaf).closest('[contenteditable=false],del[data-word-revision]')) continue;
    if (leaf.nodeType === 3) {
      const start = leaf === range.startContainer ? range.startOffset : 0;
      const end = leaf === range.endContainer ? range.endOffset : leaf.length;
      if (end > start) leaves.push({leaf,start,end});
    } else if (page.contains(leaf)) leaves.push({leaf});
  }
  return leaves;
}

export function mountWordRevisions({page, workspace, author, changed, canWrite, signal}) {
  let suggesting=false, editable=canWrite, signature='',composition=null;
  const drawer = document.createElement('aside');
  drawer.className='word-revisions';drawer.setAttribute('aria-label','修订建议');drawer.hidden=true;
  page.closest('.word-scroll').append(drawer);
  function refresh() {
    const groups = new Map();
    for (const mark of page.querySelectorAll(selector)) {
      const info = revisionInfo(mark);
      if (!info) continue;
      if (!groups.has(info.id)) groups.set(info.id,{...info,ins:'',del:''});
      groups.get(info.id)[info.kind] += mark.textContent || '↵';
    }
    const next=JSON.stringify([editable,[...groups.values()]]);
    if (next===signature) return;
    signature=next;drawer.hidden=!groups.size;drawer.replaceChildren();
    if (!groups.size) return;
    const heading=document.createElement('h3');heading.textContent='修订建议（'+groups.size+'）';drawer.append(heading);
    for (const change of groups.values()) {
      const card=document.createElement('section'),go=document.createElement('button');
      card.dataset.revisionId=change.id;go.type='button';
      const action=change.ins && change.del ? '替换' : change.ins ? '插入' : '删除';
      go.textContent=(change.author || '编辑者')+' · '+action;go.title='定位到建议';go.onclick=()=>{
        page.querySelector('[data-word-revision="'+change.id+'"]')?.scrollIntoView({block:'center'});
      };
      card.append(go);
      for (const kind of ['del','ins']) if (change[kind]) {
        const line=document.createElement(kind);line.textContent=change[kind];card.append(line);
      }
      if (editable) for (const [label,accept] of [['接受',true],['拒绝',false]]) {
        const button=document.createElement('button');button.type='button';button.textContent=label;
        button.onclick=()=>{
          if (!editable || !canWrite) return;
          for (const mark of [...page.querySelectorAll('[data-word-revision="'+change.id+'"]')].reverse()) {
            if (mark.dataset.wordBreak==='paragraph') {
              const block=mark.closest(paragraphTags),next=block?.nextElementSibling;
              if ((mark.localName==='del')===accept && next?.matches(paragraphTags)) {
                block.append(...next.childNodes);next.remove();
              }
              mark.remove();
            }else if ((mark.localName==='ins')===accept) mark.replaceWith(...mark.childNodes);
            else mark.remove();
          }
          changed();refresh();
        };
        card.append(button);
      }
      drawer.append(card);
    }
  }
  function selectionRange(event) {
    const target=event?.getTargetRanges?.()[0];
    if (target) {
      const range=document.createRange();
      range.setStart(target.startContainer,target.startOffset);range.setEnd(target.endContainer,target.endOffset);
      if (page.contains(range.commonAncestorContainer)) return range;
    }
    const selection=getSelection();
    return selection?.rangeCount && page.contains(selection.anchorNode) && page.contains(selection.focusNode) ? selection.getRangeAt(0).cloneRange() : null;
  }
  function apply(range,text,paragraph=false) {
    if (!range || !suggesting || !editable || !page.contains(range.commonAncestorContainer)) return false;
    const meta={id:key(),author:author || '编辑者',date:new Date().toISOString()};
    const target=parentOf(range.startContainer);
    if (!target || target.closest('[contenteditable=false]')) return false;
    const selected=range.collapsed ? [] : selectedLeaves(range,page);
    const startBlock=target.closest(paragraphTags),endBlock=parentOf(range.endContainer)?.closest(paragraphTags);
    const joins=[];
    if(startBlock && endBlock && startBlock!==endBlock){
      if(startBlock.parentElement!==endBlock.parentElement)return false;
      for(let block=startBlock;block!==endBlock;block=block.nextElementSibling){
        if(!block?.matches(paragraphTags) || block.lastElementChild?.hasAttribute('data-word-break'))return false;
        joins.push(block);
      }
    }
    const existing=target.closest('ins[data-word-revision]');
    if (selected.some(({leaf})=>{
      const ins=parentOf(leaf).closest('ins[data-word-revision]');
      return ins && ins.dataset.author!==meta.author;
    }) || existing && existing.dataset.author!==meta.author) return false;
    const cursor=range.cloneRange();cursor.collapse(true);
    const inDeletion=target.closest('del[data-word-revision]');
    if (inDeletion) cursor.setStartAfter(inDeletion);
    cursor.collapse(true);
    const removals = new Set();
    for (const part of selected.reverse()) {
      let {leaf,start,end}=part;
      if (leaf.nodeType===3) {
        if (end<leaf.length) leaf.splitText(end);
        if (start) leaf=leaf.splitText(start);
      }
      const insertion=parentOf(leaf).closest('ins[data-word-revision]');
      if (insertion) {removals.add(insertion);leaf.remove();}
      else {
        const mark=revisionNode({...meta,kind:'del'});
        leaf.before(mark);mark.append(leaf);
      }
    }
    for(const block of joins)block.append(revisionNode({...meta,kind:'del',paragraph:true}));
    let inserted;
    if (paragraph && startBlock && startBlock.contains(cursor.startContainer)) {
      const tail=document.createRange();tail.selectNodeContents(startBlock);tail.setStart(cursor.startContainer,cursor.startOffset);
      const next=startBlock.cloneNode(false);next.removeAttribute('data-block-id');next.append(tail.extractContents());
      if(!next.hasChildNodes())next.append(document.createElement('br'));
      startBlock.append(revisionNode({...meta,kind:'ins',paragraph:true}));
      startBlock.after(next);cursor.setStart(next,0);
    } else if (text) {
      const container=parentOf(cursor.startContainer);
      const active=container?.closest('ins[data-word-revision]');
      if (active && active.dataset.author===meta.author) {
        const fragment=document.createDocumentFragment();
        appendText(fragment,text);const last=fragment.lastChild;
        if (last) {cursor.insertNode(fragment);cursor.setStartAfter(last);}
        inserted=active;
      } else {
        inserted=revisionNode({...meta,kind:'ins'});
        appendText(inserted,text);cursor.insertNode(inserted);
        cursor.selectNodeContents(inserted);cursor.collapse(false);
      }
    }
    cursor.collapse(true);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(cursor);
    for (const mark of removals) if (!mark.textContent && !mark.querySelector('br') && mark!==inserted) mark.remove();
    changed();
    return true;
  }
  const capture={signal,capture:true};
  page.addEventListener('beforeinput',event=>{
    if (!suggesting || !editable) return;
    if (composition || event.inputType==='historyUndo' || event.inputType==='historyRedo') return;
    event.preventDefault();event.stopImmediatePropagation();
    const type=event.inputType,range=selectionRange(event);
    if (!range) return;
    if (type.startsWith('delete')) {
      if (range.collapsed) {
        const selection=getSelection(),direction=type.endsWith('Forward')?'forward':'backward';
        selection.modify('extend',direction,type.includes('Word')?'word':'character');
        const extended=selectionRange();
        if (extended) apply(extended,'');
      } else apply(range,'');
    } else if (type==='insertParagraph' || type==='insertLineBreak') apply(range,'\n',type==='insertParagraph');
    else if (type==='insertText' || type==='insertReplacementText') apply(range,event.data || '');
  },capture);
  page.addEventListener('paste',event=>{
    if (!suggesting) return;
    event.preventDefault();event.stopImmediatePropagation();
    const text=event.clipboardData?.getData('text/plain');if(text)apply(selectionRange(),text);
  },capture);
  page.addEventListener('drop',event=>{
    if (!suggesting) return;
    event.preventDefault();event.stopImmediatePropagation();
    const range=document.caretRangeFromPoint?.(event.clientX,event.clientY);
    const text=event.dataTransfer?.getData('text/plain');if(text && range)apply(range,text);
  },capture);
  page.addEventListener('compositionstart',()=>{
    if (!suggesting || !editable) return;
    const range=selectionRange();
    if (!range) return;
    const originals=[...page.children].filter(block=>range.intersectsNode(block));
    if (!originals.length) return;
    // Chrome and IMEs own their provisional DOM. Replay only the committed
    // text against the original selection after the composition has ended.
    const copies=originals.map(block=>block.cloneNode(true));
    function pin(node,offset){
      if(node===page)return [page,offset];
      const at=originals.findIndex(block=>block.contains(node));
      if(at===-1)return null;
      const path=[];
      while(node!==originals[at]){
        path.push([...node.parentNode.childNodes].indexOf(node));node=node.parentNode;
      }
      return [path.reverse().reduce((copy,index)=>copy.childNodes[index],copies[at]),offset];
    }
    const start=pin(range.startContainer,range.startOffset),end=pin(range.endContainer,range.endOffset);
    if(start && end)composition={copies,start,end,before:originals[0].previousSibling,after:originals.at(-1).nextSibling};
  },capture);
  page.addEventListener('compositionend',event=>{
    if (!composition) return;
    const {copies,start,end,before,after}=composition;composition=null;
    if(before && before.parentNode!==page || after && after.parentNode!==page)return;
    let node=before?before.nextSibling:page.firstChild;
    while(node && node!==after){const next=node.nextSibling;node.remove();node=next;}
    for(const copy of copies)page.insertBefore(copy,after);
    const range=document.createRange();range.setStart(...start);range.setEnd(...end);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    if(event.data)apply(range,event.data);
  },capture);
  page.addEventListener('click',event=>{
    if (suggesting && event.target.closest('input,button,[contenteditable=false],[data-word-callout-icon]')) {
      event.preventDefault();event.stopImmediatePropagation();return;
    }
    const mark=event.target.closest(selector);
    if (mark) drawer.querySelector('[data-revision-id="'+mark.dataset.wordRevision+'"]')?.scrollIntoView({block:'nearest'});
  },capture);
  for(const type of ['dblclick','keydown','dragstart'])page.addEventListener(type,event=>{
    if(!suggesting)return;
    const control=event.target.closest('button,input,textarea,select,img,[contenteditable=false],[data-word-formula],[data-word-sheet],[data-word-callout-icon]');
    const tableTab=event.key==='Tab' && parentOf(getSelection()?.anchorNode || page)?.closest('td,th');
    if(control || tableTab || type==='dragstart'){event.preventDefault();event.stopImmediatePropagation();}
  },capture);
  function mode(value) {
    editable=canWrite && value!=='read';
    suggesting=editable && value==='suggest';
    workspace.classList.toggle('word-suggesting',suggesting);refresh();
  }
  return {mode,refresh,active:()=>suggesting,apply};
}
