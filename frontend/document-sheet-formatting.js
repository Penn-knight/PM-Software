import {address, columnLimit, rowLimit} from './document-sheet-address.js?v=1';
import {sheetPalette} from './document-sheet-palette.js?v=1';

export const borderSides=['left','right','top','bottom'];
const strokes={
  hair:'1px dotted',thin:'1px solid',medium:'2px solid',thick:'3px solid',double:'3px double',
  dotted:'1px dotted',dashed:'1px dashed',mediumDashed:'2px dashed',dashDot:'1px dashed',
  mediumDashDot:'2px dashed',dashDotDot:'1px dotted',mediumDashDotDot:'2px dotted',slantDashDot:'2px dashed'
};

export function drawBorders(node, border, merge, getBorder, previousRow, firstRow, firstCol) {
  if (!border && !merge) return;
  let edges=border || {};
  if (merge) {
    const corner=getBorder(merge.e.r,merge.e.c);
    edges={...edges,
      bottom:edges.bottom || getBorder(merge.e.r,merge.s.c)?.bottom || corner?.bottom,
      right:edges.right || getBorder(merge.s.r,merge.e.c)?.right || corner?.right};
  }
  for (const side of borderSides) {
    const edge=edges[side];
    if (!edge || !Object.hasOwn(strokes,edge.style)) continue;
    // Two adjacent Excel cells can both own the same line. Paint it once.
    if (side==='top' && previousRow>=0 && getBorder(previousRow,firstCol)?.bottom) continue;
    if (side==='left' && firstCol>0 && getBorder(firstRow,firstCol-1)?.right) continue;
    node.style.setProperty('border-'+side,strokes[edge.style]+' '+(edge.color || 'var(--sheet-ink,CanvasText)'));
  }
}

export const borderModes=[
  ['all','所有边框','M3 3h14v14H3zM10 3v14M3 10h14'],
  ['outside','外侧边框','M3 3h14v14H3z'],
  ['inside','内部边框','M10 3v14M3 10h14'],
  ['top','上边框','M3 3h14'],
  ['clear','清除边框','m4 16 12-12'],
  ['inner-h','内横框线','M3 10h14'],
  ['inner-v','内竖框线','M10 3v14'],
  ['left','左边框','M3 3v14'],
  ['right','右边框','M17 3v14'],
  ['bottom','下边框','M3 17h14']
];

export function mountBorderPicker({group,editor,apply,focusGrid}) {
  const trigger=document.createElement('button');
  const icon=path=>'<svg viewBox="0 0 20 20" aria-hidden="true"><path d="'+path+'"/></svg>';
  trigger.type='button';trigger.className='sheet-border-trigger';
  trigger.title='单元格边框';trigger.setAttribute('aria-label',trigger.title);
  trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-expanded','false');
  trigger.innerHTML=icon(borderModes[0][2]);
  const panel=document.createElement('div');
  panel.className='sheet-border-picker';panel.popover='auto';
  panel.setAttribute('role','dialog');panel.setAttribute('aria-label','单元格边框');
  panel.innerHTML='<div class="sheet-border-modes"></div><div class="sheet-border-settings"><label>线型<select aria-label="边框线型"><option value="thin">细实线</option><option value="hair">极细点线</option><option value="dotted">点线</option><option value="dashed">细虚线</option><option value="mediumDashed">中虚线</option><option value="dashDot">点划线</option><option value="dashDotDot">双点划线</option><option value="medium">中实线</option><option value="thick">粗实线</option><option value="double">双实线</option></select></label><label>颜色<input type="color" aria-label="边框颜色" value="#343a41"></label></div><div class="sheet-border-palette" role="group" aria-label="边框快捷色板"></div>';
  const colorInput=panel.querySelector('input[type="color"]');
  const swatches=panel.querySelector('.sheet-border-palette');
  for(const hex of sheetPalette){
    const sw=document.createElement('button');
    sw.type='button';sw.className='sheet-border-swatch';sw.style.setProperty('--swatch',hex);sw.style.background=hex;
    sw.title=hex.toUpperCase();sw.setAttribute('aria-label','边框色 '+hex.toUpperCase());
    sw.onclick=()=>{
      colorInput.value=hex;
      for(const b of swatches.children)b.setAttribute('aria-pressed',String(b===sw));
    };
    swatches.append(sw);
  }
  for(const [value,label,path] of borderModes){
    const button=document.createElement('button');
    button.type='button';button.innerHTML=icon(path);
    button.append(document.createTextNode(label));button.title=label;
    button.onclick=()=>{
      apply(value,{style:panel.querySelector('select').value,color:colorInput.value});
      panel.hidePopover();focusGrid();
    };
    panel.firstElementChild.append(button);
  }
  trigger.popoverTargetElement=panel;
  trigger.onclick=e=>{
    e.preventDefault();
    if(panel.matches(':popover-open')){panel.hidePopover();return;}
    panel.showPopover({source:trigger});
    const bounds=trigger.getBoundingClientRect();
    panel.style.left=Math.max(4,Math.min(bounds.left,document.documentElement.clientWidth-panel.offsetWidth-4))+'px';
    panel.style.top=Math.max(4,Math.min(bounds.bottom+4,document.documentElement.clientHeight-panel.offsetHeight-4))+'px';
    panel.querySelector('button').focus({preventScroll:true});
  };
  panel.ontoggle=e=>trigger.setAttribute('aria-expanded',String(e.newState==='open'));
  group.append(trigger);editor.append(panel);
}

export function borderChanges(sheet,selection,visibleRows,mode,stroke,resolveStyle){
  const rect={...selection}, merges=visibleRows ? [] : sheet.merges || [];
  // A selection touching a merged cell covers that entire visible cell.
  let expanded;
  do {
    expanded=false;
    for(const {s,e} of merges){
      if(s.c>rect.right||e.c<rect.left||s.r>rect.bottom||e.r<rect.top)continue;
      if(s.c>=rect.left&&e.c<=rect.right&&s.r>=rect.top&&e.r<=rect.bottom)continue;
      rect.left=Math.min(rect.left,s.c);rect.right=Math.max(rect.right,e.c);
      rect.top=Math.min(rect.top,s.r);rect.bottom=Math.max(rect.bottom,e.r);expanded=true;
    }
  } while(expanded);
  const rows=visibleRows?.filter(r=>r>=rect.top&&r<=rect.bottom);
  if((rows?.length ?? rect.bottom-rect.top+1)*(rect.right-rect.left+1)>100000)return null;
  const patches=new Map(), consumed=new Set();
  const realRows=rows || Array.from({length:rect.bottom-rect.top+1},(_,i)=>rect.top+i);
  const visible=visibleRows && new Set(visibleRows);
  const chosen=mode==='clear'?null:stroke;
  const mergedAt=new Map(merges.map(m=>[address(m.s.r,m.s.c),m]));
  function write(r,c,side,onlyExisting=false){
    if(r<0||c<0||r>=rowLimit||c>=columnLimit || visible&&!visible.has(r))return;
    const key=address(r,c), old=resolveStyle(sheet.cells[key]).border?.[side];
    if (onlyExisting && !old || !old && !chosen || old && chosen && old.style===chosen.style && old.color?.toLowerCase()===chosen.color)return;
    if(!patches.has(key))patches.set(key,{});
    patches.get(key)[side]=chosen;
  }
  for(const r of realRows)for(let c=rect.left;c<=rect.right;c++){
    const key=address(r,c);
    if(consumed.has(key))continue;
    const merge=mergedAt.get(key), end=merge?.e || {r,c};
    for(let mr=r;mr<=end.r;mr++)for(let mc=c;mc<=end.c;mc++){
      if(merge)consumed.add(address(mr,mc));
      if(mode==='clear')for(const side of borderSides)write(mr,mc,side);
    }
    const outside={left:c===rect.left,right:end.c===rect.right,top:r===realRows[0],bottom:end.r===realRows.at(-1)};
    for(const side of borderSides){
      const matchInnerH = mode==='inner-h' && !outside[side] && (side==='top'||side==='bottom');
      const matchInnerV = mode==='inner-v' && !outside[side] && (side==='left'||side==='right');
      if(!(mode==='all'||mode==='clear'||mode==='outside'&&outside[side]||mode==='inside'&&!outside[side]||matchInnerH||matchInnerV||mode===side&&outside[side]))continue;
      if(merge)write(r,c,side);
      if(side==='left'||side==='right'){
        const col=side==='left'?c:end.c, delta=side==='left'?-1:1, opposite=side==='left'?'right':'left';
        for(let i=r;i<=end.r;i++){
          write(i,col,side);
          if(outside[side])write(i,col+delta,opposite,true);
        }
      }else{
        const row=side==='top'?r:end.r,delta=side==='top'?-1:1,opposite=side==='top'?'bottom':'top';
        for(let i=c;i<=end.c;i++){
          write(row,i,side);
          if(outside[side])write(row+delta,i,opposite,true);
        }
      }
    }
  }
  return patches;
}

// Ignore quoted literals, locale/color conditions, padding/fill directives and
// escaped characters when locating the mantissa in each Excel format section.
const formatTokens=/"(?:[^"]|"")*"|\[[^\]]*\]|[\\_*][\s\S]|;/g;
export function validateNumberFormat(format,ssf){
  if(!format.trim())return '请输入格式代码';
  if(format.length>255 || /[\u0000-\u001f]/.test(format))return '格式代码最多 255 个字符，且不能包含换行或控制字符';
  const tokens=format.match(formatTokens)||[];
  if(tokens.filter(t=>t===';').length>3)return '格式最多包含正数、负数、零、文本四段';
  if(/["[\]\\_*]/.test(format.replace(formatTokens,'')))return '请补全引号、方括号或转义字符';
  try{
    for(const sample of [1234.567,-1234.567,0,'示例'])ssf.format(format,sample);
    return '';
  }catch{return '无法识别此格式，请检查格式代码';}
}
export function adjustDecimals(format,delta,value,isDate){
  if(!format || /^general$/i.test(format)){
    if(!Number.isFinite(value))value=0;
    const [mantissa,exponent]=String(value).toLowerCase().split('e');
    const current=Math.max(0,(mantissa.split('.')[1]?.length || 0)-Number(exponent || 0));
    const count=Math.min(15,Math.max(0,current+delta));
    if(!count && !current && delta<0)return format || 'General';
    return '0'+(count?'.'+'0'.repeat(count):'');
  }
  if(isDate(format))return format;
  const sections=[];let start=0,mask='';
  for(const token of format.matchAll(formatTokens)){
    const from=start+mask.length;
    mask+=format.slice(from,token.index);
    if(token[0]===';'){
      sections.push([format.slice(start,token.index),mask]);start=token.index+1;mask='';
    }else mask+=' '.repeat(token[0].length);
  }
  mask+=format.slice(start+mask.length);sections.push([format.slice(start),mask]);
  return sections.map(([section,code])=>{
    if(code.includes('/')||code.includes('@'))return section;
    const match=code.match(/[0#?][0#?,]*(?:\.[0#?]+)?/);
    if(!match)return section;
    const [integer,fraction='']=match[0].split('.');
    const count=Math.min(15,Math.max(0,fraction.length+delta));
    if(count===fraction.length)return section;
    const digits=count>fraction.length?fraction+'0':fraction.slice(0,count);
    const [whole,scale]=integer.match(/^(.*?)(,*)$/).slice(1);
    return section.slice(0,match.index)+whole+(digits?'.'+digits:'')+scale+section.slice(match.index+match[0].length);
  }).join(';');
}
