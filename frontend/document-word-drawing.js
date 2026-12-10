// Keep an editable drawing model alongside a PNG that Word and previewers can display.
const WIDTH = 900, HEIGHT = 480;
const toolsByType = {
  '画板': [['note','便签'],['process','矩形']],
  '思维导图': [['topic','分支']],
  '流程图': [['process','步骤'],['decision','判断'],['terminal','开始 / 结束']],
  'UML 图': [['class','类'],['topic','对象']]
};
const kinds = new Set(['note','process','topic','decision','terminal','class']);
const limit = (n, low, high) => Math.min(high, Math.max(low, n));
const pointInBounds = (x,y) => Number.isFinite(x) && Number.isFinite(y) && x>=0 && y>=0 && x<=WIDTH && y<=HEIGHT;
function node(kind,text,x,y) {
  return {id:crypto.randomUUID?.() || 'n'+Math.random().toString(36).slice(2),kind,text,x,y};
}
function initialDrawing(type) {
  const model = {type,nodes:[],edges:[],strokes:[]};
  if(type==='画板')return model;
  const definitions = type==='思维导图'
    ? [['topic','中心主题',245,240],['topic','分支主题',540,240]]
    : type==='流程图'
      ? [['terminal','开始',155,240],['process','处理步骤',450,240],['terminal','结束',745,240]]
      : [['class','用户\n+ 名称\n+ 登录()',250,240],['class','项目\n+ 标题\n+ 创建()',640,240]];
  model.nodes=definitions.map(args=>node(...args));
  model.edges=model.nodes.slice(1).map((n,i)=>[model.nodes[i].id,n.id]);
  return model;
}
function readModel(source) {
  if(typeof source!=='string' || source.length>2_000_000)return null;
  try {
    const m=JSON.parse(source);
    if(!m || !Object.hasOwn(toolsByType,m.type) || !Array.isArray(m.nodes) || !Array.isArray(m.edges) || !Array.isArray(m.strokes))return null;
    const ids=new Set();
    if(!m.nodes.every(n=>{
      if(!n || typeof n.id!=='string' || ids.has(n.id) || !kinds.has(n.kind) || !pointInBounds(n.x,n.y) || typeof n.text!=='string')return false;
      ids.add(n.id);return true;
    }))return null;
    if(!m.edges.every(edge=>Array.isArray(edge) && edge.length===2 && edge.every(id=>ids.has(id))))return null;
    if(!m.strokes.every(s=>Array.isArray(s) && s.length>0 && s.every(p=>Array.isArray(p) && p.length===2 && pointInBounds(...p))))return null;
    return m;
  }catch{return null;}
}
function setDrawingAttributes(img,model,source) {
  img.dataset.wordDrawing=source;img.tabIndex=0;img.title='编辑'+model.type;img.draggable=false;img.contentEditable='false';
}
export function preserveWordDrawing(from,to) {
  applyWordDrawingSource(to,from.dataset.wordDrawing);
}
export function applyWordDrawingSource(img,source){
  if(!source)return;
  const model=readModel(source);
  if(model)setDrawingAttributes(img,model,source);
}
function dimensions(n) {
  if(n.kind==='class')return [186,Math.max(88,Math.min(8,n.text.split('\n').length)*24+12)];
  if(n.kind==='decision')return [164,98];
  return [166,Math.max(n.kind==='note'?88:52,Math.min(8,n.text.split('\n').length)*22+14)];
}
function drawNode(ctx,n,selected) {
  const [w,h]=dimensions(n);
  ctx.save();ctx.translate(n.x,n.y);
  ctx.beginPath();
  if(n.kind==='decision'){
    ctx.moveTo(0,-h/2);ctx.lineTo(w/2,0);ctx.lineTo(0,h/2);ctx.lineTo(-w/2,0);ctx.closePath();
  }else ctx.roundRect(-w/2,-h/2,w,h,n.kind==='terminal'?h/2:n.kind==='note'||n.kind==='class'?3:8);
  ctx.fillStyle=n.kind==='note'?'#fff4bf':n.kind==='topic'?'#edf3ff':'#ffffff';ctx.fill();
  ctx.strokeStyle=selected?'#3370ff':'#71819a';ctx.lineWidth=selected?2.5:1.5;ctx.stroke();
  const lines=n.text.split('\n').slice(0,8);
  ctx.fillStyle='#25324a';ctx.textBaseline='middle';
  lines.forEach((line,i)=>{
    const compartment=n.kind==='class' && i>0;
    ctx.textAlign=compartment?'left':'center';
    ctx.font=(i===0&&n.kind==='class'?'600 ':'')+'16px system-ui, sans-serif';
    const y=(i-(lines.length-1)/2)*(n.kind==='class'?24:22);
    ctx.fillText(line,compartment?8-w/2:0,y,n.kind==='decision'?w*.64:w-16);
    if(n.kind==='class' && i<2 && i<lines.length-1){
      ctx.beginPath();ctx.moveTo(-w/2,y+12);ctx.lineTo(w/2,y+12);ctx.lineWidth=1;ctx.stroke();
    }
  });
  ctx.restore();
}
function endpoint(n,dx,dy) {
  const [w,h]=dimensions(n);
  const scale=n.kind==='decision'?1/(2*Math.abs(dx)/w+2*Math.abs(dy)/h):Math.min(w/(2*Math.abs(dx)),h/(2*Math.abs(dy)));
  return [n.x+dx*scale,n.y+dy*scale];
}
function paint(ctx,model,selected='') {
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,WIDTH,HEIGHT);
  ctx.strokeStyle='#66778f';ctx.lineWidth=2;ctx.lineCap='round';ctx.lineJoin='round';
  const nodes=new Map(model.nodes.map(n=>[n.id,n]));
  for(const [from,to] of model.edges){
    const a=nodes.get(from),b=nodes.get(to),dx=b.x-a.x,dy=b.y-a.y;
    if(!dx&&!dy)continue;
    const [x1,y1]=endpoint(a,dx,dy),[x2,y2]=endpoint(b,-dx,-dy);
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
    if(model.type!=='思维导图'){
      const angle=Math.atan2(dy,dx);
      ctx.beginPath();ctx.moveTo(x2-10*Math.cos(angle-.45),y2-10*Math.sin(angle-.45));ctx.lineTo(x2,y2);ctx.lineTo(x2-10*Math.cos(angle+.45),y2-10*Math.sin(angle+.45));ctx.stroke();
    }
  }
  ctx.strokeStyle='#283e67';ctx.fillStyle='#283e67';ctx.lineWidth=3;
  for(const stroke of model.strokes){
    ctx.beginPath();ctx.moveTo(...stroke[0]);
    if(stroke.length===1){ctx.arc(...stroke[0],1.5,0,Math.PI*2);ctx.fill();}
    else{for(let i=1;i<stroke.length;i++)ctx.lineTo(...stroke[i]);ctx.stroke();}
  }
  for(const n of model.nodes)drawNode(ctx,n,n.id===selected);
}
function makeBlock(model,source) {
  const canvas=document.createElement('canvas');canvas.width=WIDTH*2;canvas.height=HEIGHT*2;
  const ctx=canvas.getContext('2d');ctx.scale(2,2);paint(ctx,model);
  const p=document.createElement('p'),img=document.createElement('img');
  img.src=canvas.toDataURL('image/png');img.width=WIDTH;img.height=HEIGHT;
  img.alt=[model.type,...model.nodes.map(n=>n.text.replace(/\n/g,' '))].join(' · ').slice(0,450);
  setDrawingAttributes(img,model,source);p.append(img);return p;
}
export function createSWOTDiagram() {
  const topics=[
    ['SWOT 分析',450,240],['优势',185,125],['劣势',185,355],
    ['机会',715,125],['威胁',715,355]
  ].map(([label,x,y])=>node('topic',label,x,y));
  const model={type:'思维导图',nodes:topics,edges:topics.slice(1).map(topic=>[topics[0].id,topic.id]),strokes:[]};
  return makeBlock(model,JSON.stringify(model));
}
export async function editWordDrawing(type,{source,signal}={}) {
  if(signal?.aborted || !Object.hasOwn(toolsByType,type))return null;
  const model=source?readModel(source):initialDrawing(type);
  if(!model || model.type!==type)return null;
  const dialog=document.createElement('dialog');dialog.className='word-drawing-dialog';dialog.setAttribute('aria-label','编辑'+type);
  const header=document.createElement('header'),title=document.createElement('strong');title.textContent=type;header.append(title);
  const toolbar=document.createElement('div');toolbar.className='word-drawing-toolbar';toolbar.setAttribute('role','toolbar');toolbar.setAttribute('aria-label','绘图工具');
  const canvas=document.createElement('canvas');canvas.width=WIDTH*2;canvas.height=HEIGHT*2;canvas.tabIndex=0;canvas.setAttribute('aria-label',type+'画布');
  const ctx=canvas.getContext('2d');ctx.scale(2,2);
  const editor=document.createElement('div');editor.className='word-drawing-properties';
  const picker=document.createElement('select');picker.setAttribute('aria-label','选择图形');
  const text=document.createElement('textarea');text.rows=2;text.placeholder='图形文字';text.setAttribute('aria-label','图形文字');
  const status=document.createElement('small');status.setAttribute('role','status');
  editor.append(picker,text);
  const footer=document.createElement('footer');footer.append(status);
  dialog.append(header,toolbar,canvas,editor,footer);
  let selected=model.nodes[0]?.id,mode=type==='画板'?'pen':'select',gesture=null,sourceNode=null,result=null;
  const current=()=>model.nodes.find(n=>n.id===selected);
  const history=[];
  function button(parent,label,run) {
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=run;parent.append(b);return b;
  }
  const modeButtons=new Map();
  function selectMode(next) {
    mode=next;sourceNode=null;
    canvas.style.cursor=mode==='select'?'default':'crosshair';
    modeButtons.forEach((b,key)=>b.setAttribute('aria-pressed',String(mode===key)));
    status.textContent=mode==='connect'?'依次选择两个图形建立连线':mode==='pen'?'按住并拖动画笔':'';
  }
  function remember() {
    history.push(JSON.stringify(model));if(history.length>20)history.shift();
    undo.disabled=false;
  }
  function redraw(){paint(ctx,model,selected);}
  function sync() {
    const n=current();
    picker.replaceChildren(...model.nodes.map(n=>new Option(n.text.split('\n')[0] || '未命名图形',n.id)));
    picker.value=selected || '';text.value=n?.text || '';text.disabled=!n;
    remove.disabled=!n;editor.hidden=!model.nodes.length;undo.disabled=!history.length;redraw();
  }
  function keepWithin(n,x,y) {
    const [w,h]=dimensions(n);n.x=limit(x,w/2,WIDTH-w/2);n.y=limit(y,h/2,HEIGHT-h/2);
  }
  function add(kind,label) {
    const anchor=current(),i=model.nodes.length;remember();
    const n=node(kind,kind==='class'?'类名\n+ 属性\n+ 方法()':kind==='topic'&&type==='思维导图'?'分支主题':label,0,0);
    let x=130+(i%4)*208,y=75+(Math.floor(i/4)%3)*128;
    if(anchor && type==='思维导图'){
      const siblings=model.edges.filter(edge=>edge[0]===anchor.id).length;
      x=anchor.x+220;y=anchor.y+(siblings%2===0?1:-1)*Math.ceil(siblings/2)*100;
      if(x>WIDTH-86){x=anchor.x-150;y=anchor.y+105;}
      model.edges.push([anchor.id,n.id]);
    }
    keepWithin(n,x,y);model.nodes.push(n);selected=n.id;selectMode('select');sync();text.focus();text.select();
  }
  modeButtons.set('select',button(toolbar,'选择',()=>selectMode('select')));
  if(type==='画板')modeButtons.set('pen',button(toolbar,'画笔',()=>selectMode('pen')));
  for(const [kind,label] of toolsByType[type])button(toolbar,label,()=>add(kind,label));
  modeButtons.set('connect',button(toolbar,'连线',()=>selectMode('connect')));
  const remove=button(toolbar,'删除图形',()=>{
    if(!current())return;remember();
    model.edges=model.edges.filter(edge=>!edge.includes(selected));model.nodes=model.nodes.filter(n=>n.id!==selected);
    selected=model.nodes[0]?.id;sourceNode=null;sync();
  });
  const undo=button(toolbar,'撤销',()=>{
    if(!history.length)return;Object.assign(model,JSON.parse(history.pop()));selected=model.nodes[0]?.id;sourceNode=null;sync();
  });
  button(footer,'取消',()=>dialog.close());
  button(footer,'完成',()=>{
    if(!model.nodes.length&&!model.strokes.length){status.textContent='请先添加内容';return;}
    const serialized=JSON.stringify(model);
    if(serialized.length>2_000_000){status.textContent='图形内容过多，请拆分到另一张图';return;}
    result=makeBlock(model,serialized);dialog.close();
  }).className='primary-button';
  picker.onchange=()=>{selected=picker.value;sync();};
  text.onfocus=()=>{text.dataset.original=text.value;};
  text.oninput=()=>{
    const n=current();if(!n)return;
    if(text.dataset.original!==undefined){remember();delete text.dataset.original;}
    n.text=text.value;keepWithin(n,n.x,n.y);picker.selectedOptions[0].text=n.text.split('\n')[0] || '未命名图形';redraw();
  };
  function point(e){
    const r=canvas.getBoundingClientRect();
    return [Math.round(limit((e.clientX-r.left)*WIDTH/r.width,0,WIDTH)),Math.round(limit((e.clientY-r.top)*HEIGHT/r.height,0,HEIGHT))];
  }
  function hit(x,y){return model.nodes.findLast(n=>{const [w,h]=dimensions(n);return Math.abs(x-n.x)<=w/2&&Math.abs(y-n.y)<=h/2;});}
  canvas.onpointerdown=e=>{
    if(e.button!==0 || gesture)return;
    canvas.focus();const [x,y]=point(e),n=hit(x,y);
    if(mode==='connect'){
      if(!n)return;
      if(sourceNode && sourceNode!==n.id){
        if(!model.edges.some(([a,b])=>a===sourceNode&&b===n.id)){remember();model.edges.push([sourceNode,n.id]);}
        selected=n.id;selectMode('select');
      }else{sourceNode=selected=n.id;status.textContent='请选择连线终点';}
      sync();return;
    }
    if(mode==='pen'){
      remember();const stroke=[[x,y]];model.strokes.push(stroke);selected=null;gesture={stroke,id:e.pointerId};
    }else{
      selected=n?.id;
      if(n)gesture={node:n,dx:x-n.x,dy:y-n.y,id:e.pointerId,moved:false};
    }
    if(gesture)canvas.setPointerCapture(e.pointerId);
    sync();
  };
  canvas.onpointermove=e=>{
    if(!gesture || gesture.id!==e.pointerId)return;
    const [x,y]=point(e);
    if(gesture.stroke){const last=gesture.stroke.at(-1);if(last[0]!==x||last[1]!==y)gesture.stroke.push([x,y]);}
    else{if(!gesture.moved){remember();gesture.moved=true;}keepWithin(gesture.node,x-gesture.dx,y-gesture.dy);}
    redraw();
  };
  canvas.onlostpointercapture=()=>{gesture=null;};
  canvas.ondblclick=()=>{if(current()){text.focus();text.select();}};
  canvas.onkeydown=e=>{
    if((e.key==='Delete'||e.key==='Backspace')&&current()){e.preventDefault();remove.click();}
    else if(['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(e.key)&&current()){
      e.preventDefault();const n=current(),step=e.shiftKey?10:1;remember();
      keepWithin(n,n.x+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0),n.y+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0));redraw();
    }
  };
  dialog.onkeydown=e=>e.stopPropagation();
  document.body.append(dialog);sync();selectMode(mode);dialog.showModal();canvas.focus();
  return new Promise(resolve=>{
    const abort=()=>dialog.close();
    signal?.addEventListener('abort',abort,{once:true});
    dialog.addEventListener('close',()=>{
      signal?.removeEventListener('abort',abort);dialog.remove();resolve(signal?.aborted?null:result);
    },{once:true});
  });
}
export function mountWordDrawings({page,changed,signal}) {
  let editing=false;
  async function open(event) {
    if(event.type==='keydown' && event.key!=='Enter')return;
    // Contenteditable dispatches keyboard events to the host even when the
    // user tabbed to an image inside it.
    const target=event.type==='keydown'?document.activeElement:event.target;
    const img=target?.closest('img[data-word-drawing]');
    if(editing || !img || !page.contains(img) || !page.isContentEditable)return;
    const source=img.dataset.wordDrawing,model=readModel(source);if(!model)return;
    event.preventDefault();event.stopPropagation();editing=true;
    try{
      const block=await editWordDrawing(model.type,{source,signal});
      if(!block || !page.isContentEditable || !page.contains(img) || img.dataset.wordDrawing!==source)return;
      img.replaceWith(block.firstElementChild);changed();
    }finally{editing=false;}
  }
  page.addEventListener('dblclick',open,{signal});
  page.addEventListener('keydown',open,{signal});
}
