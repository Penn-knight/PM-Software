const colors = [
  ['yellow','黄色','#fff5cc'], ['blue','蓝色','#eaf2ff'], ['green','绿色','#e5f5e9'],
  ['red','红色','#fde9e9'], ['purple','紫色','#f3eefe'], ['gray','灰色','#f2f3f5'],
];
const icons = ['💡','📌','✅','⚠️','📝','⭐','💬','📢'];
function setColor(node, color) {
  const chosen = colors.find(([key]) => key === color) || colors[0];
  node.dataset.wordCallout = chosen[0]; node.style.backgroundColor = chosen[2];
}
function marker(icon) {
  const span = document.createElement('span');
  span.dataset.wordCalloutIcon = ''; span.textContent = icons.includes(icon) ? icon : icons[0];
  span.contentEditable = 'false'; span.tabIndex = 0; span.setAttribute('role','button');
  span.setAttribute('aria-haspopup','dialog'); span.setAttribute('aria-label','设置高亮块样式');
  return span;
}
export function createCallout(color, icon) {
  const block = document.createElement('div'), body = document.createElement('div');
  setColor(block,color); body.dataset.wordCalloutBody = '';
  const line = document.createElement('p'); line.append(document.createElement('br'));
  body.append(line); block.append(marker(icon),body);
  return block;
}
export function cleanCallout(node, copy) {
  const legacy = node.tagName === 'P' && node.style.backgroundColor === 'rgb(255, 243, 205)' && !node.closest('[data-word-callout]');
  if (!legacy && !node.matches('div[data-word-callout]')) return null;
  const block = createCallout(node.dataset.wordCallout,node.querySelector(':scope > [data-word-callout-icon]')?.textContent);
  if (/^[\w-]{1,80}$/.test(node.dataset.blockId || '')) block.dataset.blockId = node.dataset.blockId;
  const target = block.lastElementChild;
  if (legacy) {
    const p = node.cloneNode(true); p.style.removeProperty('background-color'); p.removeAttribute('data-block-id');
    block.style.backgroundColor = '#fff3cd'; target.replaceChildren(); copy(target,p);
  } else {
    if (node.style.backgroundColor === 'rgb(255, 243, 205)' && block.dataset.wordCallout === 'yellow') block.style.backgroundColor = '#fff3cd';
    const content = node.querySelector(':scope > [data-word-callout-body]');
    if (content?.childNodes.length) {
      target.replaceChildren();
      for (const child of content.childNodes) copy(target,child);
    }
  }
  return block;
}
export function mountWordCallouts({page,changed,signal}) {
  const workspace=page.closest('.word-workspace');
  let panel, trigger;
  function close(focus=false) {
    panel?.remove(); panel=null;
    if(focus && trigger?.isConnected)trigger.focus({preventScroll:true});
    trigger=null;
  }
  function open(event) {
    const target=event.target.closest('[data-word-callout-icon]');
    if(!target || !page.isContentEditable || (event.type==='keydown' && !['Enter',' '].includes(event.key)))return;
    event.preventDefault();event.stopPropagation();
    if(panel && trigger===target){close(true);return;}
    close();trigger=target;
    const block=target.parentElement;
    panel=document.createElement('div');panel.className='word-callout-options';
    panel.setAttribute('role','dialog');panel.setAttribute('aria-label','高亮块样式');
    function group(label) {
      const heading=document.createElement('div'),row=document.createElement('div');
      heading.textContent=label;row.setAttribute('role','group');row.setAttribute('aria-label',label);panel.append(heading,row);return row;
    }
    function choice(row,label,select) {
      const b=document.createElement('button');b.type='button';b.setAttribute('aria-label',label);b.title=label;
      b.onclick=()=>{if(!page.isContentEditable || !page.contains(block)){close();return;}select();changed({target:block});close(true);};
      row.append(b);return b;
    }
    const glyphs=group('图标'),swatches=group('背景颜色');
    for(const icon of icons)choice(glyphs,icon,()=>{target.textContent=icon;}).textContent=icon;
    for(const [key,label,color] of colors){
      const swatch=choice(swatches,label,()=>setColor(block,key));swatch.style.backgroundColor=color;
      swatch.setAttribute('aria-pressed',String(block.dataset.wordCallout===key));
    }
    workspace.append(panel);
    const rect=target.getBoundingClientRect();
    panel.style.left=Math.max(4,Math.min(rect.left,innerWidth-panel.offsetWidth-4))+'px';
    panel.style.top=Math.max(4,rect.bottom+panel.offsetHeight+4<=innerHeight ? rect.bottom+4 : rect.top-panel.offsetHeight-4)+'px';
    panel.querySelector('button').focus({preventScroll:true});
    panel.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();close(true);}};
  }
  page.addEventListener('click',open,{signal});page.addEventListener('keydown',open,{signal});
  document.addEventListener('pointerdown',event=>{if(panel && !panel.contains(event.target) && !trigger?.contains(event.target))close();},{signal});
  workspace.querySelector('.word-scroll').addEventListener('scroll',()=>close(),{signal,passive:true});
  signal.addEventListener('abort',()=>close(),{once:true});
}
