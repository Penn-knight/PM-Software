import {loadLibrary} from './attachment-document-preview.js?v=20261125-native';
import {parseDateReminder,dateReminderNode} from './document-word-date-reminder.js?v=2';
import {officeMathSource} from './document-docx-formula.js?v=1';
import {formulaNode} from './document-word-formula.js?v=1';
import {readComments,restoreCommentAnchors} from './document-word-comments.js?v=2';
import {revisionNode} from './document-word-revisions.js?v=2';

const wordNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const highlights = {
  black:'000000', blue:'0000FF', cyan:'00FFFF', green:'00FF00', magenta:'FF00FF', red:'FF0000', yellow:'FFFF00', white:'FFFFFF',
  darkBlue:'000080', darkCyan:'008080', darkGreen:'008000', darkMagenta:'800080', darkRed:'800000', darkYellow:'808000',
  darkGray:'808080', lightGray:'C0C0C0'
};
const hexColor = value => /^[0-9a-f]{6}$/i.test(value || '') ? '#' + value : '';
const child = (el, name) => el && [...el.children].find(n => n.namespaceURI === wordNS && n.localName === name);
const attr = (el, name = 'val') => el?.getAttributeNS(wordNS, name);
const all = (el, name) => el?.getElementsByTagNameNS(wordNS, name) || [];

function runAppearance(properties) {
  const format = {};
  const halfPoints = Number(attr(child(properties, 'sz')));
  if (halfPoints >= 2 && halfPoints <= 3276) format.fontSize = halfPoints / 2 + 'pt';
  const color = hexColor(attr(child(properties, 'color')));
  if (color) format.color = color;
  const highlight = attr(child(properties, 'highlight'));
  const fill = hexColor(highlights[highlight]) || hexColor(attr(child(properties, 'shd'), 'fill'));
  if (fill) format.backgroundColor = fill;
  const strike = child(properties, 'strike') || child(properties, 'dstrike');
  if (strike) format.textDecorationLine = ['false','0','off'].includes(attr(strike)) ? 'none' : 'line-through';
  return format;
}

function paragraphAppearance(properties, styleName = '') {
  const format = {};
  const alignment = attr(child(properties, 'jc'));
  if (['center','left','right'].includes(alignment)) format.textAlign = alignment;
  else if (alignment === 'both' || alignment === 'distribute') format.textAlign = 'justify';
  else if (alignment === 'start' || alignment === 'end') format.textAlign = alignment === 'start' ? 'left' : 'right';
  const indentation = child(properties,'ind');
  const twips = attr(indentation,'start') ?? attr(indentation,'left');
  if (twips && /^\d+$/.test(twips) && Number(twips) <= 5760) format.marginLeft = Number(twips) / 20 + 'pt';
  const shading = hexColor(attr(child(properties,'shd'),'fill'));
  if (shading) format.backgroundColor = shading;
  const level = attr(child(properties, 'outlineLvl'));
  const heading = /^(?:heading|标题)\s*([1-6])$/i.exec(styleName);
  if (/^[0-5]$/.test(level || '')) format.tag = 'h' + (Number(level) + 1);
  else if (heading) format.tag = 'h' + heading[1];
  else if (/^(?:quote|intense quote|引用|明显引用)$/i.test(styleName)) format.tag = 'blockquote';
  else if (/^(?:code ?block|source code|代码块)$/i.test(styleName)) format.tag = 'pre';
  return format;
}

function styleResolver(doc) {
  const definitions = new Map(Array.from(all(doc, 'style'), el => [attr(el,'styleId'),el]));
  const resolved = new Map();
  function lookup(id, parents = new Set()) {
    if (!definitions.has(id) || parents.has(id)) return {};
    if (resolved.has(id)) return resolved.get(id);
    const definition = definitions.get(id);
    parents.add(id);
    const base = lookup(attr(child(definition, 'basedOn')), parents);
    const value = {
      run:{...base.run, ...runAppearance(child(definition,'rPr'))},
      paragraph:{...base.paragraph, ...paragraphAppearance(child(definition,'pPr'),attr(child(definition,'name')) || id)}
    };
    resolved.set(id, value);
    return value;
  }
  return lookup;
}

function readXml(entry) {
  if (!entry?.content) return null;
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(entry.content),'application/xml');
  return xml.getElementsByTagName('parsererror').length ? null : xml;
}

// Mammoth handles images, links, lists, tables and tracked changes. Annotate only
// the text that needs additional presentation so duplicated text never has to be matched by value.
function annotatedDocument(bytes, CFB) {
  const archive = CFB.read(new Uint8Array(bytes), {type:'array'});
  const main = CFB.find(archive,'/word/document.xml');
  const doc = readXml(main);
  if (!doc || doc.documentElement.namespaceURI !== wordNS) return null;
  const lookup = styleResolver(readXml(CFB.find(archive,'/word/styles.xml')));
  const prefix = '\uE000' + crypto.getRandomValues(new Uint32Array(2)).join('-') + ':';
  const marks = [];
  function mark(type, format) {
    return prefix + type + (marks.push(format) - 1) + ';';
  }
  const comments=readComments(readXml(CFB.find(archive,'/word/comments.xml')),readXml(CFB.find(archive,'/word/commentsExtended.xml')));
  if(comments.length){
    const ids=new Set(comments.map(note=>note.id)),found=new Set();
    for(const [name,edge] of [['commentRangeStart','start'],['commentRangeEnd','end'],['commentReference','point']]){
      for(const anchor of Array.from(all(doc,name))){
        const id='docx-comment-'+attr(anchor,'id');
        if(!ids.has(id) || edge==='point' && found.has(id))continue;
        const run=doc.createElementNS(wordNS,'w:r'),t=doc.createElementNS(wordNS,'w:t');
        t.textContent=mark('a',{id,edge:edge==='point'?'start':edge});run.append(t);
        const position=edge==='point' && anchor.parentNode.localName==='r'?anchor.parentNode:anchor;
        position.before(run);found.add(id);
      }
    }
  }
  // Mammoth accepts inserted text and omits deletions. Preserve the revision on
  // each run before conversion so bold, hyperlinks and repeated text stay anchored.
  const tracked=[...all(doc,'ins'),...all(doc,'del')];
  let groups=[];
  if(tracked.length) {
    const properties=readXml(CFB.find(archive,'/docProps/custom.xml'));
    const value=properties?.querySelector('property[name="PMRevisionGroups"]')?.textContent;
    if(value && value.length<=4*1024*1024)try{
      const parsed=JSON.parse(value);if(Array.isArray(parsed))groups=parsed;
    }catch{/* Third-party documents need only their native Word revision metadata. */}
  }
  let serial=0;
  for (const group of tracked) {
    const author=(attr(group,'author') || '').slice(0,160), date=attr(group,'date') || '';
    const id=attr(group,'id'),match=/^\d+$/.test(id || '') && groups[id];
    const same=Array.isArray(match) && /^[\w-]{1,90}$/.test(match[0]) && match[1]===group.localName && match[2]===author && match[3]===date;
    const info={id:same?match[0]:'word-change-'+serial++,kind:group.localName,author,date};
    if(group.parentElement?.localName==='rPr'){
      const p=group.parentElement.parentElement?.parentElement;
      if(p?.localName==='p' && p.namespaceURI===wordNS){
        const run=doc.createElementNS(wordNS,'w:r'),t=doc.createElementNS(wordNS,'w:t');
        t.textContent=mark('b',{...info,paragraph:true});run.append(t);p.append(run);group.remove();
      }
      continue;
    }
    for (const run of all(group,'r')) for (const item of Array.from(run.children)) {
      if(!['t','delText','br','tab'].includes(item.localName) || item.namespaceURI!==wordNS)continue;
      const t=doc.createElementNS(wordNS,'w:t');t.setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:space','preserve');
      const value=item.localName==='br'?'\n':item.localName==='tab'?'\t':item.textContent;
      t.textContent=mark('v',info)+value+prefix+'q;';item.replaceWith(t);
    }
    group.replaceWith(...group.childNodes);
  }
  const word2010='http://schemas.microsoft.com/office/word/2010/wordml';
  for (const control of Array.from(all(doc,'sdt'))) {
    const properties=child(control,'sdtPr');
    const checkbox=properties?.getElementsByTagNameNS(word2010,'checkbox')[0];
    if (!checkbox || checkbox.parentElement!==properties) continue;
    let ancestor=control.parentElement;
    while (ancestor && !(ancestor.localName==='p' && ancestor.namespaceURI===wordNS)) ancestor=ancestor.parentElement;
    if (!ancestor) continue;
    const checked=checkbox.getElementsByTagNameNS(word2010,'checked')[0];
    const enabled=Boolean(checked && !['0','off','false'].includes(checked.getAttributeNS(word2010,'val')));
    const run=doc.createElementNS(wordNS,'w:r'),text=doc.createElementNS(wordNS,'w:t');
    text.textContent=mark('c',enabled);run.append(text);control.replaceWith(run);
  }
  for (const equation of Array.from(doc.getElementsByTagNameNS('http://schemas.openxmlformats.org/officeDocument/2006/math','oMath'))) {
    const next = equation.nextElementSibling;
    if (attr(child(child(next,'rPr'),'rStyle')) === 'PMFormulaSource') continue;
    const source = officeMathSource(equation);
    if (!source.trim()) continue;
    const run = doc.createElementNS(wordNS,'w:r'), text = doc.createElementNS(wordNS,'w:t');
    text.textContent = mark('f',source); run.append(text); equation.replaceWith(run);
  }
  for (const group of Array.from(doc.getElementsByTagNameNS('http://schemas.openxmlformats.org/officeDocument/2006/math','oMathPara'))) {
    const runs = [...group.children].filter(node => node.namespaceURI === wordNS && node.localName === 'r');
    if (!runs.length) continue;
    if (group.parentElement?.namespaceURI === wordNS && group.parentElement.localName === 'p') group.replaceWith(...runs);
    else { const p = doc.createElementNS(wordNS,'w:p'); p.append(...runs); group.replaceWith(p); }
  }

  for (const p of all(doc,'p')) {
    const props = child(p,'pPr');
    const id = attr(child(props,'pStyle'));
    const style = lookup(id);
    const paragraph = {...style.paragraph, ...paragraphAppearance(props, id)};
    // Only the enclosing paragraph supplies a run's style. A textbox may itself contain paragraphs.
    for (const r of all(p,'r')) {
      let owner = r.parentElement;
      while (owner && !(owner.localName === 'p' && owner.namespaceURI === wordNS)) owner = owner.parentElement;
      if (owner !== p) continue;
      const rPr = child(r,'rPr');
      const run = {...style.run, ...lookup(attr(child(rPr,'rStyle'))).run, ...runAppearance(rPr)};
      if (!Object.keys(run).length) continue;
      for (const t of r.children) {
        if (t.namespaceURI !== wordNS || t.localName !== 't' || !t.textContent) continue;
        t.textContent = mark('r',run) + t.textContent + prefix + 'e;';
      }
    }
    if (Object.keys(paragraph).length) {
      const r = doc.createElementNS(wordNS,'w:r');
      const t = doc.createElementNS(wordNS,'w:t');
      t.textContent = mark('p',paragraph);
      r.append(t);
      p.insertBefore(r, props ? props.nextSibling : p.firstChild);
    }
  }
  if (!marks.length && !comments.length) return null;
  main.content = new TextEncoder().encode(new XMLSerializer().serializeToString(doc));
  main.size = main.content.length;
  const zip = CFB.write(archive, {fileType:'zip',type:'array'});
  const input = zip instanceof ArrayBuffer ? zip : Uint8Array.from(zip).buffer;
  return {input,marks,prefix,comments};
}

function restorePresentation(html, {marks,prefix}) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const walker = document.createTreeWalker(template.content,NodeFilter.SHOW_TEXT);
  const annotated = [];
  while (walker.nextNode()) if (walker.currentNode.data.includes(prefix)) annotated.push(walker.currentNode);
  const pattern = new RegExp(prefix + '([arpfcevqb])(\\d*);','g');
  for (const text of annotated) {
    const parts = document.createDocumentFragment();
    let style, revision, pos = 0;
    const append = value => {
      if (!value) return;
      let target=parts;
      if(revision){target=revisionNode(revision);parts.append(target);}
      if(style){const span=document.createElement('span');Object.assign(span.style,style);target.append(span);target=span;}
      for(const [index,line] of (revision?value.split('\n'):[value]).entries()){
        if(index)target.append(document.createElement('br'));
        if(line)target.append(document.createTextNode(line));
      }
    };
    for (const match of text.data.matchAll(pattern)) {
      append(text.data.slice(pos,match.index));
      pos = match.index + match[0].length;
      const format = marks[Number(match[2])];
      if(match[1]==='a'){
        const pin=document.createElement('span');pin.dataset.docxComment=format.edge;pin.dataset.note=format.id;parts.append(pin);
      }
      if (match[1] === 'b') parts.append(revisionNode(format));
      if (match[1] === 'f') parts.append(formulaNode(format));
      if (match[1] === 'c') {
        const box=document.createElement('input');box.type='checkbox';box.setAttribute('aria-label','完成待办');
        box.defaultChecked=format;parts.append(box);
      }
      if (match[1] === 'p' && format) {
        let block = text.parentElement.closest('p,h1,h2,h3,h4,h5,h6,blockquote,li,pre');
        if (block && format.tag && block.localName !== format.tag && block.localName !== 'li') {
          const replacement = document.createElement(format.tag);
          while (block.firstChild) replacement.append(block.firstChild);
          block.replaceWith(replacement);
          block = replacement;
        }
        if (block) {
          for (const property of ['textAlign','marginLeft','backgroundColor']) {
            if (format[property]) block.style[property] = format[property];
          }
        }
      }
      if(match[1]==='r')style=format;
      if(match[1]==='e')style=null;
      if(match[1]==='v')revision=format;
      if(match[1]==='q')revision=null;
    }
    append(text.data.slice(pos));
    text.replaceWith(parts);
  }
  for (const br of template.content.querySelectorAll('pre br')) br.replaceWith('\n');
  // Uniform list indentation belongs on the editable list block.
  for (const list of template.content.querySelectorAll('ol,ul')) {
    const items = [...list.children].filter(el => el.localName === 'li');
    const indent = items[0]?.style.marginLeft;
    if (indent && items.every(el => el.style.marginLeft === indent)) {
      list.style.marginLeft = indent;
      items.forEach(el => el.style.removeProperty('margin-left'));
    }
  }
  return template.innerHTML;
}

export async function importDocumentDocx(blob) {
  const [mammoth, XLSX, bytes] = await Promise.all([
    loadLibrary('mammoth','/vendor/mammoth.browser.js'), loadLibrary('XLSX','/vendor/xlsx.full.min.js'), blob.arrayBuffer()
  ]);
  const presentation = annotatedDocument(bytes, XLSX.CFB);
  const result = await mammoth.convertToHtml({arrayBuffer:presentation?.input || bytes}, {
    includeEmbeddedStyleMap:false, ignoreEmptyParagraphs:false,
    styleMap:['u => u', 'p.Title => p.pm-document-title:fresh', 'p.Quote => blockquote:fresh', 'p.IntenseQuote => blockquote:fresh', 'p.CodeBlock => pre:fresh', 'r.Code => code',
      'r.PMFormulaSource => span.pm-formula-source:fresh','r.PMCalloutSource => span.pm-callout-source:fresh',
      'r.PMDateLabel => span.pm-date-label:fresh','r.PMDateReminder => span.pm-date-reminder:fresh',
      'r.PMTimeline => span.pm-timeline-source:fresh',
      'r.PMTextDrawing => span.pm-text-drawing:fresh',
      'r.PMFollowButton => span.pm-button-follow:fresh','r.PMCopyButton => span.pm-button-copy:fresh','r.PMLinkButton => span.pm-button-link:fresh',
      'r.PMSyncSource => span.pm-sync-source:fresh','r.PMSyncReference => span.pm-sync-reference:fresh','r.PMPoll => span.pm-poll-source:fresh']
  });
  let html=presentation ? restorePresentation(result.value,presentation) : result.value;
  if(html.includes('pm-text-drawing')){
    const {restoreTextDrawings}=await import('./document-word-text-drawing.js?v=1');
    html=restoreTextDrawings(html);
  }
  if(html.includes('pm-timeline-source')){
    const {restoreTimelineTables}=await import('./document-word-timeline.js?v=1');
    html=restoreTimelineTables(html);
  }
  if(html.includes('pm-date-reminder')){
    const template=document.createElement('template');template.innerHTML=html;
    for(const marker of template.content.querySelectorAll('.pm-date-reminder')){
      const data=parseDateReminder(marker.textContent),label=marker.previousElementSibling;
      if(data && label?.matches('.pm-date-label'))label.replaceWith(dateReminderNode(data));
      marker.remove();
    }
    html=template.innerHTML;
  }
  if(html.includes('pm-button-')){
    const template=document.createElement('template');template.innerHTML=html;
    for(const node of template.content.querySelectorAll('span.pm-button-follow,span.pm-button-copy,span.pm-button-link')){
      if(node.classList.contains('pm-button-link')){
        const link=node.closest('a');if(link)link.dataset.wordButton='link';
        node.replaceWith(...node.childNodes);
      }else{
        node.dataset.wordButton=node.classList.contains('pm-button-follow')?'follow':'copy';
        node.removeAttribute('class');
      }
    }
    html=template.innerHTML;
  }
  if(html.includes('pm-poll-source')){
    const {restorePollBlocks}=await import('./document-word-poll.js?v=2');
    html=restorePollBlocks(html);
  }
  if(html.includes('pm-sync-')){
    const {restoreDocxSync}=await import('./document-word-sync.js?v=3');
    html=restoreDocxSync(html);
  }
  if(html.includes('pm-formula-source')){
    const template=document.createElement('template');template.innerHTML=html;
    for(const span of template.content.querySelectorAll('span.pm-formula-source'))span.replaceWith(formulaNode(span.textContent));
    html=template.innerHTML;
  }
  if(html.includes('pm-callout-source')){
    const {createCallout}=await import('./document-word-callout.js?v=1');
    const template=document.createElement('template');template.innerHTML=html;
    for(const span of template.content.querySelectorAll('span.pm-callout-source')){
      const table=span.closest('table'),cells=table?.rows[0]?.cells;
      if(!cells || table.rows.length!==1 || cells.length!==2 || span.closest('td')!==cells[0])continue;
      let data;try{data=JSON.parse(span.textContent);}catch{continue;}
      if(!Array.isArray(data) || data.length!==3)continue;
      const box=createCallout(data[0],data[1]);
      if(data[0]==='yellow' && data[2]==='FFF3CD')box.style.backgroundColor='#fff3cd';
      box.lastElementChild.replaceChildren(...cells[1].childNodes);table.replaceWith(box);
    }
    html=template.innerHTML;
  }
  if(html.includes('PMEmbeddedSheet')){
    const {restoreSheetPackages}=await import('./document-word-sheet-package.js?v=2');
    html=await restoreSheetPackages(html,bytes,XLSX);
  }
  if(html.includes('data:image/png;base64,')){
    const {drawingSourceFromImage}=await import('./document-word-drawing-png.js?v=1');
    const template=document.createElement('template');template.innerHTML=html;
    for(const img of template.content.querySelectorAll('img[src^="data:image/png;base64,"]')){
      const source=drawingSourceFromImage(img.getAttribute('src'));
      if(!source)continue;
      const {applyWordDrawingSource}=await import('./document-word-drawing.js?v=2');
      applyWordDrawingSource(img,source);
    }
    html=template.innerHTML;
  }
  let title;
  if(html.includes('pm-document-title')){
    const template=document.createElement('template');template.innerHTML=html;
    const heading=[...template.content.children].find(el=>el.matches('p.pm-document-title'));
    if(heading){title=heading.textContent;heading.remove();html=template.innerHTML;}
  }
  const comments=presentation?.comments || [];
  if(comments.length)html=restoreCommentAnchors(html,comments);
  return {html,comments,...(title?{title}:{})};
}

