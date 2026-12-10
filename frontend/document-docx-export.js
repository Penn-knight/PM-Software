import {loadLibrary} from './attachment-document-preview.js?v=20261125-native';
import {parseDateReminder,dateReminderText} from './document-word-date-reminder.js?v=2';
import {exportBaseBlocks} from './document-word-base.js?v=4';
import {exportTeamBlocks} from './document-word-team.js?v=5';
import {exportPollBlocks} from './document-word-poll.js?v=2';
import {markCommentRanges,writeCommentThreads} from './document-word-comments.js?v=2';
import {exportWordWidgets} from './document-docx-widgets.js?v=3';
import {revisionInfo} from './document-word-revisions.js?v=2';

const blockTags = new Set(['P','DIV','H1','H2','H3','H4','H5','H6','TABLE','UL','OL','BLOCKQUOTE','PRE','HR']);

function wordColor(value) {
  if (/^#[\da-f]{6}$/i.test(value)) return value.slice(1).toUpperCase();
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(value);
  if (!rgb || rgb.slice(1).some(n => Number(n) > 255)) return undefined;
  return rgb.slice(1).map(n => Number(n).toString(16).padStart(2,'0')).join('').toUpperCase();
}

function runFormat(node, inherited) {
  const style = {...inherited};
  const css = node.style;
  if (['B','STRONG'].includes(node.tagName) || /^(bold|[6-9]00)$/.test(css.fontWeight)) style.bold = true;
  if (['I','EM'].includes(node.tagName) || css.fontStyle === 'italic') style.italics = true;
  const decoration = css.textDecorationLine || css.textDecoration;
  if (node.tagName === 'U' || decoration.includes('underline')) style.underline = {};
  if (['S','STRIKE'].includes(node.tagName) || node.tagName==='DEL' && !revisionInfo(node) || decoration.includes('line-through')) style.strike = true;
  if (node.tagName === 'SUB') style.subScript = true;
  if (node.tagName === 'SUP') style.superScript = true;
  if (node.tagName === 'CODE') { style.style = 'Code'; style.font = 'Consolas'; }
  const color = wordColor(css.color);
  const fill = wordColor(css.backgroundColor);
  if (color) style.color = color;
  if (fill) style.shading = {type:'clear', fill, color:'auto'};
  const size = /^(\d+(?:\.\d+)?)(pt|px)$/.exec(css.fontSize);
  if (size) {
    const halfPoints = Math.round(Number(size[1]) * (size[2] === 'pt' ? 2 : 1.5));
    if (halfPoints >= 2 && halfPoints <= 3276) style.size = halfPoints;
  }
  return style;
}

async function imageRun(docx, node) {
  const src = node.getAttribute('src') || '';
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([a-z\d+/=\s]+)$/i.exec(src);
  if (!match) return new docx.TextRun(node.alt || '');
  const image = new Image();
  image.src = src;
  await image.decode();
  let type = match[1].toLowerCase();
  let binary = match[2];
  if (type === 'webp') {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    type = 'png';
    binary = canvas.toDataURL('image/png').split(',')[1];
  }
  const width = Number(node.getAttribute('width')) || image.naturalWidth;
  const height = Number(node.getAttribute('height')) || width * image.naturalHeight / image.naturalWidth;
  const scale = Math.min(1, 600 / width);
  let data=Uint8Array.from(atob(binary),char=>char.charCodeAt(0));
  if(type==='png' && node.dataset.wordDrawing){
    const {embedDrawingSource}=await import('./document-word-drawing-png.js?v=1');
    data=embedDrawingSource(data,node.dataset.wordDrawing);
  }
  return new docx.ImageRun({type: type === 'jpeg' ? 'jpg' : type, data,
    transformation: {width: Math.round(width * scale), height: Math.round(height * scale)}, altText:{title:node.alt, description:node.alt, name:'图片'}});
}

export async function exportDocumentDocx(content) {
  const D = await loadLibrary('docx', '/vendor/docx-9.6.1.js');
  const template = document.createElement('template');
  template.innerHTML = content?.html || '';
  const headingBookmarks=exportWordWidgets(template.content);
  const headingAnchors=new Set(headingBookmarks.values());
  exportBaseBlocks(template.content);
  exportTeamBlocks(template.content);
  exportPollBlocks(template.content);
  const numbering = [];
  const sheetBlocks = [];
  const annotations = (content?.comments || []).map((note,id) => ({id, blockId:note.blockId, author:note.author,
    date: Number.isFinite(Date.parse(note.createdAt)) ? new Date(note.createdAt) : undefined,
    children:note.text.split(/\r\n?|\n/).map(line=>new D.Paragraph({
      children:[new D.TextRun({children:line.split('\t').flatMap((part,i)=>i?[new D.Tab(),part]:[part])})]
    }))}));
  const anchored = markCommentRanges(template.content,content?.comments || []);

  const revisionGroups=[];
  function revisionAttributes(change) {
    const id=revisionGroups.push([change.id,change.kind,change.author || '编辑者',change.date])-1;
    return {id,author:change.author || '编辑者',date:change.date || undefined};
  }
  function textRun(format,value,review) {
    if(!review)return new D.TextRun({...format,...value});
    const Run=review.kind==='del'?D.DeletedTextRun:D.InsertedTextRun;
    return new Run({...format,...value,...revisionAttributes(review)});
  }
  async function inline(nodes, format = {}, review = null) {
    const runs = [];
    for (const node of nodes) {
      if (node.nodeType === 3) {
        for (const text of node.data.split(/([\n\t])/)) {
          if (text === '\n') runs.push(textRun(format,{break:1},review));
          else if (text === '\t') runs.push(textRun(format,{children:[new D.Tab()]},review));
          else if (text) runs.push(textRun(format,{text},review));
        }
        continue;
      }
      if (node.nodeType !== 1) continue;
      if(node.matches('span[data-docx-text-drawing]')){
        runs.push(new D.TextRun({style:'PMTextDrawing',vanish:true,text:node.textContent}));continue;
      }
      if (node.matches('span[data-docx-timeline]')) {
        runs.push(new D.TextRun({style:'PMTimeline',vanish:true,text:node.textContent}));
        continue;
      }
      if(node.hasAttribute('data-word-date')){
        const reminder=parseDateReminder(node.dataset.wordDate);
        if(reminder){
          runs.push(new D.TextRun({...format,style:'PMDateLabel',text:dateReminderText(reminder)}),
            new D.TextRun({style:'PMDateReminder',vanish:true,text:JSON.stringify(reminder)}));continue;
        }
      }
      if(node.matches('span[data-docx-comment]')){
        const id=Number(node.dataset.note);
        if(node.dataset.docxComment==='start')runs.push(new D.CommentRangeStart(id));
        else runs.push(new D.CommentRangeEnd(id),new D.TextRun({children:[new D.CommentReference(id)]}));
        continue;
      }
      if (node.dataset.wordBreak==='paragraph' && revisionInfo(node)) continue;
      if(node.matches('span[data-word-button="copy"],span[data-word-button="follow"]')){
        const follow=node.dataset.wordButton==='follow';
        runs.push(textRun({...format,style:follow?'PMFollowButton':'PMCopyButton'},{text:follow?'关注文档更新':'创建副本'},review));
        continue;
      }
      if (node.matches('span[data-word-formula]')) {
        const {formulaRuns} = await import('./document-docx-formula.js?v=1');
        runs.push(...await formulaRuns(D, node.textContent));
        continue;
      }
      if (node.matches('input[type="checkbox"]')) {
        runs.push(new D.CheckBox({checked:node.hasAttribute('checked'),alias:'完成待办',checkedState:{value:'2611',font:'Segoe UI Symbol'},uncheckedState:{value:'2610',font:'Segoe UI Symbol'}}));
        continue;
      }
      if (node.tagName === 'BR') { runs.push(textRun(format,{break:1},review)); continue; }
      if (node.tagName === 'IMG') { runs.push(await imageRun(D,node)); continue; }
      const style = runFormat(node,format);
      const link = node.tagName === 'A' && node.getAttribute('href');
      if (link && link.startsWith('#') && headingAnchors.has(link.slice(1))) {
        runs.push(new D.InternalHyperlink({anchor:link.slice(1),children:await inline(node.childNodes,{...style,style:'Hyperlink'},review)}));
      } else if (link && /^(https?:\/\/|mailto:)/i.test(link)) {
        runs.push(new D.ExternalHyperlink({link,children:await inline(node.childNodes,{...style,style:node.dataset.wordButton==='link'?'PMLinkButton':'Hyperlink'},review)}));
      } else {
        runs.push(...await inline(node.childNodes,style,revisionInfo(node) || review));
      }
    }
    return runs;
  }

  function withComments(runs, notes) {
    for (const note of notes) anchored.add(note.id);
    return [...notes.map(n => new D.CommentRangeStart(n.id)), ...runs,
      ...notes.slice().reverse().flatMap(n => [new D.CommentRangeEnd(n.id), new D.TextRun({children:[new D.CommentReference(n.id)]})])];
  }
  function paragraph(runs, opts, notes) { return new D.Paragraph({...opts,children:withComments(runs,notes)}); }

  function paragraphFormat(node, inherited) {
    const opts = {...inherited};
    const boundary=node.querySelector(':scope > [data-word-break=paragraph]');
    const change=boundary && revisionInfo(boundary);
    if(change)opts.run={...opts.run,[change.kind==='del'?'deletion':'insertion']:revisionAttributes(change)};
    if (node.tagName === 'BLOCKQUOTE') opts.style = 'Quote';
    if (node.tagName === 'PRE') opts.style = 'CodeBlock';
    const indent = /^(\d+(?:\.\d+)?)(pt|px)$/.exec(node.style.marginLeft);
    if (indent) opts.indent = {left:Math.round(Number(indent[1]) * (indent[2] === 'pt' ? 20 : 15))};
    const shading = wordColor(node.style.backgroundColor);
    if (shading) opts.shading = {type:'clear', fill:shading, color:'auto'};
    const align = node.style.textAlign;
    if (['left','right','center','justify'].includes(align)) opts.alignment = align === 'justify' ? D.AlignmentType.JUSTIFIED : align;
    return opts;
  }

  async function blocks(nodes, notes = [], inherited = {}, textStyle = {}) {
    const result = [];
    let batch = [];
    async function flush() {
      if (batch.length) {
        result.push(paragraph(await inline(batch,textStyle),inherited,notes.filter(n => !anchored.has(n.id))));
        batch = [];
      }
    }
    for (const node of nodes) {
      if (!blockTags.has(node.nodeName)) {
        if (node.nodeType === 1 || (node.nodeType === 3 && (batch.length || node.data.trim()))) batch.push(node);
        continue;
      }
      await flush();
      const opts = paragraphFormat(node,inherited);
      const run = runFormat(node,textStyle);
      const attached = [...notes.filter(n => !anchored.has(n.id)), ...annotations.filter(n => n.blockId && n.blockId === node.dataset.blockId && !anchored.has(n.id))];
      if(node.matches('div[data-word-sync-reference]')){
        const {wordSyncReference:key,wordSyncProject:projectID,wordSyncDocument:documentID,wordSyncOrigin:origin}=node.dataset;
        const source=JSON.stringify({key,projectID,documentID,origin});
        const {syncClipboardLink}=await import('./document-word-sync.js?v=3');
        const url=syncClipboardLink(node.outerHTML);
        const link=url?new D.ExternalHyperlink({link:url,children:[new D.TextRun({text:'查看源同步块',style:'Hyperlink'})]}):new D.TextRun('同步块（在线查看）');
        result.push(paragraph([link,new D.TextRun({style:'PMSyncReference',vanish:true,text:source})],opts,attached));
      } else if(node.matches('div[data-word-sync],div[data-word-poll]')){
        const poll=node.hasAttribute('data-word-poll');
        const children=await blocks(node.childNodes,attached,opts,run);
        children.push(new D.Paragraph({children:[new D.TextRun({style:poll?'PMPoll':'PMSyncSource',vanish:true,text:poll?node.dataset.wordPoll:node.dataset.wordSync})]}));
        const none={style:D.BorderStyle.NONE,size:0,color:'auto'};
        const borders={top:none,right:none,bottom:none,insideHorizontal:none,insideVertical:none,left:{style:D.BorderStyle.SINGLE,size:8,color:poll?'DEE0E3':'7A6AFF'}};
        result.push(new D.Table({rows:[new D.TableRow({children:[new D.TableCell({children})]})],borders,width:{size:100,type:D.WidthType.PERCENTAGE}}));
      } else if (node.matches('div[data-word-callout]')) {
        const icon=node.querySelector(':scope > [data-word-callout-icon]')?.textContent || '💡';
        const data=JSON.stringify([node.dataset.wordCallout,icon,opts.shading?.fill]);
        const hidden=new D.TextRun({style:'PMCalloutSource',vanish:true,text:data});
        const iconCell=new D.TableCell({width:{size:600,type:D.WidthType.DXA},shading:opts.shading,
          children:[new D.Paragraph({children:[new D.TextRun(icon),hidden]})]});
        const body=node.querySelector(':scope > [data-word-callout-body]');
        const children=await blocks(body?.childNodes || [],attached,{},run);
        if(!children.length || children.at(-1) instanceof D.Table)children.push(new D.Paragraph(''));
        const bodyCell=new D.TableCell({shading:opts.shading,children});
        const none={style:D.BorderStyle.NONE,size:0,color:'auto'};
        result.push(new D.Table({rows:[new D.TableRow({children:[iconCell,bodyCell]})],
          width:{size:100,type:D.WidthType.PERCENTAGE},borders:{top:none,right:none,bottom:none,left:none,insideHorizontal:none,insideVertical:none}}));
      } else if (node.tagName === 'TABLE') {
        const rows = [];
        const bookmark=node.dataset.wordSheet ? 'PMEmbeddedSheet'+sheetBlocks.push(node.dataset.wordSheet) : '';
        for (const tr of node.rows) {
          const cells = [];
          for (const td of tr.cells) {
            const cellOptions=paragraphFormat(td,opts),cellStyle=runFormat(td,run);
            const children=bookmark && !rows.length && !cells.length
              ? [paragraph([new D.Bookmark({id:bookmark,children:await inline(td.childNodes,cellStyle)})],cellOptions,attached)]
              : await blocks(td.childNodes,attached,cellOptions,cellStyle);
            if (!children.length || children.at(-1) instanceof D.Table) children.push(new D.Paragraph(''));
            const availableRows=tr.parentElement.rows.length-tr.sectionRowIndex;
            cells.push(new D.TableCell({children,columnSpan:td.colSpan,rowSpan:Math.min(td.rowSpan || availableRows,availableRows)}));
          }
          rows.push(new D.TableRow({children:cells,...(tr.parentElement.localName==='thead' ? {tableHeader:true} : {})}));
        }
        if (rows.some(row=>row.cells.length)) result.push(new D.Table({rows,width:{size:100,type:D.WidthType.PERCENTAGE}}));
      } else if (node.matches('ol, ul')) {
        result.push(...await list(node,0,attached,opts,run));
      } else if (['DIV','BLOCKQUOTE'].includes(node.tagName) && [...node.children].some(child => blockTags.has(child.tagName))) {
        result.push(...await blocks(node.childNodes,attached,opts,run));
      } else {
        if (/^H[1-6]$/.test(node.tagName)) opts.heading = D.HeadingLevel['HEADING_' + node.tagName[1]];
        if (node.tagName === 'HR') opts.border = {bottom:{style:D.BorderStyle.SINGLE,size:4,color:'BBBBBB'}};
        const children=await inline(node.childNodes,run),bookmark=headingBookmarks.get(node);
        result.push(paragraph(bookmark?[new D.Bookmark({id:bookmark,children})]:children,opts,attached));
      }
    }
    await flush();
    return result;
  }
  async function list(node,depth,notes,options,textStyle) {
    const result = [];
    const reference = 'list-' + numbering.length;
    const ordered = node.tagName === 'OL';
    numbering.push({reference,levels:[{level:0,start:ordered ? Number(node.getAttribute('start')) || 1 : 1,
      format:ordered ? D.LevelFormat.DECIMAL : D.LevelFormat.BULLET,text:ordered ? '%1.' : '•',
      alignment:D.AlignmentType.LEFT,style:{paragraph:{indent:{left:360*(depth+1),hanging:240}}}}]});
    for (const li of node.children) {
      if (li.tagName !== 'LI') continue;
      const children = [...li.childNodes];
      const nested = children.filter(n=>n.nodeName==='UL' || n.nodeName==='OL');
      const opts = paragraphFormat(li,options), run = runFormat(li,textStyle);
      result.push(paragraph(await inline(children.filter(n=>!nested.includes(n)),run),{...opts,numbering:{reference,level:0}},notes.filter(n=>!anchored.has(n.id))));
      for (const sub of nested) result.push(...await list(sub,depth+1,[],paragraphFormat(sub,opts),runFormat(sub,run)));
    }
    return result;
  }
  const children = await blocks(template.content.childNodes);
  if(content?.title)children.unshift(new D.Paragraph({text:content.title,heading:D.HeadingLevel.TITLE}));
  if(content?.icon) children.unshift(new D.Paragraph(String(content.icon)));
  if(content?.cover){
    const cover=document.createElement('img');cover.src=content.cover;cover.alt='文档封面';
    children.unshift(new D.Paragraph({children:[await imageRun(D,cover)]}));
  }
  const unanchored = annotations.filter(n => !anchored.has(n.id));
  if (!children.length || unanchored.length) children.push(paragraph([],{},unanchored));
  const doc = new D.Document({sections:[{children}], numbering:{config:numbering}, comments:{children:annotations},
    customProperties:revisionGroups.length?[{name:'PMRevisionGroups',value:JSON.stringify(revisionGroups)}]:[],
    styles:{
      paragraphStyles:[
        {id:'Quote',name:'Quote',basedOn:'Normal',paragraph:{indent:{left:360}}},
        {id:'CodeBlock',name:'Code Block',basedOn:'Normal',run:{font:'Consolas'}}
      ], characterStyles:[
        {id:'Code',name:'Code',run:{font:'Consolas'}},
        {id:'PMDateLabel',name:'PMDateLabel',run:{color:'245BDB'}},
        {id:'PMTimeline',name:'PMTimeline',run:{vanish:true}},
        {id:'PMTextDrawing',name:'PMTextDrawing',run:{vanish:true}},
        {id:'PMDateReminder',name:'PMDateReminder',run:{vanish:true}},
        {id:'PMFormulaSource',name:'PMFormulaSource',run:{vanish:true}},
        {id:'PMCalloutSource',name:'PMCalloutSource',run:{vanish:true}},
        {id:'PMSyncSource',name:'PMSyncSource',run:{vanish:true}},
        {id:'PMPoll',name:'PMPoll',run:{vanish:true}},
        ...['PMFollowButton','PMCopyButton','PMLinkButton'].map(id=>({id,name:id,run:{color:'3370FF'}})),
        {id:'PMSyncReference',name:'PMSyncReference',run:{vanish:true}},
      ]
    }});
  const blob=await writeCommentThreads(await D.Packer.toBlob(doc),content?.comments);
  if(!sheetBlocks.length)return blob;
  const {attachSheetPackages}=await import('./document-word-sheet-package.js?v=2');
  return attachSheetPackages(blob,sheetBlocks);
}
