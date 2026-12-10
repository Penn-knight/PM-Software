import {openSheetTool} from './document-sheet-filter.js?v=5';
import {sheetPalette} from './document-sheet-palette.js?v=1';

export function mountSheetColors(editor,applyStyle) {
  const panel=document.createElement('div');
  panel.className='sheet-color-panel';
  panel.popover='auto';
  panel.setAttribute('role','dialog');
  panel.innerHTML=`<div class="sheet-color-grid"></div>
    <button type="button" data-custom>更多颜色</button>`;
  editor.append(panel);
  const grid=panel.querySelector('.sheet-color-grid');
  const last={color:'#f54a45',fill:'#fff258'};
  let control;
  function choose(value,close=true) {
    const key=control.dataset.color;
    last[key]=value;
    control.style.setProperty('--sheet-swatch',value || 'transparent');
    for(const button of grid.children) button.setAttribute('aria-pressed',String(button.dataset.swatch===value.toUpperCase()));
    if(close) panel.hidePopover();
    applyStyle(key,value,close);
  }
  for (const color of sheetPalette) {
    const button=document.createElement('button');
    button.type='button';
    button.title=color.toUpperCase();
    button.setAttribute('aria-label',button.title);
    button.dataset.swatch=color;
    button.style.setProperty('--swatch',color);
    const [r,g,b]=color.slice(1).match(/../g).map(pair=>parseInt(pair,16));
    if(.299*r+.587*g+.114*b<140) button.style.setProperty('--check-ink','#fff');
    button.onclick=()=>choose(color);
    grid.append(button);
  }
  const more=panel.querySelector('[data-custom]');
  const custom=mountCustomColor(panel,more,value=>choose(value,false));
  more.onpointerenter=e=>{if(e.pointerType==='mouse') custom.open(last[control.dataset.color]);};
  more.onclick=e=>{e.preventDefault();custom.open(last[control.dataset.color]);};
  for (const group of editor.querySelectorAll('.sheet-color')) {
    const key=group.dataset.color, apply=group.querySelector('.sheet-color-apply'), arrow=group.querySelector('.sheet-color-open');
    group.style.setProperty('--sheet-swatch',last[key]);
    apply.onclick=()=>applyStyle(key,last[key]);
    arrow.popoverTargetElement=panel;
    arrow.onclick=e=>{
      e.preventDefault();
      const wasOpen=panel.matches(':popover-open');
      if (wasOpen) panel.hidePopover();
      if (wasOpen && control===group) return;
      control=group;
      panel.setAttribute('aria-label',apply.title+'色板');
      const selected=last[key].toUpperCase();
      for (const button of grid.children) button.setAttribute('aria-pressed',String(button.dataset.swatch===selected));
      openSheetTool(panel,group);
      arrow.setAttribute('aria-expanded','true');
      (grid.querySelector('[aria-pressed=true]') || grid.firstElementChild).focus({preventScroll:true});
    };
  }
  panel.addEventListener('beforetoggle',e=>{
    if(e.newState==='closed') control?.querySelector('.sheet-color-open').setAttribute('aria-expanded','false');
  });
  panel.onkeydown=e=>{
    if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation();panel.hidePopover();
      control.querySelector('.sheet-color-open').focus({preventScroll:true});
    }
    const moves={ArrowRight:1,ArrowLeft:-1,ArrowDown:11,ArrowUp:-11};
    if(grid.contains(e.target) && Object.hasOwn(moves,e.key)){
      const index=Array.prototype.indexOf.call(grid.children,e.target)+moves[e.key];
      e.preventDefault();grid.children[index]?.focus({preventScroll:true});
    }
  };
}

function mountCustomColor(parent,trigger,apply) {
  const panel=document.createElement('div');
  panel.className='sheet-custom-color';
  panel.popover='auto';
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-label','更多颜色');
  panel.innerHTML=`<div class="sheet-color-plane" aria-hidden="true"><i></i></div>
    <div class="sheet-color-hue"><i></i><input type="range" aria-label="色相" min="0" max="360"></div>
    <div class="sheet-color-values"><label>HEX<input maxlength="7" aria-label="HEX 颜色"></label></div>`;
  parent.append(panel);
  trigger.popoverTargetElement=panel;
  const plane=panel.querySelector('.sheet-color-plane'), hue=panel.querySelector('[type=range]');
  const fields=panel.querySelector('.sheet-color-values'), hex=fields.querySelector('input');
  for(const channel of ['R','G','B']){
    const label=document.createElement('label');
    label.textContent=channel;
    const input=document.createElement('input');
    input.inputMode='numeric'; input.maxLength=3;
    label.append(input);fields.append(label);
  }
  const channels=[...fields.querySelectorAll('input')].slice(1);
  let h=0,s=0,v=1,applied='';
  function render(){
    const component=n=>{
      const k=(n+h/60)%6;
      return Math.round(255*v*(1-s*Math.max(0,Math.min(k,4-k,1))));
    };
    const rgb=[component(5),component(3),component(1)];
    const color='#'+rgb.map(n=>n.toString(16).padStart(2,'0')).join('').toUpperCase();
    hex.value=color;channels.forEach((field,i)=>field.value=rgb[i]);
    hue.value=h;
    panel.style.setProperty('--hue',String(h));
    panel.style.setProperty('--chosen',color);
    plane.firstElementChild.style.left=(s*100)+'%';
    plane.firstElementChild.style.top=((1-v)*100)+'%';
    return color;
  }
  function load(color){
    const [r,g,b]=color.slice(1).match(/../g).map(n=>parseInt(n,16)/255);
    v=Math.max(r,g,b);
    const delta=v-Math.min(r,g,b);
    s=v?delta/v:0;
    if(delta) h=((v===r?(g-b)/delta:v===g?2+(b-r)/delta:4+(r-g)/delta)*60+360)%360;
    render();
  }
  function commit(){
    const color=render();
    if(color!==applied){applied=color;apply(color);}
  }
  function acceptFields(field){
    let color=hex.value;
    if(field!==hex){
      if(channels.some(n=>!/^\d{1,3}$/.test(n.value) || +n.value>255)){render();return;}
      color=channels.map(n=>(+n.value).toString(16).padStart(2,'0')).join('');
    }
    if(!/^#?[\da-f]{6}$/i.test(color)){render();return;}
    load('#'+color.replace(/^#/,''));commit();
  }
  fields.onchange=e=>acceptFields(e.target);
  fields.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();acceptFields(e.target);}};
  hue.oninput=()=>{h=Number(hue.value);render();};
  hue.onchange=commit;
  function sample(e){
    const box=plane.getBoundingClientRect();
    s=Math.max(0,Math.min(1,(e.clientX-box.left)/box.width));
    v=1-Math.max(0,Math.min(1,(e.clientY-box.top)/box.height));render();
  }
  plane.onpointerdown=e=>{if(e.button===0){plane.setPointerCapture(e.pointerId);sample(e);}};
  plane.onpointermove=e=>{if(plane.hasPointerCapture(e.pointerId))sample(e);};
  plane.onpointerup=e=>{if(plane.hasPointerCapture(e.pointerId)){sample(e);commit();}};
  plane.onpointercancel=()=>load(applied);
  panel.onkeydown=e=>{
    if(e.key==='Escape'){e.stopPropagation();e.preventDefault();panel.hidePopover();trigger.focus({preventScroll:true});}
  };
  return {open(color){
    if(!panel.matches(':popover-open'))panel.showPopover({source:trigger});
    applied=color.toUpperCase();load(color);
    const box=parent.getBoundingClientRect(),edge=4,view=document.documentElement;
    const left=box.right+edge+panel.offsetWidth<=view.clientWidth?box.right+edge:box.left-panel.offsetWidth-edge;
    panel.style.left=Math.max(edge,left)+'px';
    panel.style.top=Math.max(edge,Math.min(box.bottom-panel.offsetHeight,view.clientHeight-panel.offsetHeight-edge))+'px';
  }};
}
