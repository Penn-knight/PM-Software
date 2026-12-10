const exportStyle='box-sizing:border-box;width:794px;padding:40px 48px;margin:0;background:white;color:#1f2329;font:16px/1.65 "Microsoft YaHei",Arial,sans-serif;overflow-wrap:anywhere;';
const blockRules='img,svg{max-width:100%;height:auto}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d0d3d6;padding:4px 8px}pre{white-space:pre-wrap}blockquote{margin-inline:0;padding-inline-start:14px;border-left:3px solid #bbb}';
const encode=new TextEncoder();
function canvasBlob(canvas,type,quality) {
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('此文档超过浏览器的图片导出尺寸')),type,quality));
}

// Render a page at a time rather than allocating a document-height canvas.
async function renderPage(encodedMarkup,width,height,offset,signal){
  signal.throwIfAborted();
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><foreignObject x="0" y="-'+offset+'" width="'+width+'" height="'+(offset+height)+'">';
  const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)+encodedMarkup+'%3C%2FforeignObject%3E%3C%2Fsvg%3E';await img.decode();
  signal.throwIfAborted();
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d');context.fillStyle='#ffffff';context.fillRect(0,0,width,height);context.drawImage(img,0,0);
  return canvas;
}
function textLayout(page) {
  const origin=page.getBoundingClientRect(),walker=document.createTreeWalker(page,NodeFilter.SHOW_TEXT);
  const runs=[],range=document.createRange(),scale=595.28/origin.width;
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    if(!node.data.trim() || node.parentElement.closest('style,script,[hidden]'))continue;
    const size=parseFloat(getComputedStyle(node.parentElement).fontSize);
    let start=0;
    while(start<node.length){
      range.setStart(node,start);range.setEnd(node,node.length);
      let end=node.length;
      if(range.getClientRects().length>1){
        let low=start+1,high=end;
        while(low<high){
          const mid=Math.ceil((low+high)/2);range.setEnd(node,mid);
          if(range.getClientRects().length<=1)low=mid;else high=mid-1;
        }
        end=low;
      }
      range.setEnd(node,end);const rect=range.getBoundingClientRect(),text=node.data.slice(start,end);
      if(rect.width>0 && text.trim()){
        const hex=Array.from({length:text.length},(_,i)=>text.charCodeAt(i).toString(16).padStart(4,'0')).join('');
        runs.push({top:rect.top-origin.top,baseline:rect.bottom-origin.top-size*.13,
          x:(rect.left-origin.left)*scale,font:size*scale,stretch:100*rect.width/(size*text.length),hex});
      }
      start=end;
    }
  }
  return runs;
}
async function imagePDF(markup,width,breaks,runs,signal) {
  const parts=[],offsets=[0];let length=0;
  const encodedMarkup=encodeURIComponent(markup);
  function write(input){const bytes=typeof input==='string'?encode.encode(input):input;parts.push(bytes);length+=bytes.length;}
  function object(id,body){offsets[id]=length;write(id+' 0 obj\n');write(body);write('\nendobj\n');}
  const count=breaks.length-1;
  const fontID=3+count*3,cidID=fontID+1,cmapID=fontID+2;
  write('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+count+' /Kids ['+Array.from({length:count},(_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>');
  for(let index=0;index<count;index++){
    const id=3+index*3,h=breaks[index+1]-breaks[index];
    const canvas=await renderPage(encodedMarkup,width,h,breaks[index],signal);
    const image=new Uint8Array(await (await canvasBlob(canvas,'image/jpeg',.96)).arrayBuffer());
    const pageHeight=841.89,drawHeight=595.28*h/width;
    const topMargin=index===0?0:30;
    const text=runs.filter(r=>r.top>=breaks[index] && r.top<breaks[index+1]).map(r=>{
      const y=pageHeight-topMargin-(r.baseline-breaks[index])*595.28/width;
      return 'BT /F1 '+r.font.toFixed(2)+' Tf 3 Tr '+r.stretch.toFixed(2)+' Tz 1 0 0 1 '+r.x.toFixed(2)+' '+y.toFixed(2)+' Tm <'+r.hex+'> Tj ET';
    });
    const commands=['q 595.28 0 0 '+drawHeight.toFixed(3)+' 0 '+(pageHeight-drawHeight-topMargin).toFixed(3)+' cm /Im0 Do Q',...text].join('\n');
    object(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 '+(id+1)+' 0 R >> /Font << /F1 '+fontID+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');
    offsets[id+1]=length;
    write((id+1)+' 0 obj\n<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+h+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+image.length+' >>\nstream\n');
    write(image);write('\nendstream\nendobj\n');
    object(id+2,'<< /Length '+commands.length+' >>\nstream\n'+commands+'\nendstream');
  }
  // Glyphs are painted in the page image. The invisible Unicode text supplies selection and search.
  object(fontID,'<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /Identity-H /DescendantFonts ['+cidID+' 0 R] /ToUnicode '+cmapID+' 0 R >>');
  object(cidID,'<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor '+(fontID+3)+' 0 R /DW 1000 >>');
  const cmap='/CIDInit /ProcSet findresource begin\n12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /WordUnicode def /CMapType 2 def\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n1 beginbfrange <0000> <FFFF> <0000> endbfrange\nendcmap CMapName currentdict /CMap defineresource pop end end';
  object(cmapID,'<< /Length '+cmap.length+' >>\nstream\n'+cmap+'\nendstream');
  object(fontID+3,'<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>');
  const start=length;
  write('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  offsets.slice(1).forEach(offset=>write(String(offset).padStart(10,'0')+' 00000 n \n'));
  write('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
  return new Blob(parts,{type:'application/pdf'});
}
function markdownDocument(page) {
  function escape(text){return text.replace(/([\\`*_\[\]<>])/g,'\\$1');}
  function convert(node,depth=0){
    if(node.nodeType===Node.TEXT_NODE)return escape(node.data);
    if(node.nodeType!==Node.ELEMENT_NODE)return '';
    const tag=node.localName;
    const inner=()=>[...node.childNodes].map(child=>convert(child,depth)).join('');
    if(/^h[1-6]$/.test(tag))return '#'.repeat(Number(tag.slice(1)))+' '+inner().trim()+'\n\n';
    if(tag==='strong'||tag==='b')return '**'+inner()+'**';
    if(tag==='em'||tag==='i')return '*'+inner()+'*';
    if(['s','strike','del'].includes(tag))return '~~'+inner()+'~~';
    if(tag==='br')return '  \n';
    if(tag==='hr')return '\n---\n\n';
    if(tag==='blockquote')return inner().trim().split('\n').map(line=>'> '+line).join('\n')+'\n\n';
    if(tag==='pre'||tag==='code'){
      const raw=node.textContent,longest=Math.max(0,...(raw.match(/`+/g)||[]).map(s=>s.length));
      const fence='`'.repeat(Math.max(tag==='pre'?3:1,longest+1));
      return tag==='pre'?fence+'\n'+raw+'\n'+fence+'\n\n':fence+' '+raw+' '+fence;
    }
    if(tag==='a')return '['+inner()+'](<'+node.href.replace(/>/g,'%3E')+'>)';
    if(tag==='img')return '!['+escape(node.alt)+'](<'+node.src.replace(/>/g,'%3E')+'>)';
    if(tag==='input' && node.type==='checkbox')return node.checked?'[x] ':'[ ] ';
    if(tag==='ul'||tag==='ol'){
      return [...node.children].map((li,i)=>{
        const marker=tag==='ol'?(Number(node.getAttribute('start')||1)+i)+'. ':'- ';
        const inline=[...li.childNodes].filter(n=>!['ol','ul'].includes(n.localName)).map(n=>convert(n,depth)).join('').trim();
        const nested=[...li.children].filter(n=>['ol','ul'].includes(n.localName)).map(n=>convert(n,depth+1)).join('');
        return '    '.repeat(depth)+marker+inline+'\n'+nested;
      }).join('')+(depth?'':'\n');
    }
    if(tag==='table'){
      const rows=[...node.rows].map(row=>[...row.cells].map(cell=>convert(cell).trim().replace(/\|/g,'\\|').replace(/\n+/g,'<br>')));
      if(!rows.length)return '';
      const count=Math.max(...rows.map(row=>row.length));rows.splice(1,0,Array(count).fill('---'));
      return rows.map(row=>'| '+Array.from({length:count},(_,i)=>row[i]||'').join(' | ')+' |').join('\n')+'\n\n';
    }
    return inner()+(tag==='p'||tag==='div'?'\n\n':'');
  }
  return new Blob([[...page.childNodes].map(n=>convert(n)).join('').trimEnd()+'\n'],{type:'text/markdown;charset=utf-8'});
}
export async function renderWordDownload(host,page,type,signal){
  if(type==='md')return markdownDocument(page);
  const measurement=document.createElement('div');measurement.className='word-download-measure';measurement.setAttribute('aria-hidden','true');measurement.inert=true;
  const style=document.createElement('style');style.textContent=blockRules.replace(/(^|})([^{}]+){/g,(_,start,selectors)=>start+selectors.split(',').map(s=>'.word-download-page '+s).join(',')+'{');
  page.className='word-download-page';page.style.cssText=exportStyle;page.prepend(style);
  measurement.append(page);host.append(measurement);
  try {
    await Promise.allSettled([...page.querySelectorAll('img[src]')].map(img=>img.decode()));
    signal.throwIfAborted();
    const width=page.offsetWidth,height=Math.ceil(page.getBoundingClientRect().height);
    const top=page.getBoundingClientRect().top, range=document.createRange();
    range.selectNodeContents(page);
    const lineStarts=[...new Set([...range.getClientRects()].map(rect=>Math.floor(rect.top-top)))].sort((a,b)=>a-b);
    const breaks=[0];let line=0;
    while(breaks.at(-1)<height){
      const start=breaks.at(-1),limit=start+(start?1043:1083);
      if(limit>=height){breaks.push(height);break;}
      while(line<lineStarts.length && lineStarts[line]<=limit)line++;
      const candidate=lineStarts[line-1];
      breaks.push(candidate>start+800?candidate:limit);
    }
    const markup=new XMLSerializer().serializeToString(page);
    return await imagePDF(markup,width,breaks,textLayout(page),signal);
  }finally{measurement.remove();}
}
