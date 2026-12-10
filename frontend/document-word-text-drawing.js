const vendorURL=new URL('./vendor/mermaid-12.3.0.min.js',import.meta.url).href;
const maxCode=20000;
const views={split:'展示代码和图表',code:'仅展示代码',diagram:'仅展示图表'};
const themes={default:'默认',neutral:'灰色',forest:'绿色',yellow:'黄色'};
const icons={full:'M7 3H3v4m10-4h4v4M3 13v4h4m10-4v4h-4',
  theme:'M10 2.5a7.5 7.5 0 1 0 0 15c2 0 2-1.5 1.1-2.5s-.3-2.5 1.1-2.5h1.5c5 0 4.7-4.6 2.3-7.2A8 8 0 0 0 10 2.5ZM6 8h.1m3-2h.1m3 0h.1m2 3h.1',
  help:'M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 1 0 0 15ZM7.8 7.6a2.3 2.3 0 1 1 3.5 2c-.9.5-1.3 1-1.3 2.1M10 14.2v.1'};
const templates={
  '流程图':'flowchart LR\n  A([注册/登录])-->B[输入手机号]\n  B-->C{是否已注册?}\n  C--是-->D[输入密码]\n  C--否-->E[输入验证码]\n  D-->F([注册/登录成功])\n  E-->F',
  '时序图':'sequenceDiagram\n  participant 用户\n  participant 客户端\n  participant 服务端\n  用户->>客户端: 输入账号和密码\n  客户端->>服务端: 请求登录\n  服务端-->>客户端: 返回登录结果\n  客户端-->>用户: 显示首页',
  '类图':'classDiagram\n  class User {\n    +String name\n    +login()\n  }\n  class Session {\n    +Date expiresAt\n  }\n  User "1" --> "*" Session',
  'ER图':'erDiagram\n  USER ||--o{ ORDER : places\n  USER {\n    int id PK\n    string name\n  }\n  ORDER {\n    int id PK\n    int user_id FK\n  }',
  '甘特图':'gantt\n  title 项目计划\n  dateFormat YYYY-MM-DD\n  section 开发\n  需求分析 :a1, 2026-01-05, 3d\n  开发实现 :a2, after a1, 5d\n  测试验收 :after a2, 3d',
  '饼图':'pie title 任务进度\n  "已完成" : 45\n  "进行中" : 35\n  "待开始" : 20',
  '脑图':'mindmap\n  root((项目计划))\n    目标\n      用户体验\n      质量\n    里程碑\n      开发\n      验收'
};

export function textDrawingModel(data){
  return {type:'文本绘图',title:data.title.slice(0,255),value:data.value,
    view:Object.hasOwn(views,data.view)?data.view:'split',theme:Object.hasOwn(themes,data.theme)?data.theme:'default'};
}

export function restoreTextDrawings(html){
  const template=document.createElement('template');template.innerHTML=html;
  for(const marker of template.content.querySelectorAll('.pm-text-drawing')){
    const source=marker.closest('pre,p');
    let meta;
    try{meta=JSON.parse(marker.textContent);}catch{ /* Keep the source as ordinary Word text. */ }
    marker.remove();
    if(!source || meta?.version!==1 || typeof meta.title!=='string')continue;
    for(const br of source.querySelectorAll('br'))br.replaceWith('\n');
    const model=textDrawingModel({...meta,value:source.textContent});
    const block=document.createElement('div');block.dataset.wordWidget=JSON.stringify(model);block.contentEditable='false';
    block.append(...source.querySelectorAll('[data-docx-comment=start]'),model.value,...source.querySelectorAll('[data-docx-comment=end]'));
    source.replaceWith(block);
  }
  return template.innerHTML;
}

// This function runs only inside an opaque-origin iframe with a restrictive CSP.
// User code crosses the frame boundary as text, never as part of the bootstrap HTML.
function startPreview(){
  const out=document.querySelector('main');
  let latest,version=0,busy=false;
  async function draw(){
    busy=true;
    let rendered;
    do{
      rendered=version;
      try{
        if(!window.mermaid)throw Error('offline');
        const yellow=latest.theme==='yellow';
        mermaid.initialize({startOnLoad:false,securityLevel:'strict',suppressErrorRendering:true,maxTextSize:20000,maxEdges:500,
          theme:yellow?'base':latest.theme, ...(yellow?{themeVariables:{primaryColor:'#fff4bf',primaryBorderColor:'#c49722',primaryTextColor:'#352710',secondaryColor:'#ffedaf',tertiaryColor:'#fffae5'}}:{}),
          flowchart:{htmlLabels:false}});
        const {svg}=await mermaid.render('drawing'+rendered,latest.source);
        if(rendered===version){out.innerHTML=svg;out.removeAttribute('role');}
      }catch{
        if(rendered===version){
          out.textContent=window.mermaid?'图表语法有误，请检查 Mermaid 代码':'绘图组件加载失败';
          out.setAttribute('role','status');
        }
      }
    }while(rendered!==version);
    busy=false;
  }
  addEventListener('message',event=>{
    if(event.source!==parent || typeof event.data?.source!=='string' || event.data.source.length>20000)return;
    latest=event.data;version++;
    if(!busy)void draw();
  });
}

function diagramFrame(){
  const nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
  const frame=document.createElement('iframe');
  frame.title='文本绘图';frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='no-referrer';
  const csp="default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";
  frame.srcdoc='<!doctype html><html lang="zh-CN"><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="'+csp+'">'+
    '<style>html,body{height:100%;margin:0}body{font:14px/1.5 system-ui,sans-serif;color:#646a73;overflow:auto}main{box-sizing:border-box;display:grid;place-items:center;min-height:100%;padding:12px}main svg{display:block;max-width:100%;height:auto}</style>'+
    '<main></main><script nonce="'+nonce+'" src="'+vendorURL+'"></script><script nonce="'+nonce+'">('+startPreview.toString()+')()</script></html>';
  return frame;
}

export function renderTextDrawing(host,model,{writable,save}){
  const panel=document.createElement('section'),left=document.createElement('div'),gutter=document.createElement('div');
  const lines=document.createElement('div'),code=document.createElement('textarea'),preview=document.createElement('div');
  panel.className='word-text-drawing';panel.setAttribute('aria-label','文本绘图');panel.tabIndex=-1;
  left.className='word-text-drawing-code';gutter.className='word-text-drawing-gutter';gutter.setAttribute('aria-hidden','true');
  code.setAttribute('aria-label','Mermaid 代码');code.readOnly=!writable();code.spellcheck=false;code.wrap='off';
  code.maxLength=Math.max(maxCode,model.value.length);code.value=model.value;
  preview.className='word-text-drawing-preview';gutter.append(lines);left.append(gutter,code);panel.append(left,preview);host.replaceChildren(panel);
  const tools=document.createElement('div'),menu=document.createElement('div');
  tools.className='word-text-drawing-tools';tools.setAttribute('role','toolbar');tools.setAttribute('aria-label','文本绘图工具');
  menu.className='word-text-drawing-menu';menu.setAttribute('role','menu');menu.hidden=true;
  panel.append(tools,menu);
  let frame,ready=false,timer,lastLines=0;
  let opener;
  const message=()=>({source:code.value,theme:model.theme});
  function closeMenu(){menu.hidden=true;opener?.setAttribute('aria-expanded','false');opener=null;}
  function control(label,onClick,symbol){
    const b=document.createElement('button');b.type='button';b.title=label;b.setAttribute('aria-label',label);
    if(symbol){
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
      svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('aria-hidden','true');path.setAttribute('d',icons[symbol]);svg.append(path);b.append(svg);
    }else b.textContent=label;
    b.onclick=()=>onClick(b);tools.append(b);return b;
  }
  function choice(label,items,selected,apply,symbol){
    const b=control(label,()=>{
      if(opener===b){closeMenu();return;}
      closeMenu();opener=b;b.setAttribute('aria-expanded','true');
      menu.replaceChildren();menu.setAttribute('aria-label',label);menu.hidden=false;
      for(const [id,name] of Object.entries(items)){
        const item=document.createElement('button');item.type='button';item.textContent=name;
        item.setAttribute('role','menuitem');if(selected()===id)item.setAttribute('aria-current','true');
        item.onclick=()=>{closeMenu();b.focus({preventScroll:true});apply(id);};menu.append(item);
      }
      const source=b.getBoundingClientRect(),bounds=panel.getBoundingClientRect();
      menu.style.left=Math.max(4,Math.min(source.left-bounds.left,panel.clientWidth-menu.offsetWidth-4))+'px';
      menu.querySelector('button')?.focus({preventScroll:true});
    },symbol);
    if(!symbol)b.classList.add('word-text-drawing-select');
    b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');return b;
  }
  function change(patch,event){
    const next={...model,...patch};
    if(!writable() || !save(next,event))return false;
    Object.assign(model,patch);return true;
  }
  if(writable())choice('模板',Object.fromEntries(Object.keys(templates).map(k=>[k,k])),()=>null,key=>{
    if(!change({value:templates[key]}))return;
    code.value=model.value;updateLines();paint();
  });
  function showView(view){
    panel.dataset.view=view;left.hidden=view==='diagram';preview.hidden=view==='code';
    if(view!=='code')paint();
  }
  choice('视图',views,()=>panel.dataset.view,view=>{
    if(writable() && !change({view}))return;
    showView(view);
  });
  const full=control('全屏',async()=>{
    closeMenu();
    try {
      if(document.fullscreenElement===panel)await document.exitFullscreen();else await panel.requestFullscreen();
    }catch{ /* The embedding view may disallow fullscreen. */ }
  },'full');
  choice('主题',themes,()=>model.theme,theme=>{
    if(writable()){if(!change({theme}))return;}else model.theme=theme;
    paint();
  },'theme');
  control('查看帮助手册',()=>{
    closeMenu();window.open('https://www.feishu.cn/hc/zh-CN/articles/496118428959-使用文本绘图小组件','_blank','noopener,noreferrer');
  },'help');
  panel.onkeydown=event=>{
    if(!menu.hidden && event.key==='Escape'){const b=opener;closeMenu();b.focus({preventScroll:true});event.preventDefault();event.stopPropagation();}
    else if(menu.contains(event.target) && ['ArrowDown','ArrowUp'].includes(event.key)){
      const rows=[...menu.children],offset=event.key==='ArrowDown'?1:-1;
      rows[(rows.indexOf(event.target)+rows.length+offset)%rows.length].focus();event.preventDefault();event.stopPropagation();
    }
  };
  panel.onfocusout=event=>{if(!panel.contains(event.relatedTarget))closeMenu();};
  panel.onpointerdown=event=>{if(!tools.contains(event.target) && !menu.contains(event.target))closeMenu();};
  panel.addEventListener('fullscreenchange',()=>{
    full.title=document.fullscreenElement===panel?'退出全屏':'全屏';full.setAttribute('aria-label',full.title);
  });
  function updateLines(){
    const count=code.value.split('\n').length;
    if(count!==lastLines){lines.textContent=Array.from({length:count},(_,index)=>index+1).join('\n');lastLines=count;}
  }
  function paint(){
    if(!panel.isConnected || preview.hidden)return;
    if(!code.value.trim() || code.value.length>maxCode){
      frame=null;ready=false;
      preview.textContent=code.value.trim()?'代码超过 20,000 字符，缩短后可预览':'输入代码即可展示图表';
      return;
    }
    if(!frame){
      frame=diagramFrame();ready=false;
      const current=frame;
      current.onload=()=>{if(frame===current && panel.isConnected){ready=true;current.contentWindow.postMessage(message(),'*');}};
      preview.replaceChildren(frame);
    }else if(ready){frame.contentWindow.postMessage(message(),'*');}
  }
  code.onscroll=()=>{lines.style.transform='translateY('+(-code.scrollTop)+'px)';};
  code.onkeydown=event=>{
    if(!(event.ctrlKey || event.metaKey) || !['z','y'].includes(event.key.toLowerCase()))return;
    const page=host.closest('[data-word-editor]'),id=host.dataset.blockId;
    const start=code.selectionStart,end=code.selectionEnd;
    // Document history can replace the whole block. Continue typing in the
    // restored editor when it exists and the user has not moved elsewhere.
    requestAnimationFrame(()=>{
      if(panel.isConnected || !id || (document.activeElement!==document.body && document.activeElement!==page))return;
      const block=[...page.querySelectorAll('[data-block-id]')].find(el=>el.dataset.blockId===id);
      const field=block?.querySelector('.word-text-drawing-code textarea');
      if(field && !field.readOnly && !field.closest('[hidden]')){field.focus({preventScroll:true});field.setSelectionRange(start,end);}
    });
  };
  code.onbeforeinput=event=>{if(!event.inputType.startsWith('history'))event.stopPropagation();};
  code.oninput=event=>{
    event.stopPropagation();
    if(!change({value:code.value},event)){code.value=model.value;return;}
    updateLines();
    clearTimeout(timer);timer=setTimeout(paint,140);
  };
  updateLines();showView(model.view);
}
