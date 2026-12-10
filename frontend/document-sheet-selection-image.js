import {address} from './document-sheet-address.js?v=1';
import {conditionalStyle} from './document-sheet-conditions.js?v=3';
import {downloadSheetFile} from './document-sheet-file.js?v=4';

const maxSide=16384,maxPixels=16777216,maxCells=100000;
const tooLarge='选区过大，请缩小范围后再复制为图片。';
function axis(first,last,size,filtered){
  const list=[];let length=0;
  const add=(index,visual)=>{
    const span=Math.round(size(visual));
    if(span<=0)return;
    list.push({index,offset:length,span});length+=span;
    if(length>maxSide)throw Error(tooLarge);
  };
  if(filtered)filtered.forEach((r,i)=>{if(r>=first&&r<=last)add(r,i);});
  else for(let i=first;i<=last;i++)add(i,i);
  function bound(n){
    let low=0,high=list.length;
    while(low<high){const mid=(low+high)>>>1;if(list[mid].index<n)low=mid+1;else high=mid;}
    return low;
  }
  function offset(i){return list[bound(i)]?.offset??length;}
  return {list,length,offset,bound};
}
function linesFor(ctx,text,width,wrap,limit){
  if(!wrap){
    return text.split(/\r\n|[\r\n]/).slice(0,limit).map(line=>{
      if(ctx.measureText(line).width<=width)return line;
      const chars=Array.from(line);let lo=0,hi=chars.length;
      while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(ctx.measureText(chars.slice(0,mid).join('')+'…').width<=width)lo=mid;else hi=mid-1;}
      return chars.slice(0,lo).join('')+'…';
    });
  }
  const lines=[];
  for(const line of text.split(/\r?\n/)){
    let current='',used=0;
    for(const word of line.match(/\S+\s*|\s+/gu)||[]){
      const size=ctx.measureText(word).width;
      if(current && used+size>width){lines.push(current);current='';used=0;}
      if(lines.length>=limit)return lines;
      if(size<=width){current+=word;used+=size;continue;}
      for(const char of word){
        const step=ctx.measureText(char).width;
        if(current && used+step>width){lines.push(current);current='';used=0;}
        if(lines.length>=limit)return lines;
        current+=char;used+=step;
      }
    }
    lines.push(current);if(lines.length>=limit)return lines;
  }
  return lines;
}
function drawText(ctx,text,style,numeric,x,y,w,h){
  const padding=w<32?1:7,available=Math.max(0,w-padding*2);
  if(!text || !available)return;
  const size=style.fontSize?style.fontSize*4/3:13,lineHeight=Math.ceil(size*1.38);
  ctx.font=(style.italic?'italic ':'')+(style.bold?'bold ':'')+size+'px '+(style.fontName||'"Segoe UI", "Microsoft YaHei", sans-serif');
  const lines=linesFor(ctx,text,available,style.wrap,Math.max(1,Math.ceil(h/lineHeight)));
  const align=style.align || (numeric?'right':'left'),origin=align==='center'?x+w/2:align==='right'?x+w-padding:x+padding;
  ctx.textAlign=align==='center'||align==='right'?align:'left';ctx.textBaseline='middle';
  const block=lines.length*lineHeight;
  let top=style.vertical==='center'?y+(h-block)/2:style.vertical==='bottom'?y+h-block-2:
    y+(style.wrap?3:Math.max(0,(Math.min(h,28)-lineHeight)/2));
  ctx.fillStyle=style.color||'#25282c';
  for(const line of lines){
    const baseline=top+lineHeight/2;ctx.fillText(line,origin,baseline);
    if(style.underline || style.strike){
      const width=ctx.measureText(line).width, start=align==='center'?origin-width/2:align==='right'?origin-width:origin;
      if(style.underline)ctx.fillRect(start,baseline+size*.42,width,1);
      if(style.strike)ctx.fillRect(start,baseline,width,1);
    }
    top+=lineHeight;
  }
}
function edge(ctx,side,stroke,x,y,w,h){
  if(!stroke)return;
  const s=stroke.style,width=s==='double'||s==='thick'?3:s?.startsWith('medium')?2:1;
  const horizontal=side==='top'||side==='bottom',length=horizontal?w:h;
  ctx.strokeStyle=stroke.color||'#30343b';
  const dashed=/dash/i.test(s),dotted=/dot/i.test(s);
  ctx.setLineDash(dashed?[4,2]:dotted?[1,2]:[]);
  function line(offset,thickness){
    const axis=side==='top'?y+offset:side==='bottom'?y+h-offset:side==='left'?x+offset:x+w-offset;
    ctx.lineWidth=thickness;ctx.beginPath();
    if(horizontal){ctx.moveTo(x,axis);ctx.lineTo(x+length,axis);}
    else{ctx.moveTo(axis,y);ctx.lineTo(axis,y+length);}
    ctx.stroke();
  }
  if(s==='double'){line(.5,1);line(2.5,1);}else line(width/2,width);
  ctx.setLineDash([]);
}

async function render({sheet,computed,styleAt,textAt,area,visible,dimensions,gridlines,charts=[]}){
  const clipped={...area},merges=visible?[]:sheet.merges||[];
  let expanded;
  do{
    expanded=false;
    for(const {s,e} of merges){
      if(s.r>clipped.bottom||e.r<clipped.top||s.c>clipped.right||e.c<clipped.left)continue;
      if(s.r>=clipped.top&&e.r<=clipped.bottom&&s.c>=clipped.left&&e.c<=clipped.right)continue;
      clipped.top=Math.min(s.r,clipped.top);clipped.bottom=Math.max(e.r,clipped.bottom);
      clipped.left=Math.min(s.c,clipped.left);clipped.right=Math.max(e.c,clipped.right);expanded=true;
    }
  }while(expanded);
  const rows=axis(clipped.top,clipped.bottom,dimensions.rows.size,visible);
  const cols=axis(clipped.left,clipped.right,dimensions.cols.size,null);
  if(!cols.length || !rows.length)throw Error('选区没有可见的单元格。');
  let width=cols.length,height=rows.length;
  for(const chart of charts){
    width=Math.max(width,Math.ceil(chart.x+chart.width));
    height=Math.max(height,Math.ceil(chart.y+chart.height));
  }
  if(width>maxSide || height>maxSide || height*width>maxPixels || rows.list.length*cols.list.length>maxCells)throw Error(tooLarge);
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('当前浏览器无法生成图片。');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
  const byRow=new Map();
  for(const m of merges){
    if(m.s.r>clipped.bottom || m.e.r<clipped.top || m.s.c>clipped.right || m.e.c<clipped.left)continue;
    for(let i=rows.bound(m.s.r),end=rows.bound(m.e.r+1);i<end;i++){
      const r=rows.list[i].index;
      if(!byRow.has(r))byRow.set(r,[]);byRow.get(r).push(m);
    }
  }
  const painted=new Set(),pictures=[],borders=[];
  for(const row of rows.list){
    const rowMerges=byRow.get(row.index)?.sort((a,b)=>a.s.c-b.s.c)||[];let j=0;
    for(const col of cols.list){
      while(rowMerges[j] && rowMerges[j].e.c<col.index)j++;
      const m=rowMerges[j]?.s.c<=col.index?rowMerges[j]:null;
      if(m&&painted.has(m))continue;
      if(m)painted.add(m);
      const r=m?.s.r??row.index,c=m?.s.c??col.index,key=address(r,c);
      const x=col.offset,y=row.offset,w=m?cols.offset(m.e.c+1)-x:col.span,h=m?rows.offset(m.e.r+1)-y:row.span;
      const style=styleAt(key),source=sheet.cells[key],cell=computed[key],rule=conditionalStyle(sheet,{row:r,column:c},cell,computed);
      ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
      if(rule?.fill||style.fill){ctx.fillStyle=rule?.fill||style.fill;ctx.fillRect(x,y,w,h);}
      if(rule?.bar){
        const bar=rule.bar,l=x+bar.left*w/100,end=x+bar.right*w/100;
        if(end>l){const g=ctx.createLinearGradient(l,y,end,y);g.addColorStop(0,bar.color+'50');g.addColorStop(1,bar.color+'28');ctx.fillStyle=g;ctx.fillRect(l,y,end-l,h);}
      }
      if(source?.checkbox&&source.t==='b'){
        const size=Math.min(14,w-2,h-2);
        if(size>0){
          const bx=x+(w-size)/2,by=y+(h-size)/2;
          ctx.fillStyle=source.v?'#3878c9':'#fff';ctx.fillRect(bx,by,size,size);
          ctx.strokeStyle='#84919d';ctx.lineWidth=1;ctx.strokeRect(bx+.5,by+.5,size-1,size-1);
          if(source.v){ctx.strokeStyle='#fff';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(bx+size*.2,by+size*.5);ctx.lineTo(bx+size*.43,by+size*.72);ctx.lineTo(bx+size*.82,by+size*.26);ctx.stroke();}
        }
      }else drawText(ctx,textAt(key),{...style,color:rule?.ink || style.color || (source?.l?'#245a98':''),underline:style.underline || !!source?.l},cell?.t==='n',x,y,w,h);
      if(source?.picture)pictures.push({picture:source.picture,x,y,w,h});
      if(gridlines){
        ctx.fillStyle='#d8dde3';ctx.fillRect(x+w-1,y,1,h);ctx.fillRect(x,y+h-1,w,1);
      }
      if(style.border || m){
        const border={...style.border};
        if(m){const corner=styleAt(address(m.e.r,m.e.c)).border;
          border.bottom ||=styleAt(address(m.e.r,c)).border?.bottom||corner?.bottom;
          border.right ||=styleAt(address(r,m.e.c)).border?.right||corner?.right;}
        borders.push({border,x,y,w,h});
      }
      ctx.restore();
    }
  }
  const loaded=new Map();
  for(const {picture,x,y,w,h} of pictures){
    if(!/^data:image\/(?:png|jpeg);base64,/.test(picture.data))throw Error('选区内的图片无法读取，请先更换图片。');
    if(!loaded.has(picture.data)){
      const image=new Image();image.src=picture.data;
      try{await image.decode();}catch{throw Error('选区内的图片无法读取，请先更换图片。');}
      loaded.set(picture.data,image);
    }
    const image=loaded.get(picture.data),pad=w<32?0:7,ratio=Math.min((w-2*pad-1)/image.naturalWidth,(h-2)/image.naturalHeight,1);
    if(ratio>0)ctx.drawImage(image,x+pad,y+(h-image.naturalHeight*ratio)/2,image.naturalWidth*ratio,image.naturalHeight*ratio);
  }
  for(const {border,x,y,w,h} of borders)for(const [side,stroke] of Object.entries(border))edge(ctx,side,stroke,x,y,w,h);
  for(const chart of charts)await paintChart(ctx,chart);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('图片生成失败，请缩小选区后重试。')),'image/png'));
}

// The plot uses the same SVG and legend that are displayed on this worksheet.
async function paintChart(ctx,{node,x,y,width,height}){
  ctx.save();
  try{
    ctx.beginPath();ctx.rect(x,y,width,height);ctx.clip();
    ctx.fillStyle='#fff';ctx.fillRect(x,y,width,height);
    ctx.strokeStyle='#d8dde3';ctx.lineWidth=1;ctx.strokeRect(x+.5,y+.5,width-1,height-1);
    ctx.fillStyle='#25282c';ctx.textAlign='left';ctx.textBaseline='middle';ctx.font='bold 14px sans-serif';
    ctx.fillText(node.getAttribute('aria-label')||'',x+10,y+15);
    const svg=node.querySelector('svg')?.cloneNode(true);
    if(!svg)return;
    for(const line of svg.querySelectorAll('.sheet-chart-gridline'))line.setAttribute('stroke','#e1e3e7');
    for(const label of svg.querySelectorAll('text')){label.setAttribute('font-size','11');label.setAttribute('fill','#454951');}
    const image=new Image(),url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
    try{
      image.src=url;await image.decode();
      ctx.drawImage(image,x+8,y+28,Math.max(1,width-16),Math.max(1,height-56));
    }finally{URL.revokeObjectURL(url);}
    let left=x+12;
    ctx.font='12px sans-serif';
    for(const label of node.querySelectorAll('figcaption span')){
      ctx.fillStyle=label.querySelector('i')?.style.background||'#3977d1';ctx.fillRect(left,y+height-18,8,8);
      ctx.fillStyle='#454951';ctx.fillText(label.textContent,left+12,y+height-14);
      left+=ctx.measureText(label.textContent).width+26;
    }
  }finally{ctx.restore();}
}

export async function downloadWorksheetImage(options){
  try{
    const blob=await render(options);
    downloadSheetFile(blob,options.sheet.name+'.png');
  }catch(error){
    options.notify(error.message===tooLarge?'工作表超出 PNG 尺寸限制，可选择较小区域并使用「复制为图片」。':error.message||'工作表图片导出失败');
  }
}

export async function copySelectionImage({editor,notify,stillCurrent,...options}){
  let image;
  try{
    image=render(options);
    const supported=globalThis.isSecureContext && navigator.clipboard?.write && typeof ClipboardItem==='function';
    if(supported){
      // Pass the pending PNG directly so the write retains the initiating user gesture.
      try{await navigator.clipboard.write([new ClipboardItem({'image/png':image})]);if(stillCurrent())notify('已复制选区图片');return;}
      catch{ /* A blocked clipboard can still use the local preview. */ }
    }
    const blob=await image;if(!stillCurrent())return;
    const url=URL.createObjectURL(blob),dialog=document.createElement('dialog');
    dialog.className='mac-sheet-dialog sheet-image-preview';dialog.setAttribute('aria-label','选区图片');
    dialog.innerHTML='<form method="dialog" class="mac-sheet-form"><header class="mac-sheet-header"><h2>选区图片</h2><button type="submit" class="mac-sheet-close" aria-label="关闭">×</button></header><div class="sheet-image-body"><img alt="所选单元格的 PNG 预览"><p>当前浏览器无法直接复制图片，可下载 PNG。</p></div><footer class="mac-sheet-footer"><button type="button" class="primary-button">下载 PNG</button></footer></form>';
    dialog.querySelector('img').src=url;
    const {top,left,bottom,right}=options.area;
    dialog.querySelector('[type=button]').onclick=()=>downloadSheetFile(blob,options.sheet.name+'-'+address(top,left)+'-'+address(bottom,right)+'.png');
    dialog.addEventListener('keydown',e=>e.stopPropagation());
    const cleanup=()=>{observer.disconnect();URL.revokeObjectURL(url);dialog.remove();};
    const observer=new MutationObserver(()=>{if(!dialog.isConnected)cleanup();});
    dialog.addEventListener('close',cleanup,{once:true});
    editor.append(dialog);observer.observe(editor.getRootNode(),{childList:true,subtree:true});dialog.showModal();
  }catch(error){if(stillCurrent())notify(error.message||'图片生成失败，请重试。');}
}
