import {loadLibrary} from './attachment-document-preview.js?v=20261125-native';

const w14='http://schemas.microsoft.com/office/word/2010/wordml',w15='http://schemas.microsoft.com/office/word/2012/wordml';

function topBlock(root,node){
  let el=node?.nodeType===1?node:node?.parentElement;
  while(el && el!==root && el.parentNode!==root)el=el.parentElement;
  return el?.parentNode===root?el:null;
}

function textOffset(block,node,offset){
  const prefix=document.createRange();
  prefix.selectNodeContents(block);prefix.setEnd(node,offset);
  return prefix.toString().length;
}

export function commentAnchor(root,range){
  if(!range || range.collapsed)return null;
  const startsAtRoot=range.startContainer===root,endsAtRoot=range.endContainer===root;
  const from=startsAtRoot?root.childNodes[range.startOffset]:topBlock(root,range.startContainer);
  const to=endsAtRoot?root.childNodes[range.endOffset-1]:topBlock(root,range.endContainer);
  if(!from?.dataset?.blockId || !to?.dataset?.blockId)return null;
  return {blockId:from.dataset.blockId,endBlockId:to.dataset.blockId,start:startsAtRoot?0:textOffset(from,range.startContainer,range.startOffset),
    end:endsAtRoot?to.textContent.length:textOffset(to,range.endContainer,range.endOffset),quote:range.toString()};
}

function point(block,offset){
  const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    if(offset<=node.length)return [node,offset];
    offset-=node.length;
  }
  if(offset===0)return [block,block.childNodes.length];
}

export function commentRange(root,note){
  if(typeof note.quote!=='string' || !note.quote)return null;
  const blocks=[...root.children];
  const first=blocks.find(b=>b.dataset.blockId===note.blockId),last=blocks.find(b=>b.dataset.blockId===note.endBlockId);
  if(!first || !last)return null;
  const make=(start,end)=>{
    const a=point(first,start),b=point(last,end);
    if(!a || !b)return null;
    const range=document.createRange();range.setStart(...a);range.setEnd(...b);
    return range.toString()===note.quote?range:null;
  };
  const original=make(note.start,note.end);
  if(original)return original;
  const span=blocks.slice(blocks.indexOf(first),blocks.indexOf(last)+1);
  const value=span.map(el=>el.textContent).join(''),offset=value.indexOf(note.quote);
  if(offset<0 || value.lastIndexOf(note.quote)!==offset)return null;
  const endInLast=offset+note.quote.length-(value.length-last.textContent.length);
  return offset<=first.textContent.length && endInLast>=0?make(offset,endInLast):null;
}

export function updateCommentAnchors(root,notes,tracked){
  if(!notes.length && !tracked.size)return;
  const current=new Set();
  for(const note of notes){
    if(!note.quote)continue;
    let range=tracked.get(note.id);
    if(!range || !root.contains(range.commonAncestorContainer) || range.toString()!==note.quote)range=commentRange(root,note);
    if(!range)continue;
    const anchor=commentAnchor(root,range);
    if(!anchor)continue;
    Object.assign(note,anchor);tracked.set(note.id,range);current.add(note.id);
  }
  for(const id of tracked.keys())if(!current.has(id))tracked.delete(id);
}

export function commentThreads(notes){
  const byId=new Map(notes.map(note=>[note.id,note])),owners=new Map(),threads=new Map();
  for(const note of notes){
    let root=note;
    const path=new Set();
    while(!owners.has(root) && !path.has(root) && byId.has(root.parentId)){
      path.add(root);root=byId.get(root.parentId);
    }
    root=owners.get(root) || root;
    for(const ancestor of path)owners.set(ancestor,root);
    owners.set(root,root);
    if(!threads.has(root))threads.set(root,[]);
    if(note!==root)threads.get(root).push(note);
  }
  return threads;
}

export function markCommentRanges(root,notes){
  const marked=new Set();
  for(const [index,note] of notes.entries()){
    const range=commentRange(root,note);
    if(!range)continue;
    for(const end of [true,false]){
      const pin=document.createElement('span');pin.dataset.docxComment=end?'end':'start';pin.dataset.note=String(index);
      const at=range.cloneRange();at.collapse(!end);at.insertNode(pin);
    }
    marked.add(index);
  }
  return marked;
}

export function readComments(doc,extensions){
  if(!doc)return [];
  const ns=doc.documentElement.namespaceURI;
  const refs=new Map(),notes=[];
  for(const el of doc.getElementsByTagNameNS(ns,'comment')){
    const key=el.getAttributeNS(ns,'id'),paragraphs=[...el.getElementsByTagNameNS(ns,'p')];
    if(!/^\d+$/.test(key))continue;
    const id='docx-comment-'+key;
    const text=paragraphs.map(p=>[...p.getElementsByTagNameNS(ns,'*')].map(node=>{
      if(node.localName==='t')return node.textContent;
      if(node.localName==='tab')return '\t';
      if(node.localName==='br' || node.localName==='cr')return '\n';
      return '';
    }).join('')).join('\n');
    const note={id,text,blockId:'',author:el.getAttributeNS(ns,'author') || '',createdAt:el.getAttributeNS(ns,'date') || ''};
    const paragraphId=paragraphs.at(-1)?.getAttributeNS(w14,'paraId');
    if(paragraphId)refs.set(paragraphId,note);
    notes.push(note);
  }
  for(const ext of extensions?.getElementsByTagNameNS(w15,'commentEx') || []){
    const note=refs.get(ext.getAttributeNS(w15,'paraId'));
    if(!note)continue;
    const parent=refs.get(ext.getAttributeNS(w15,'paraIdParent'));
    if(parent && parent!==note)note.parentId=parent.id;
    if(['1','true'].includes(ext.getAttributeNS(w15,'done')))note.resolved=true;
  }
  return notes;
}

export async function writeCommentThreads(blob,notes){
  if(!notes?.some(note=>note.parentId || note.resolved))return blob;
  const [XLSX,bytes]=await Promise.all([loadLibrary('XLSX','/vendor/xlsx.full.min.js'),blob.arrayBuffer()]);
  const cfb=XLSX.CFB,zip=cfb.read(new Uint8Array(bytes),{type:'array'});
  const xml=path=>new DOMParser().parseFromString(new TextDecoder().decode(cfb.find(zip,'/'+path).content),'application/xml');
  const write=(path,doc)=>{
    const content=new TextEncoder().encode(new XMLSerializer().serializeToString(doc)),existing=cfb.find(zip,'/'+path);
    if(existing){existing.content=content;existing.size=content.byteLength;}
    else cfb.utils.cfb_add(zip,path,content);
  };
  const comments=xml('word/comments.xml'),rels=xml('word/_rels/document.xml.rels'),types=xml('[Content_Types].xml');
  const extra=document.implementation.createDocument(w15,'w15:commentsEx');
  const ns=comments.documentElement.namespaceURI;
  const id=i=>(i+1).toString(16).toUpperCase().padStart(8,'0');
  const ids=new Map(notes.map((item,i)=>[item.id,id(i)]));
  for(const el of comments.getElementsByTagNameNS(ns,'comment')){
    const index=Number(el.getAttributeNS(ns,'id')),note=notes[index];
    const p=[...el.getElementsByTagNameNS(ns,'p')].at(-1);if(!note || !p)continue;
    p.setAttributeNS(w14,'w14:paraId',id(index));
    const entry=extra.createElementNS(w15,'w15:commentEx');
    entry.setAttributeNS(w15,'w15:paraId',id(index));
    entry.setAttributeNS(w15,'w15:done',note.resolved?'1':'0');
    if(note.parentId && ids.has(note.parentId))entry.setAttributeNS(w15,'w15:paraIdParent',ids.get(note.parentId));
    extra.documentElement.append(entry);
  }
  const rel=rels.createElementNS(rels.documentElement.namespaceURI,'Relationship');
  rel.setAttribute('Id','rIdDocumentCommentsExtended');
  rel.setAttribute('Type','http://schemas.microsoft.com/office/2011/relationships/commentsExtended');rel.setAttribute('Target','commentsExtended.xml');
  rels.documentElement.append(rel);
  const type=types.createElementNS(types.documentElement.namespaceURI,'Override');
  type.setAttribute('PartName','/word/commentsExtended.xml');type.setAttribute('ContentType','application/vnd.ms-word.commentsExtended+xml');
  types.documentElement.append(type);
  write('word/comments.xml',comments);write('word/commentsExtended.xml',extra);write('word/_rels/document.xml.rels',rels);write('[Content_Types].xml',types);
  return new Blob([cfb.write(zip,{type:'array',fileType:'zip',compression:true})],{type:blob.type});
}

export function restoreCommentAnchors(html,notes){
  const template=document.createElement('template');template.innerHTML=html;
  const pins=new Map(),root=template.content;
  for(const marker of root.querySelectorAll('[data-docx-comment]')){
    const block=topBlock(root,marker);
    if(!block)continue;
    if(!block.dataset.blockId)block.dataset.blockId='comment-block-'+[...root.children].indexOf(block);
    const item=pins.get(marker.dataset.note) || {};
    item[marker.dataset.docxComment]=marker;pins.set(marker.dataset.note,item);
  }
  for(const note of notes){
    const pin=pins.get(note.id);
    const start=pin?.start || pin?.end,end=pin?.end || pin?.start;
    if(!start)continue;
    note.blockId=topBlock(root,start).dataset.blockId;
    if(start!==end){
      const range=document.createRange();range.setStartAfter(start);range.setEndBefore(end);
      Object.assign(note,commentAnchor(root,range));
    }
  }
  for(const marker of root.querySelectorAll('[data-docx-comment]'))marker.remove();
  return template.innerHTML;
}
