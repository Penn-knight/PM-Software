import {openMacPrompt,openMacConfirm} from './mac-dialog.js?v=4';
import {parseDateReminder,dateReminderNode,mountDateReminders,separateCopiedDates} from './document-word-date-reminder.js?v=4';
import {mountWordRevisions,revisionInfo,revisionNode} from './document-word-revisions.js?v=2';
import {mountWordDrawings,preserveWordDrawing} from './document-word-drawing.js?v=2';
import {mountSheetBlocks,sanitizeSheetBlock} from './document-word-sheet-block.js?v=6';
import {mountBaseBlocks,sanitizeBaseBlock} from './document-word-base.js?v=5';
import {createWordWidget,mountWordWidgets,sanitizeWordWidget} from './document-word-widgets.js?v=3';
import {mountTeamBlocks,sanitizeTeamBlock,mergeTeamBlockHTML} from './document-word-team.js?v=6';
import {exportDocumentDocx} from './document-docx-export.js?v=15';
import {createWordSearch} from './document-word-search.js?v=4';
import {commentAnchor,commentRange,commentThreads,updateCommentAnchors} from './document-word-comments.js?v=2';
import {mountWordCommentsUI} from './document-word-comments-ui.js?v=4';
import {mountWordBlockMenu} from './document-word-block-menu.js?v=18';
import {cleanFormula,mountWordFormulas} from './document-word-formula.js?v=1';
import {cleanCallout,mountWordCallouts} from './document-word-callout.js?v=1';
import {mountWordTables} from './document-word-table.js?v=7';
import {mountWritingTools,mountDocumentHeader} from './document-word-writing.js?v=23';
import {mountWordSubscriptions} from './document-word-follow.js?v=2';
import {cleanPollBlock,mountPolls,publishedPolls,separateCopiedPolls} from './document-word-poll.js?v=2';
import {cleanSyncReference,mountSyncReferences,pasteSyncReferences,syncClipboardHTML,syncClipboardLink,syncLinkHTML} from './document-word-sync.js?v=3';

const allowed = new Set('P DIV BR SPAN H1 H2 H3 H4 H5 H6 STRONG B EM I U S STRIKE SUB SUP UL OL LI BLOCKQUOTE PRE CODE HR A IMG TABLE TBODY THEAD TFOOT TR TD TH'.split(' '));
const blocks = new Set('P DIV H1 H2 H3 H4 H5 H6 UL OL BLOCKQUOTE PRE TABLE HR'.split(' '));
const newID = () => globalThis.crypto?.randomUUID?.() || 'block-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const imageTypes = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/=\s]+$/i;
const headings = 'h1,h2,h3,h4,h5,h6';
const officeSizes = [8,9,10,10.5,11,12,14,16,18,20,22,24,26,28,32,36,48,54,72,96];

function pointSize(value) {
  const match = /^(\d+(?:\.\d+)?)(px|pt)$/i.exec(value || '');
  if (!match) return null;
  const size = Number(match[1]) * (match[2] === 'px' ? .75 : 1);
  return size>=1 && size<=400 ? Math.round(size*100)/100 : null;
}

function safeColor(value) {
  return /^(?:#[a-f\d]{3}(?:[a-f\d]{3})?|rgb\(\d{1,3},\s*\d{1,3},\s*\d{1,3}\))$/i.test(value || '') ? value : '';
}

function safeLink(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

function sanitize(html, validateSheets=true) {
  const input = document.createElement('template');
  input.innerHTML = String(html || '');
  const clean = document.createElement('div');
  function copy(parent, node) {
    if (node.nodeType === 3) { parent.append(document.createTextNode(node.data)); return; }
    if (node.nodeType !== 1 || ['SCRIPT','STYLE','IFRAME','OBJECT','SVG','MATH','TEMPLATE'].includes(node.tagName)) return;
    if(node.matches('span[data-word-date]')){
      const date=parseDateReminder(node.dataset.wordDate);
      if(date){parent.append(dateReminderNode(date));return;}
    }
    const revision=revisionInfo(node);
    if(revision){
      const mark=revisionNode(revision);
      for(const child of node.childNodes)copy(mark,child);
      parent.append(mark);return;
    }
    const reference=cleanSyncReference(node);
    if(reference){parent.append(reference);return;}
    const poll=cleanPollBlock(node);
    if(poll){parent.append(poll);return;}
    if (node.hasAttribute('data-word-base')) {
      const baseBlock = sanitizeBaseBlock(node);
      if (baseBlock) { parent.append(baseBlock); return; }
    }
    if (node.hasAttribute('data-word-team')) {
      const teamBlock = sanitizeTeamBlock(node);
      if (teamBlock) { parent.append(teamBlock); return; }
    }
    const formula = cleanFormula(node);
    if (formula) { parent.append(formula); return; }
    const callout = cleanCallout(node,copy);
    if (callout) { parent.append(callout); return; }
    if (node.matches('input[type="checkbox"]')) {
      const box=document.createElement('input');box.type='checkbox';
      box.setAttribute('aria-label','完成待办');box.defaultChecked=node.hasAttribute('checked');
      parent.append(box);return;
    }
    if (node.tagName!=='FONT' && !allowed.has(node.tagName)) { for (const child of node.childNodes) copy(parent,child); return; }
    const out = document.createElement(node.tagName==='FONT' ? 'span' : node.localName);
    if(node.tagName==='TABLE')sanitizeSheetBlock(node,out,validateSheets);
    if (node.tagName === 'IMG') {
      if (!imageTypes.test(node.getAttribute('src') || '')) return;
      out.setAttribute('src', node.getAttribute('src'));
      out.alt = node.getAttribute('alt') || '';
      preserveWordDrawing(node,out);
      for (const prop of ['width','height']) if (/^\d{1,4}$/.test(node.getAttribute(prop) || '')) out.setAttribute(prop, node.getAttribute(prop));
    }
    if (node.tagName === 'A') {
      const href = safeLink(node.getAttribute('href'));
      if (href) { out.href = href; out.rel = 'noopener noreferrer'; out.target = '_blank'; }
    }
    for (const prop of ['rowspan','colspan','start']) {
      if (/^\d{1,4}$/.test(node.getAttribute(prop) || '')) out.setAttribute(prop,node.getAttribute(prop));
    }
    if (node.tagName === 'TD' || node.tagName === 'TH') {
      const wMatch = /^(\d{2,3}(?:\.\d+)?)(px|%)$/i.exec(node.style.width || '');
      if (wMatch) {
        const num = Number(wMatch[1]), unit = wMatch[2].toLowerCase();
        if ((unit === 'px' && num >= 24 && num <= 900) || (unit === '%' && num >= 5 && num <= 100)) {
          out.style.width = num + unit;
        }
      }
      if (/^(top|middle|bottom)$/.test(node.style.verticalAlign || '')) out.style.verticalAlign = node.style.verticalAlign;
    }
    if (/^(left|center|right|justify)$/.test(node.style.textAlign)) out.style.textAlign = node.style.textAlign;
    const indent=pointSize(node.style.marginLeft);
    if(blocks.has(node.tagName) && indent && indent<=288)out.style.marginLeft=indent+'pt';
    const size=pointSize(node.style.fontSize) || (node.tagName==='FONT' && [0,8,10,12,14,18,24,36][node.getAttribute('size')]);
    if(size)out.style.fontSize=size+'pt';
    const color=safeColor(node.style.color || (node.tagName==='FONT' && node.getAttribute('color')));
    const background=safeColor(node.style.backgroundColor);
    if(color)out.style.color=color;
    if(background)out.style.backgroundColor=background;
    if (/^(bold|[6-9]00)$/.test(node.style.fontWeight)) out.style.fontWeight = node.style.fontWeight;
    if (node.style.fontStyle === 'italic') out.style.fontStyle = 'italic';
    const decorations=node.style.textDecorationLine.split(/\s+/).filter(v=>v==='underline' || v==='line-through');
    if (decorations.length) out.style.textDecorationLine = decorations.join(' ');
    if (/^[\w-]{1,80}$/.test(node.dataset.blockId || '')) out.dataset.blockId = node.dataset.blockId;
    if(node.hasAttribute('data-word-widget') && sanitizeWordWidget(node,out)){parent.append(out);return;}
    if(node.tagName==='DIV' && /^[\w-]{1,80}$/.test(node.dataset.wordSync || ''))out.dataset.wordSync=node.dataset.wordSync;
    if(node.tagName==='TABLE' && /^[1-5]$/.test(node.dataset.wordColumns || ''))out.dataset.wordColumns=node.dataset.wordColumns;
    if(node.tagName==='TABLE' && node.dataset.headerRow==='1')out.dataset.headerRow='1';
    if(node.tagName==='TABLE' && node.dataset.headerCol==='1')out.dataset.headerCol='1';
    if(node.tagName==='H6' && /^[7-9]$/.test(node.dataset.headingLevel || ''))out.dataset.headingLevel=node.dataset.headingLevel;
    if(node.tagName==='SPAN' && ['copy','follow'].includes(node.dataset.wordButton)){
      out.dataset.wordButton=node.dataset.wordButton;out.setAttribute('role','button');out.tabIndex=0;out.contentEditable='false';
      out.textContent=node.dataset.wordButton==='copy'?'创建副本':'关注文档更新';parent.append(out);return;
    }
    if(node.tagName==='A' && out.href && node.dataset.wordButton==='link')out.dataset.wordButton='link';
    for (const child of node.childNodes) copy(out,child);
    parent.append(out);
  }
  for (const node of input.content.childNodes) {
    const previous=clean.lastElementChild;copy(clean,node);
    const author=node.dataset?.blockAuthor;
    if(author && clean.lastElementChild!==previous && author.length<=100)clean.lastElementChild.dataset.blockAuthor=author;
  }
  return clean;
}

function assignBlocks(root, initial = false) {
  let inline;
  for (const node of [...root.childNodes]) {
    if (blocks.has(node.nodeName)) { inline = null; continue; }
    if (!inline && node.nodeType === 3 && !node.textContent.trim()) { node.remove(); continue; }
    if (!inline) { inline = document.createElement('p'); node.before(inline); }
    inline.append(node);
  }
  if (!root.firstElementChild) root.innerHTML = '<p><br></p>';
  const seen = new Set();
  for (const [index,el] of [...root.children].entries()) {
    if (!el.dataset.blockId || seen.has(el.dataset.blockId)) el.dataset.blockId = initial ? 'source-' + index : newID();
    seen.add(el.dataset.blockId);
  }
}

function cleanComments(comments) {
  return Array.isArray(comments) ? comments.filter(x => x && typeof x.id === 'string' && typeof x.text === 'string')
    .map(({id,blockId,text,author,authorId,mentions,createdAt,updatedAt,parentId,resolved,start,end,endBlockId,quote,reactions,isGlobal,privateOnly})=>{
      const selected = [];
      for (const m of Array.isArray(mentions) ? mentions : []) {
        if (!Number.isSafeInteger(m?.userId) || m.userId <= 0 || typeof m.name !== 'string' || !m.name) continue;
        const start = Number.isSafeInteger(m.start) ? m.start : text.indexOf('@' + m.name);
        if (start >= 0 && text.startsWith('@' + m.name,start)) selected.push({userId:m.userId, name:m.name, start});
      }
      const cleanReactions=Array.isArray(reactions)
        ? reactions.filter(r=>r && typeof r.emoji==='string' && r.emoji.length<=8 && Array.isArray(r.users) && r.users.length)
            .map(r=>({emoji:r.emoji,users:r.users.filter(u=>typeof u==='string' && u).slice(0,50)}))
            .filter(r=>r.users.length)
        : [];
      return {id,blockId:String(blockId || ''),text,author:String(author || ''),createdAt:String(createdAt || ''),
        ...(Number.isSafeInteger(authorId) && authorId > 0 ? {authorId}:{}),
        ...(selected.length ? {mentions:selected}:{}),
        ...(typeof updatedAt==='string' && updatedAt ? {updatedAt}:{}),
        ...(typeof quote==='string' && Number.isSafeInteger(start) && start>=0 && Number.isSafeInteger(end) && end>=0 ? {start,end,quote,endBlockId:String(endBlockId || blockId || '')}:{}),
        ...(typeof parentId==='string' && parentId!==id ? {parentId}:{}),
        ...(resolved===true ? {resolved:true}:{}),
        ...(isGlobal===true ? {isGlobal:true}:{}),
        ...(privateOnly===true ? {privateOnly:true}:{}),
        ...(cleanReactions.length ? {reactions:cleanReactions}:{})};
    }) : [];
}

function mergeRecords(base,local,remote,resolveConflict) {
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  let conflict = false;
  const left = new Map(local), right = new Map(remote), before = new Map(base);
  const result = new Map();
  for (const id of new Set([...left.keys(),...right.keys(),...before.keys()])) {
    const a = before.get(id), l = left.get(id), r = right.get(id);
    let value = same(l,a) ? r : l;
    if (!same(l,r) && !same(l,a) && !same(r,a)) {
      const merged = resolveConflict?.(a,l,r);
      if (merged == null) conflict = true;
      else value = merged;
    }
    if (value !== undefined) result.set(id,value);
  }
  const orderOf = items => items.map(([id])=>id);
  const leftOrder = orderOf(local), rightOrder = orderOf(remote);
  const common = new Set(orderOf(base).filter(id => left.has(id) && right.has(id)));
  const onlyCommon = ids => ids.filter(id => common.has(id));
  const oldOrder = onlyCommon(orderOf(base)), leftExisting = onlyCommon(leftOrder), rightExisting = onlyCommon(rightOrder);
  if (!same(leftExisting,rightExisting) && !same(leftExisting,oldOrder) && !same(rightExisting,oldOrder)) conflict = true;
  const [first,other] = same(leftExisting,oldOrder) ? [rightOrder,leftOrder] : [leftOrder,rightOrder];
  const order = first.filter(id => result.has(id));
  let last = -1;
  for (const id of other) {
    if (!result.has(id)) continue;
    if (!order.includes(id)) order.splice(last+1,0,id);
    last = order.indexOf(id);
  }
  return {items:order.map(id => result.get(id)),conflict};
}

export function mergeWordContent(base,local,remote) {
  const entries = model => {
    const root = sanitize(model?.html); assignBlocks(root,true);
    return [...root.children].map(el=>[el.dataset.blockId, el.outerHTML]);
  };
  const comments = model => cleanComments(model?.comments).map(item=>[item.id,item]);
  const parts = mergeRecords(entries(base),entries(local),entries(remote),mergeTeamBlockHTML);
  const notes = mergeRecords(comments(base),comments(local),comments(remote));
  const header={};
  let conflict=parts.conflict || notes.conflict;
  for(const key of ['title','icon','cover']){
    const before=base?.[key] || '',left=local?.[key] || '',right=remote?.[key] || '';
    if(left!==before && right!==before && left!==right)conflict=true;
    const value=left===before?right:left;
    if(value)header[key]=value;
  }
  const html=parts.items.join('');
  const pollData=html.includes('data-word-poll')?publishedPolls(sanitize(html,false)):{};
  return {content:{html,comments:notes.items,...header,...pollData},conflict};
}

export async function createWordEditor({root,content,blob,readOnly,author,authorAvatar,creatorName,creatorAvatar,updatedAt,createdAt,onChange,uploadDocumentFile,fileName,teamContext,initialSelection,onBlockAction,onFind}) {
  const canWrite=!readOnly;
  if (!content && blob) {
    const {importDocumentDocx}=await import('./document-docx-import.js?v=13');
    content=await importDocumentDocx(blob);
  }
  root.innerHTML = '<div class="word-workspace"><div class="word-tools" role="toolbar" aria-label="文档格式"></div><div class="word-body"><nav class="word-outline" aria-label="文档大纲" hidden><h3>文档大纲</h3><div></div></nav><div class="word-scroll"><article class="word-page" data-word-editor role="textbox" aria-multiline="true" aria-label="文档正文"></article><aside class="word-comments" hidden aria-label="文档批注"></aside></div></div></div>';
  const tools = root.querySelector('.word-tools'), page = root.querySelector('.word-page'), notes = root.querySelector('.word-comments');
  const outline=root.querySelector('.word-outline'), listing=outline.querySelector('div'), scroll=root.querySelector('.word-scroll');
  const column=document.createElement('div');
  column.className='word-column'; page.before(column); column.append(page);
  const title=document.createElement('textarea');
  title.className='word-title-entry';title.rows=1;title.placeholder='请输入标题';
  title.setAttribute('aria-label','文档标题');title.readOnly=readOnly;page.before(title);
  const listeners=new AbortController();
  const dateReminders=mountDateReminders({page,teamContext,changed,signal:listeners.signal,author});
  const revisions=mountWordRevisions({page,workspace:root.querySelector('.word-workspace'),author,changed,canWrite,signal:listeners.signal});
  mountPolls({page,context:teamContext,changed,signal:listeners.signal});
  mountSyncReferences({page,context:teamContext,sanitize,signal:listeners.signal});
  mountWordSubscriptions({page,signal:listeners.signal,requestState:teamContext?.subscription,report:text=>{
    const status=root.querySelector('.word-block-message');if(status){status.textContent=text;status.hidden=false;}
  }});
  mountWordFormulas({page,changed,signal:listeners.signal});
  mountWordCallouts({page,changed,signal:listeners.signal});
  const tableFind = onFind ? (anchorBtn, queryText) => {
    onFind(anchorBtn);
    if (queryText) {
      const host = root.closest('#documentOfficeEditor, .shared-office-shell') || document;
      const input = host.querySelector('#officeFindPanel [data-find-query]');
      if (input) {
        input.value = queryText;
        input.dispatchEvent(new Event('input', {bubbles: true}));
        input.focus();
        input.select();
      }
    }
  } : null;
  const closeTableTools=mountWordTables({page,changed,signal:listeners.signal,onBlockAction,onFind:tableFind});
  mountWordDrawings({page,changed,signal:listeners.signal});
  mountSheetBlocks({page,changed,author,signal:listeners.signal});
  mountBaseBlocks({page,changed,signal:listeners.signal,comment:canWrite?addComment:null});
  mountWordWidgets({workspace:root.querySelector('.word-workspace'),page,changed,signal:listeners.signal});
  mountTeamBlocks({page,teamContext,changed,readOnly,signal:listeners.signal});
  page.contentEditable = String(!readOnly);
  page.tabIndex=0;
  page.setAttribute('aria-readonly',String(readOnly));
  let comments = [], composing = false, outlineItems=[], outlineKeys='', outlineWanted=true, outlineToggle=null, selectionMemory=null, refreshDock=null;
  let currentDocument=null, selectedSize=12, historyBusy=false, changeGroup='', changedAt=0, pendingFormat=false;
  const undo=[],redo=[];
  let decoration={}, paintHeader;
  const model=()=>{
    const clean=sanitize(page.innerHTML,false);
    return {html:clean.innerHTML,comments:structuredClone(comments),...decoration,...publishedPolls(clean)};
  };
  // Keep live controls and timer ticks out of undo steps and remote comparisons.
  const liveBlocks='[data-word-widget],[data-word-team],[data-word-base],[data-word-formula],[data-word-button="follow"],[data-word-poll],[data-word-date]';
  function hasLiveContent(block){return block.matches(liveBlocks) || Boolean(block.querySelector(liveBlocks));}
  function savedBlockHTML(block){return hasLiveContent(block)?sanitize(block.outerHTML,false).innerHTML:block.outerHTML;}
  const lastBlocks=new WeakMap();
  function snapshot(recordAuthor=false){
    const parts=[],live=Boolean(page.querySelector(liveBlocks));
    for(const block of page.children){
      let html=live?savedBlockHTML(block):block.outerHTML;
      if(recordAuthor && author && html!==lastBlocks.get(block)){
        block.dataset.blockAuthor=author.slice(0,100);html=live?savedBlockHTML(block):block.outerHTML;
      }
      lastBlocks.set(block,html);parts.push(html);
    }
    return {html:parts.join(''),comments:structuredClone(comments),...decoration};
  }
  let copying=false;
  async function activateCopy(event){
    if(!event.target.closest('[data-word-button="copy"]') || (event.type==='keydown' && !['Enter',' '].includes(event.key)))return;
    event.preventDefault();
    if(copying || !uploadDocumentFile)return;
    copying=true;
    const report=text=>{const status=root.querySelector('.word-block-message');if(status){status.textContent=text;status.hidden=false;}};
    try{
      const name=await openMacPrompt({title:'创建文档副本',label:'副本名称',defaultValue:(fileName || '文档.docx').replace(/\.docx$/i,'')+' - 副本',validate:v=>v.trim()?'':'请输入副本名称'});
      if(!name || listeners.signal.aborted)return;
      const blob=await exportDocumentDocx(model());
      if(listeners.signal.aborted)return;
      await uploadDocumentFile(new File([blob],name.trim().replace(/\.docx$/i,'')+'.docx',{type:blob.type}));
      report('副本已保存到当前文件夹');
    }catch(error){report(error.message || '创建副本失败');}
    finally{copying=false;}
  }
  page.addEventListener('click',activateCopy,{signal:listeners.signal});
  page.addEventListener('keydown',activateCopy,{signal:listeners.signal});
  function paragraphURL(value){
    let url;
    try{url=new URL(value);}catch{return null;}
    return url.origin===location.origin && url.pathname===location.pathname && url.searchParams.get('openFile')==='1'
      && /^\d+$/.test(url.searchParams.get('document') || '') && /^\d+$/.test(url.searchParams.get('documentProject') || '')
      && /^[\w-]{1,80}$/.test(url.searchParams.get('block') || '') ? url : null;
  }
  function showParagraph(id){
    const target=[...page.children].find(node=>node.dataset.blockId===id);
    if(target){
      target.scrollIntoView({block:'center'});
      target.animate([{backgroundColor:'#dce8ff'},{backgroundColor:'transparent'}],{duration:1300});
    }else{
      const message=workspace.querySelector('.word-block-message');
      if(message){message.hidden=false;message.textContent='链接指向的段落已移除';}
    }
  }
  page.addEventListener('click',event=>{
    const link=event.target.closest('a[href]');
    if(!link || event.defaultPrevented)return;
    const anchor=paragraphURL(link.href);
    if(anchor && !event.metaKey && !event.ctrlKey && Number(anchor.searchParams.get('document'))===teamContext?.documentID && Number(anchor.searchParams.get('documentProject'))===teamContext?.projectID){
      event.preventDefault();showParagraph(anchor.searchParams.get('block'));return;
    }
    if(!page.isContentEditable || !anchor && link.dataset.wordButton!=='link')return;
    const url=safeLink(link.href);
    if(url){event.preventDefault();window.open(url,'_blank','noopener,noreferrer');}
  },{signal:listeners.signal});

  function updateOutline() {
    const nodes=[...page.querySelectorAll(headings)];
    const keys=JSON.stringify(nodes.map(node=>[node.tagName,node.textContent]));
    outlineItems=nodes;
    if(outlineKeys!==keys){
      outlineKeys=keys;listing.replaceChildren();
      nodes.forEach((heading,index)=>{
        const link=document.createElement('button');link.type='button';link.textContent=heading.textContent.trim() || '无标题';
        link.style.setProperty('--outline-level',heading.tagName.slice(1));
        link.onclick=()=>{
          const target=outlineItems[index];if(!target)return;
          if(matchMedia('(max-width: 900px)').matches){outlineWanted=false;toggleOutline();}
          target.scrollIntoView({block:'start'});page.focus({preventScroll:true});
          window.getSelection().collapse(target,0); syncOutline(index);
        };
        listing.append(link);
      });
    }
    toggleOutline();syncOutline();
  }
  function toggleOutline(){
    outline.hidden=!outlineWanted || !outlineItems.length;
    if(outlineToggle){outlineToggle.hidden=!outlineItems.length;outlineToggle.setAttribute('aria-expanded',String(!outline.hidden));}
  }
  function syncOutline(selected) {
    if(outline.hidden)return;
    let index=selected;
    if(index===undefined){
      const top=scroll.getBoundingClientRect().top+30;
      index=outlineItems.findIndex(node=>node.getBoundingClientRect().top>top)-1;
      if(index===-2)index=outlineItems.length-1;
      index=Math.max(0,index);
    }
    [...listing.children].forEach((button,i)=>{if(i===index)button.setAttribute('aria-current','location');else button.removeAttribute('aria-current');});
  }
  outlineWanted=!matchMedia('(max-width: 900px)').matches;
  scroll.addEventListener('scroll',()=>syncOutline(),{passive:true,signal:listeners.signal});
  const trackedCommentRanges=new Map();
  const commentMemberRoleLabels={owner:'项目负责人',product:'产品/需求',developer:'开发',tester:'测试',observer:'观察者'};
  const loadCommentMembers = teamContext?.listMembers
    ? () => teamContext.listMembers()
    : (teamContext?.request && teamContext?.projectID
      ? async () => {
          const data = await teamContext.request('/api/v1/projects/' + teamContext.projectID + '/members', {signal: listeners.signal});
          const roleByUser = new Map((data.members || []).map(row => [Number(row.user_id), row.role || '']));
          return (data.users || [])
            .filter(u => !u.status || u.status === 'active')
            .map(u => {
              const name = String(u.display_name || u.username || '').trim();
              const role = roleByUser.get(Number(u.id)) || '';
              return {
                id: Number(u.id) || 0,
                name,
                username: String(u.username || '').trim(),
                avatarUrl: u.avatar_url || '',
                group: commentMemberRoleLabels[role] || ''
              };
            })
            .filter(u => u.name);
        }
      : null);
  const commentsUI=mountWordCommentsUI({
    workspace:root.querySelector('.word-workspace'),
    scroll,
    column,
    page,
    notes,
    canWrite,
    isReading:()=>readOnly,
    author,
    authorId:Number(teamContext?.accountID),
    authorAvatar:authorAvatar || (author && author===creatorName ? creatorAvatar : ''),
    creatorName,
    creatorAvatar,
    loadMembers:loadCommentMembers,
    getComments:()=>comments,
    setComments:next=>{comments=next;},
    newID,
    changed,
    onCopyLink:onBlockAction ? (block)=>onBlockAction('link',block) : null,
    onRefreshDock:()=>refreshDock?.(),
    signal:listeners.signal
  });
  function paintNotes() {
    commentsUI.render();
  }
  async function addComment(block,range) {
    if(!canWrite || !block)return;
    commentsUI.openComposer(block,range);
  }
  function setContent(value) {
    const replacing=Boolean(currentDocument) && !historyBusy;
    decoration={};
    if(typeof value?.title==='string' && value.title)decoration.title=value.title;
    if(title.value!==(decoration.title || ''))title.value=decoration.title || '';
    if(typeof value?.icon==='string' && value.icon.length<=12)decoration.icon=value.icon;
    if(typeof value?.cover==='string' && imageTypes.test(value.cover))decoration.cover=value.cover;
    paintHeader?.();
    const clean = sanitize(value?.html); assignBlocks(clean,true);
    const userSelection=window.getSelection();
    const previous=new Map([...page.children].map(block=>[block.dataset.blockId,block]));
    function position(node,offset) {
      if(!node || !page.contains(node))return null;
      const block=(node.nodeType===1?node:node.parentElement)?.closest('[data-block-id]');
      if(!block)return null;
      const range=document.createRange();range.selectNodeContents(block);range.setEnd(node,offset);
      return {id:block.dataset.blockId,index:[...page.children].indexOf(block),offset:range.toString().length};
    }
    function locate(pos) {
      const block=[...page.children].find(b=>b.dataset.blockId===pos.id) || page.children[Math.min(pos.index,page.children.length-1)];
      if(!block)return [page,0];
      const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);let remaining=pos.offset,last,leaf;
      while ((leaf=walker.nextNode())) {
        if (remaining<=leaf.length)return [leaf,remaining];
        remaining-=leaf.length;last=leaf;
      }
      return last ? [last,last.length] : [block,0];
    }
    const anchor=position(userSelection?.anchorNode,userSelection?.anchorOffset);
    const focus=position(userSelection?.focusNode,userSelection?.focusOffset);
    let index=0;
    for(const replacement of [...clean.children]) {
      const old=previous.get(replacement.dataset.blockId);
      const reuse=old && (old.isEqualNode(replacement) ||
        (hasLiveContent(old) && savedBlockHTML(old)===replacement.outerHTML));
      const block=reuse?old:replacement;
      if (page.children[index]!==block) page.insertBefore(block,page.children[index] || null);
      if (old && old!==block)old.remove();
      index++;
    }
    while(page.children.length>index)page.lastElementChild.remove();
    if(readOnly) for(const box of page.querySelectorAll('input[type=checkbox]'))box.disabled=true;
    if (anchor && focus)userSelection.setBaseAndExtent(...locate(anchor),...locate(focus));
    comments=cleanComments(value?.comments);trackedCommentRanges.clear();updateCommentAnchors(page,comments,trackedCommentRanges);
    paintNotes();updateOutline();revisions.refresh();
    currentDocument=snapshot();
    changeGroup='';
    if(replacing){trimConflictingHistory();syncFormatting();}
  }
  setContent(content);
  if(/^[\w-]{1,80}$/.test(initialSelection?.block || '')){
    const id=initialSelection.block;
    requestAnimationFrame(()=>{if(page.isConnected)showParagraph(id);});
  }
  if(/^[\w-]{1,80}$/.test(initialSelection?.syncBlock || '')){
    const target=[...page.querySelectorAll('[data-word-sync]')].find(node=>node.dataset.wordSync===initialSelection.syncBlock);
    if(target)requestAnimationFrame(()=>{if(target.isConnected)target.scrollIntoView({block:'center'});});
  }
  function changed(event) {
    if((readOnly && !(canWrite && event?.comment)) || composing || pendingFormat || historyBusy)return;
    const anchor=event?.target && event.target!==page ? event.target : getSelection()?.anchorNode;
    const synced=(anchor?.nodeType===1?anchor:anchor?.parentElement)?.closest('[data-word-sync]');
    if(synced && page.contains(synced))for(const peer of page.querySelectorAll('[data-word-sync]')){
      if(!peer.contains(synced) && !synced.contains(peer) && peer.dataset.wordSync===synced.dataset.wordSync && peer.innerHTML!==synced.innerHTML)
        peer.replaceChildren(...[...synced.childNodes].map(node=>node.cloneNode(true)));
    }
    for(const font of page.querySelectorAll('font[size="7"]')) {
      font.style.fontSize=selectedSize+'pt';font.removeAttribute('size');
    }
    assignBlocks(page);updateOutline();updateCommentAnchors(page,comments,trackedCommentRanges);commentsUI.scheduleLayout();
    const next=snapshot(!readOnly && !event?.comment && event?.target!==title);
    if(currentDocument.html===next.html && currentDocument.title===next.title && currentDocument.icon===next.icon && currentDocument.cover===next.cover && JSON.stringify(currentDocument.comments)===JSON.stringify(next.comments))return;
    const group=event?.inputType==='insertText' || event?.inputType==='deleteContentBackward' ? (event.target===title?'title-':'')+event.inputType : '';
    if(group && group===changeGroup && Date.now()-changedAt<700 && undo.length)undo.at(-1).after=next;
    else undo.push({before:currentDocument,after:next});
    while(undo.length>1 && (undo.length>48 || undo.reduce((n,step)=>n+step.before.html.length,0)>3_000_000))undo.shift();
    redo.length=0;currentDocument=next;changeGroup=group;changedAt=Date.now();onChange();syncFormatting();
    revisions.refresh();
  }
  function stepHistory(backward) {
    const from=backward?undo:redo,to=backward?redo:undo;
    const entry=from.at(-1);if(!entry)return;
    const result=backward?mergeWordContent(entry.after,entry.before,currentDocument):mergeWordContent(entry.before,entry.after,currentDocument);
    if(result.conflict){from.length=0;syncFormatting();return;}
    historyBusy=true;
    try{setContent(result.content);from.pop();to.push(entry);trimConflictingHistory();onChange();}
    finally{historyBusy=false;syncFormatting();}
  }
  function trimConflictingHistory(){
    const past=undo.at(-1),next=redo.at(-1);
    if(past && mergeWordContent(past.after,past.before,currentDocument).conflict)undo.length=0;
    if(next && mergeWordContent(next.before,next.after,currentDocument).conflict)redo.length=0;
  }
  page.oncompositionstart = () => { composing = true; };
  page.oncompositionend = () => { composing = false; changed(); };
  page.oninput = changed;
  const selection = () => {
    const s = window.getSelection();
    return s?.rangeCount && page.contains(s.anchorNode) && page.contains(s.focusNode) ? s.getRangeAt(0).cloneRange() : null;
  };
  function restore(range) {
    page.focus();
    const s = window.getSelection();
    if (range && page.contains(range.commonAncestorContainer)) { s.removeAllRanges(); s.addRange(range); }
    else if (!selection()) s.collapse(page.lastElementChild,page.lastElementChild.childNodes.length);
  }
  function command(cmd,value) {
    if(readOnly || revisions.active())return;
    const before=[...page.children].map(block=>block.dataset.blockId);
    pendingFormat=true;
    try{document.execCommand(cmd,false,value);}
    finally{pendingFormat=false;}
    if(before.length===page.children.length) [...page.children].forEach((el,i)=>{if(!el.dataset.blockId)el.dataset.blockId=before[i];});
    changed();syncFormatting();
  }
  let group=tools;
  function startGroup(label) {
    group=document.createElement('div');group.className='word-tool-group';group.setAttribute('role','group');group.setAttribute('aria-label',label);tools.append(group);
  }
  function button(label,run,glyph,shortcut) {
    const btn = document.createElement('button'); btn.type='button'; btn.textContent=glyph || label; btn.onmousedown=e=>e.preventDefault();
    btn.setAttribute('aria-label',label);btn.title=shortcut?label+' ('+shortcut+')':label;
    if(glyph)btn.classList.add('word-icon-button');
    btn.onclick=async () => { const range=selection() || selectionMemory; restore(range); await run(range); }; group.append(btn); return btn;
  }
  function insert(node) { command('insertHTML',node.outerHTML); }
  async function insertFiles(files,range,resolveRange) {
    const anchor=range?.startContainer;
    const parent=anchor?.nodeType===1 ? anchor : anchor?.parentElement;
    const writable=()=>page.isConnected && page.isContentEditable && !revisions.active() &&
      (typeof resolveRange==='function' || (parent?.isContentEditable && page.contains(parent)));
    if(!writable())return;
    const selectedText=range?.toString();
    const fragment=document.createElement('div');
    for(const file of files){
      if(!writable())return;
      try{
        if(/^image\/(png|jpeg|gif|webp)$/i.test(file.type)){
          const src=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('图片读取失败'));
            reader.readAsDataURL(file);
          });
          if(!imageTypes.test(src))throw Error('图片格式不受支持');
          const img=document.createElement('img');img.alt=file.name;img.src=src;fragment.append(img);
        }else{
          if(!uploadDocumentFile)throw Error('当前文档无法上传附件');
          const href=safeLink(await uploadDocumentFile(file));
          if(!href)throw Error('附件链接无效');
          const link=document.createElement('a');link.href=href;link.textContent=file.name;link.target='_blank';link.rel='noopener noreferrer';fragment.append(link);
        }
      }catch(error){
        const status=workspace.querySelector('.word-block-message');
        if(status){status.hidden=false;status.textContent=file.name+'：'+(error.message || '文件插入失败');}
        break;
      }
    }
    if(!fragment.childElementCount || !writable() || !resolveRange && range.toString()!==selectedText)return;
    const target=resolveRange ? resolveRange() : range;
    if(!target || !page.contains(target.commonAncestorContainer))return;
    restore(target);command('insertHTML',fragment.innerHTML);
  }
  function selectTool(label,choices,run) {
    const select=document.createElement('select');select.setAttribute('aria-label',label);select.title=label;
    for(const [key,title] of choices)select.add(new Option(title,key));
    select.addEventListener('pointerdown',()=>{selectionMemory=selection() || selectionMemory;});
    select.onchange=()=>{const value=select.value;restore(selection() || selectionMemory);run(value);};group.append(select);return select;
  }
  const outlineButton=document.createElement('button');outlineButton.type='button';outlineButton.textContent='大纲';
  outlineButton.title='切换文档大纲';outlineButton.onclick=()=>{outlineWanted=!outlineWanted;toggleOutline();};
  tools.append(outlineButton);outlineToggle=outlineButton;toggleOutline();
  let style,size,alignment,undoButton,redoButton;
  let palette;
  function closePalette(focus=false){
    if(!palette)return;
    const {panel,trigger}=palette;panel.remove();trigger.setAttribute('aria-expanded','false');palette=null;
    if(focus)trigger.focus({preventScroll:true});
  }
  function colorButton(label,key,glyph,colors){
    const trigger=button(label,range=>{
      if(palette?.trigger===trigger){closePalette();return;}
      closePalette();
      const panel=document.createElement('div');panel.className='word-colors';
      panel.setAttribute('role','group');panel.setAttribute('aria-label',label);
      const apply=value=>{
        if(!safeColor(value))return;
        closePalette();restore(range);command(key,value);trigger.style.setProperty('--word-swatch',value);
      };
      for(const [name,value] of colors){
        const swatch=document.createElement('button');swatch.type='button';
        swatch.setAttribute('aria-label',name);swatch.title=name;swatch.style.setProperty('--word-swatch',value);
        swatch.onmousedown=e=>e.preventDefault();swatch.onclick=()=>apply(value);panel.append(swatch);
      }
      const custom=document.createElement('label'),input=document.createElement('input');
      custom.textContent='自定义';input.type='color';input.value=colors[0][1];input.setAttribute('aria-label','自定义'+label);
      input.onchange=()=>apply(input.value);custom.append(input);panel.append(custom);root.querySelector('.word-workspace').append(panel);
      const bounds=root.getBoundingClientRect(),rect=trigger.getBoundingClientRect();
      panel.style.insetInlineStart=Math.max(4,Math.min(rect.left-bounds.left,bounds.width-panel.offsetWidth-4))+'px';
      panel.style.top=tools.offsetHeight+'px';
      trigger.setAttribute('aria-expanded','true');palette={trigger,panel};
      panel.querySelector('button').focus({preventScroll:true});
    },glyph);
    trigger.classList.add('word-color-button');trigger.style.setProperty('--word-swatch',colors[0][1]);
    trigger.setAttribute('aria-expanded','false');trigger.dataset.wordColor=key;
  }
  if (!readOnly) {
    title.addEventListener('input',event=>{
      if(readOnly)return;
      if(title.value)decoration.title=title.value;else delete decoration.title;
      changed(event);
    },{signal:listeners.signal});
    title.addEventListener('keydown',event=>{
      if(event.key!=='Enter' || event.isComposing || readOnly)return;
      event.preventDefault();page.focus({preventScroll:true});getSelection().collapse(page.firstElementChild,0);
    },{signal:listeners.signal});
    startGroup('编辑历史');
    undoButton=button('撤销',()=>stepHistory(true),'↶','Ctrl/⌘ Z');
    redoButton=button('重做',()=>stepHistory(false),'↷','Ctrl/⌘ Shift Z');
    startGroup('段落与字号');
    style=selectTool('段落样式',[['p','正文'],...Array.from({length:6},(_,i)=>['h'+(i+1),'标题 '+(i+1)]),['blockquote','引用']],value=>command('formatBlock',value));
    size=selectTool('字号',officeSizes.map(pt=>[String(pt),String(pt)+' pt']),value=>{
      selectedSize=Number(value);document.execCommand('styleWithCSS',false,false);command('fontSize','7');
    });
    size.value=String(selectedSize);
    startGroup('文字格式');
    for (const [label,key,glyph] of [['粗体','bold','B'],['斜体','italic','I'],['下划线','underline','U'],['删除线','strikeThrough','S']]) {
      const b=button(label,()=>command(key),glyph); b.dataset.wordCommand=key;
    }
    colorButton('文字颜色','foreColor','A',[['墨黑','#1f2329'],['灰色','#646a73'],['红色','#d83931'],['橙色','#c76316'],['绿色','#258449'],['蓝色','#2468d8'],['紫色','#8141bf']]);
    colorButton('文字底纹','hiliteColor','▰',[['黄色','#fff1a8'],['橙色','#ffdbb5'],['红色','#ffc7c5'],['绿色','#c0efd0'],['蓝色','#c4dcff'],['紫色','#e4c9ff'],['灰色','#e5e7eb']]);
    startGroup('段落排版');
    alignment=selectTool('段落对齐',[['left','左对齐'],['center','居中'],['right','右对齐'],['justify','两端对齐']],value=>{
      const range=selection();if(!range)return;
      const targets=[...page.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,li,td,th,blockquote')].filter(block=>range.intersectsNode(block) && !block.querySelector('p,div,h1,h2,h3,h4,h5,h6,li,td,th,blockquote'));
      for(const block of targets)block.style.textAlign=value;
      changed();
    });
    for(const [label,key,glyph] of [['无序列表','insertUnorderedList','• ☰'],['有序列表','insertOrderedList','1. ☰']]){
      const b=button(label,()=>command(key),glyph);b.dataset.wordCommand=key;
    }
    startGroup('插入');
    async function insertLink(resolveRange){
      const url=await openMacPrompt({title:'插入链接',label:'链接地址',placeholder:'https://',confirmText:'插入',validate:v=>safeLink(v)?'':'请输入有效的网址或邮件链接'});
      if (!url || !safeLink(url) || !page.isConnected || !page.isContentEditable || revisions.active()) return;
      const range=resolveRange();
      if(!range || !page.contains(range.commonAncestorContainer))return;
      restore(range); const a=document.createElement('a'); a.href=safeLink(url); a.textContent=range.toString() || url; insert(a);
    }
    function insertImage(range,resolveRange){
      const input=document.createElement('input'); input.type='file'; input.accept='image/png,image/jpeg,image/gif,image/webp';
      input.onchange=()=>{
        const file=input.files[0]; if(!file)return;
        void insertFiles([file],range,resolveRange);
      }; input.click();
    }
    button('链接',range=>insertLink(()=>range || selection()));
    button('图片',range=>insertImage(range || selection()));
    page.addEventListener('word-insert-at-range',event=>{
      const {name,resolveRange}=event.detail || {};
      if(typeof resolveRange!=='function' || !page.isContentEditable || revisions.active())return;
      if(name==='链接')void insertLink(resolveRange);
      if(name==='图片')insertImage(null,resolveRange);
    },{signal:listeners.signal});
    button('表格',()=>{const table=document.createElement('table'); for(let row=0;row<2;row++) { const tr=table.insertRow(); for(let col=0;col<2;col++) tr.insertCell().append(document.createElement('br')); } insert(table);});
    button('批注',async range=>{
      let block=range?.startContainer; if (block?.nodeType===3) block=block.parentElement;
      while(block && block.parentElement!==page)block=block.parentElement;
      await addComment(block || page.firstElementChild,range);
    });
    page.onpaste=e=>{
      if (!e.clipboardData || !e.target.isContentEditable || e.target.closest('input,textarea,select')) return;
      e.preventDefault();
      const files=[...e.clipboardData.files];
      if(files.length && !e.clipboardData.getData('text/plain').trim()) {
        void insertFiles(files,selection());return;
      }
      const text=e.clipboardData.getData('text/plain');
      const html=e.clipboardData.getData('text/html') || syncLinkHTML(text);
      if (html) {
        const clean=sanitize(html);
        separateCopiedPolls(clean,page);separateCopiedDates(clean,page);
        command('insertHTML',pasteSyncReferences(clean,page,teamContext));
      }
      else if(paragraphURL(text)){
        const link=document.createElement('a');link.href=text;link.textContent=text;link.target='_blank';link.rel='noopener noreferrer';
        insert(link);
      }else command('insertText',text);
    };
    page.addEventListener('change',e=>{
      if(!e.target.matches('input[type=checkbox]'))return;
      e.target.defaultChecked=e.target.checked;changed(e);
    },{signal:listeners.signal});
    page.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();},{signal:listeners.signal});
    page.ondrop=e=>{
      if(e.target.closest('input,textarea,select'))return;
      e.preventDefault();
      const files=[...e.dataTransfer.files];
      if(files.length){
        const caret=document.caretPositionFromPoint?.(e.clientX,e.clientY);
        let range;
        if(caret){range=document.createRange();range.setStart(caret.offsetNode,caret.offset);range.collapse(true);}
        else range=document.caretRangeFromPoint?.(e.clientX,e.clientY);
        void insertFiles(files,range);return;
      }
      const text=e.dataTransfer.getData('text/plain');if(text)command('insertText',text);
    };
  }
  function syncFormatting() {
    if(undoButton)undoButton.disabled=!undo.length;
    if(redoButton)redoButton.disabled=!redo.length;
    const range=selection();if(!range)return;
    selectionMemory=range;
    for (const button of tools.querySelectorAll('[data-word-command]')) button.setAttribute('aria-pressed',String(document.queryCommandState(button.dataset.wordCommand)));
    const node=range.startContainer,element=node.nodeType===1?node:node.parentElement;
    const block=element.closest(headings+',p,div,li,td,th,blockquote');
    if(style)style.value=block?.matches(headings+',blockquote')?block.localName:'p';
    if(size){
      const pt=pointSize(getComputedStyle(element).fontSize) || 12;
      if(![...size.options].some(o=>o.value===String(pt)))size.add(new Option(pt+' pt',String(pt)));
      size.value=String(pt);
    }
    if(alignment){const align=getComputedStyle(block || element).textAlign;alignment.value=['center','right','justify'].includes(align)?align:'left';}
  }
  if (!readOnly) {
    document.addEventListener('selectionchange',syncFormatting,{signal:listeners.signal});
    page.addEventListener('pointerdown',()=>{changeGroup='';},{signal:listeners.signal});
    root.addEventListener('keydown',e=>{
      if(e.key==='Escape' && palette){e.preventDefault();e.stopPropagation();closePalette(true);return;}
      if(!e.isComposing && (e.ctrlKey || e.metaKey) && e.altKey && e.code==='KeyM' && canWrite && (page.contains(e.target) || e.target===page)){
        e.preventDefault();e.stopPropagation();
        const range=selection() || selectionMemory;
        let block=range?.startContainer;if(block?.nodeType===3)block=block.parentElement;
        while(block && block.parentElement!==page)block=block.parentElement;
        void addComment(block || page.firstElementChild,range);
        return;
      }
      if(readOnly)return;
      if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey || (e.target!==title && !page.contains(e.target) && !tools.contains(e.target)))return;
      const key=e.key.toLowerCase();
      if(key==='z' || key==='y'){
        e.preventDefault();stepHistory(key==='z' && !e.shiftKey);
      }
    },{signal:listeners.signal});
    page.addEventListener('beforeinput',e=>{
      if(e.inputType==='historyUndo' || e.inputType==='historyRedo'){
        e.preventDefault();stepHistory(e.inputType==='historyUndo');
      }
    },{signal:listeners.signal});
    document.addEventListener('pointerdown',e=>{if(palette && !palette.panel.contains(e.target) && !palette.trigger.contains(e.target))closePalette();},{signal:listeners.signal});
    syncFormatting();
    mountWritingTools({page,tools,scroll,selection,restore,command,changed,upload:uploadDocumentFile,teamContext,signal:listeners.signal,onBlockAction,onFind:tableFind});
  }
  const search=createWordSearch(page,{changed,readOnly,mayReplace:()=>!readOnly,trackReplacement:(range,value)=>revisions.active()?revisions.apply(range,value):null});
  paintHeader=mountDocumentHeader({column,readOnly,signal:listeners.signal,values:()=>decoration,change:(key,value)=>{
    if(readOnly)return;
    if(value)decoration[key]=value;else delete decoration[key];
    paintHeader();changed();
  }});
  paintHeader();
  if(creatorName || updatedAt || createdAt){
    const meta=document.createElement('div');meta.className='word-document-meta';
    if(creatorName){
      const by=document.createElement('span');by.className='word-document-author';
      const avatar=document.createElement('i');avatar.setAttribute('aria-hidden','true');avatar.dataset.initial=[...creatorName][0];
      if(creatorAvatar){
        const image=document.createElement('img');image.alt='';image.src=creatorAvatar;
        image.onerror=()=>image.remove();avatar.append(image);
      }
      by.append(avatar,creatorName);meta.append(by);
    }
    const date=new Date(updatedAt || createdAt);
    if(Number.isFinite(date.getTime())){
      const time=document.createElement('time');time.dateTime=date.toISOString();time.title=date.toLocaleString('zh-CN');
      time.textContent=(date.toDateString()===new Date().toDateString()?'今天':date.toLocaleDateString('zh-CN'))+(updatedAt?'修改':'创建');
      meta.append(time);
    }
    page.before(meta);
  }
  const workspace=root.querySelector('.word-workspace');
  const mountBlocks=()=>mountWordBlockMenu({workspace,page,scroll,readOnly,canComment:canWrite,changed,comment:addComment,onBlockAction,
    clipboardHTML:block=>syncClipboardHTML(block,teamContext),clipboardLink:syncClipboardLink});
  let blockMenu=mountBlocks();
  // Floating bottom-right dock (word count, quick find, comment toggle, back-to-top) + code-block copy overlay
  const dock=document.createElement('div');
  dock.className='word-floating-dock';
  dock.setAttribute('role','region');
  dock.setAttribute('aria-label','文档快捷工具');
  const wordCountPill=document.createElement('span');
  wordCountPill.className='word-stats-pill';
  const commentDockBtn=document.createElement('button');
  commentDockBtn.type='button';commentDockBtn.className='word-dock-btn';commentDockBtn.title='评论列表';
  commentDockBtn.setAttribute('aria-label','评论列表');
  const findDockBtn=document.createElement('button');
  findDockBtn.type='button';findDockBtn.className='word-dock-btn';findDockBtn.title='查找和替换（Ctrl+F）';
  findDockBtn.setAttribute('aria-label','查找和替换');
  findDockBtn.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>';
  findDockBtn.hidden=!onFind;
  findDockBtn.onclick=()=>onFind?.(findDockBtn);
  const topBtn=document.createElement('button');
  topBtn.type='button';topBtn.className='word-dock-btn word-back-to-top';topBtn.hidden=true;
  topBtn.title='返回顶部';topBtn.setAttribute('aria-label','返回顶部');
  topBtn.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3.5M4 7.5 8 3.5l4 4"/></svg>';
  topBtn.onclick=()=>scroll.scrollTo({top:0,behavior:'smooth'});
  dock.append(wordCountPill,findDockBtn,commentDockBtn,topBtn);
  workspace.append(dock);

  const codeCopy=document.createElement('button');
  codeCopy.type='button';codeCopy.className='word-code-copy';codeCopy.hidden=true;codeCopy.textContent='复制';
  codeCopy.setAttribute('aria-label','复制代码块');
  workspace.append(codeCopy);
  let activePre=null, copyResetTimer=0;
  function placeCodeCopy(pre){
    if(!pre || !page.contains(pre)){codeCopy.hidden=true;activePre=null;return;}
    const r=pre.getBoundingClientRect(), vr=scroll.getBoundingClientRect();
    if(r.bottom<vr.top || r.top>vr.bottom){codeCopy.hidden=true;return;}
    activePre=pre;codeCopy.hidden=false;
    codeCopy.style.left=Math.max(vr.left+4,r.right-codeCopy.offsetWidth-8)+'px';
    codeCopy.style.top=Math.max(vr.top+4,r.top+6)+'px';
  }
  codeCopy.onmousedown=e=>e.preventDefault();
  codeCopy.onclick=async()=>{
    if(!activePre)return;
    const text=activePre.textContent || '';
    try{await navigator.clipboard.writeText(text);}catch{
      const ta=document.createElement('textarea');ta.value=text;ta.style.cssText='position:fixed;opacity:0';
      document.body.append(ta);ta.select();try{document.execCommand('copy');}catch{}ta.remove();
    }
    codeCopy.textContent='已复制';
    clearTimeout(copyResetTimer);
    copyResetTimer=setTimeout(()=>{if(codeCopy.isConnected)codeCopy.textContent='复制';},1400);
  };
  page.addEventListener('pointerover',e=>{
    const pre=e.target.closest?.('pre');
    if(pre && page.contains(pre))placeCodeCopy(pre);
  },{signal:listeners.signal});
  workspace.addEventListener('pointerleave',()=>{codeCopy.hidden=true;activePre=null;},{signal:listeners.signal});

  function updateDockStats(){
    const raw=(title.value + ' ' + (page.innerText || '')).replace(/\s+/g,'');
    wordCountPill.textContent=raw.length+' 字';
    const openThreads=[...commentThreads(comments).keys()].filter(n=>!n.resolved).length;
    commentDockBtn.textContent='评论'+(openThreads?' ('+openThreads+')':'');
  }
  refreshDock=updateDockStats;
  commentDockBtn.onclick=()=>{
    commentsUI.toggleSidebar();
  };
  scroll.addEventListener('scroll',()=>{
    topBtn.hidden=scroll.scrollTop<=260;
    if(activePre)placeCodeCopy(activePre);
  },{passive:true,signal:listeners.signal});
  const dockObserver=new MutationObserver(updateDockStats);
  dockObserver.observe(page,{childList:true,characterData:true,subtree:true});
  title.addEventListener('input',updateDockStats,{signal:listeners.signal});
  updateDockStats();
  listeners.signal.addEventListener('abort',()=>{clearTimeout(copyResetTimer);dockObserver.disconnect();dock.remove();codeCopy.remove();},{once:true});
  function setReadingMode(reading){
    revisions.mode(reading?'read':'edit');
    title.readOnly=reading || !canWrite;
    if(!canWrite || reading===readOnly)return;
    readOnly=reading;
    closeTableTools();
    closePalette();blockMenu.destroy();blockMenu=mountBlocks();
    workspace.classList.toggle('word-reading',reading);
    title.readOnly=reading;
    page.contentEditable=String(!reading);page.setAttribute('aria-readonly',String(reading));
    for(const box of page.querySelectorAll('input[type=checkbox]'))box.disabled=reading;
    paintNotes();
  }
  function setMode(value){
    if(!['edit','suggest','read'].includes(value) || !canWrite)return;
    setReadingMode(value==='read');revisions.mode(value);
    title.readOnly=value!=='edit';
    if(value==='suggest')closeTableTools();
  }
  return {...search,getContent:model,setContent,setMode,setReadingMode,isReading:()=>readOnly,isSuggesting:revisions.active,exportFile:exportDocumentDocx,flushReminders:dateReminders.flush,
    reopenComment:id=>commentsUI.reopenComment(id),
    blockContent(block){return {html:sanitize(block.outerHTML,false).innerHTML,comments:[]};},
    insertTranslations(rows){
      if(readOnly || revisions.active())return false;
      const blocks=new Map([...page.children].map(block=>[block.dataset.blockId,block]));
      const changedRows=rows.filter(row=>row.translated?.trim() && row.translated!==row.source);
      if(!changedRows.length || changedRows.some(row=>blocks.get(row.id)?.innerText.trim()!==row.source))return false;
      for(const row of changedRows){const translation=document.createElement('p');translation.textContent=row.translated;blocks.get(row.id).after(translation);}
      changed();return true;
    },
    applyParagraphFormat(scope,alignment,spacing){
      if(readOnly || revisions.active())return;
      for(const paragraph of page.querySelectorAll(scope)){
        if(paragraph.closest('[contenteditable=false]'))continue;
        if(alignment){paragraph.style.textAlign=alignment;continue;}
        const walker=document.createTreeWalker(paragraph,NodeFilter.SHOW_TEXT);
        while(walker.nextNode()){
          const text=walker.currentNode;
          if(text.parentElement.closest('[contenteditable=false],code,pre'))continue;
          const gap=spacing==='add'?' ':'';
          text.data=text.data.replace(/(\p{Script=Han}) *(?=[a-z0-9])/giu,'$1'+gap)
            .replace(/([a-z0-9]) *(?=\p{Script=Han})/giu,'$1'+gap);
        }
      }
      changed();
    },
    async openWidgets(){
      if(readOnly || revisions.active())return;
      const range=selection() || selectionMemory;
      const block=await createWordWidget('更多小组件',{workspace,signal:listeners.signal});
      if(block && page.isConnected && !readOnly && !revisions.active()){restore(range);insert(block);}
    },
    insertGlossaryTerm(term,definition){
      if(readOnly || revisions.active() || !term)return;
      const p=document.createElement('p');
      const strong=document.createElement('strong');strong.textContent=term+'：';
      p.append(strong,document.createTextNode(definition || ''));
      const range=selection() || selectionMemory;
      if(range && page.contains(range.commonAncestorContainer)){restore(range);insert(p);}
      else{page.append(p);changed();}
    },
    destroy:()=>{closePalette();listeners.abort();search.destroy();blockMenu.destroy();}};
}
