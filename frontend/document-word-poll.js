const selector='div[data-word-poll]',idPattern=/^[a-zA-Z0-9_-]{1,80}$/;
const newID=()=>crypto.randomUUID?.() || 'poll-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
function clean(value){
  if(!value || typeof value.id!=='string' || !idPattern.test(value.id) || !Array.isArray(value.options) || value.options.length<2 || value.options.length>30)return null;
  const ids=new Set(),options=[];
  for(const option of value.options){
    if(typeof option?.id!=='string' || !idPattern.test(option.id) || ids.has(option.id))return null;
    ids.add(option.id);options.push({id:option.id,label:String(option.label || '').slice(0,100)});
  }
  const deadline=value.deadline && Number.isFinite(Date.parse(value.deadline))?new Date(value.deadline).toISOString():null;
  return {id:value.id,title:String(value.title || '').slice(0,200),options,published:value.published===true,
    anonymous:value.anonymous===true,multiple:value.multiple===true,timed:value.timed===true,deadline,closed:value.closed===true};
}
function read(node){try{return clean(JSON.parse(node.dataset.wordPoll));}catch{return null;}}
function block(model){
  const el=document.createElement('div');el.dataset.wordPoll=JSON.stringify(model);el.contentEditable='false';
  return el;
}
export function createPollBlock(){return block(clean({id:newID(),title:'',options:[{id:'a',label:''},{id:'b',label:''}]}));}
export function separateCopiedPolls(root,page){
  const polls=[...(root.matches?.(selector)?[root]:[]),...root.querySelectorAll(selector)];
  if(!polls.length)return;
  const occupied=new Set([...page.querySelectorAll(selector)].map(node=>read(node)?.id));
  for(const node of polls){
    if(node.closest('[data-word-sync]'))continue;
    const value=read(node);
    if(!value)continue;
    if(occupied.has(value.id)){value.id=newID();node.dataset.wordPoll=JSON.stringify(value);}
    occupied.add(value.id);
  }
}
export function cleanPollBlock(node){
  if(!node.matches(selector))return null;
  const model=read(node);if(!model)return null;
  const out=block(model);
  if(idPattern.test(node.dataset.blockId || ''))out.dataset.blockId=node.dataset.blockId;
  return out;
}
export function publishedPolls(root){
  const definitions=Object.create(null);
  for(const node of root.querySelectorAll(selector)){
    const value=read(node);
    if(value?.published)definitions[value.id]=definition(value);
  }
  return Object.keys(definitions).length?{polls:definitions}:{};
}
function definition(value){
  return {title:value.title,options:value.options,multiple:value.multiple,anonymous:value.anonymous,
    deadline:value.timed?value.deadline:null,closed:value.closed};
}
export function exportPollBlocks(root){
  for(const node of root.querySelectorAll(selector)){
    const data=read(node);if(!data)continue;
    node.dataset.wordPoll=JSON.stringify(data);
    const heading=document.createElement('p'),summary=document.createElement('p'),list=document.createElement('ol');
    heading.textContent=data.title || '未命名投票';summary.textContent=[data.published?'已发布':'投票尚未发布',data.multiple?'多选':'单选',data.anonymous?'匿名':'实名'].join(' · ');
    for(const item of data.options){const li=document.createElement('li');li.textContent=item.label;list.append(li);}
    node.replaceChildren(heading,summary,list);
  }
}
function element(tag,text){const node=document.createElement(tag);if(text!=null)node.textContent=text;return node;}
export function restorePollBlocks(html){
  const template=document.createElement('template');template.innerHTML=html;
  for(const marker of template.content.querySelectorAll('span.pm-poll-source')){
    const table=marker.closest('table');
    if(table?.rows.length!==1 || table.rows[0].cells.length!==1)continue;
    try{const model=clean(JSON.parse(marker.textContent));if(model)table.replaceWith(block(model));}catch{}
  }
  return template.innerHTML;
}
function button(name,action){const node=element('button',name);node.type='button';node.onclick=action;return node;}
function localDate(iso){if(!iso)return '';const d=new Date(iso);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
function issue(data){
  if(!data.title.trim())return '请填写投票题目';
  const labels=data.options.map(o=>o.label.trim());
  if(labels.some(x=>!x) || new Set(labels).size!==labels.length)return '请填写至少两个不同的选项';
  if(data.timed && (!data.deadline || Date.parse(data.deadline)<=Date.now()))return '请选择将来的截止时间';
  return '';
}

export function mountPolls({page,context={},signal,changed}){
  const views=new Map();
  let interval;
  function refreshAll(){if(!document.hidden)for(const view of views.values())void refresh(view);}
  function scheduleRefresh(){
    const needed=Boolean(context.request && context.documentID) && [...views.values()].some(v=>v.data.published && !v.data.closed);
    if(needed && !interval)interval=setInterval(refreshAll,10000);
    if(!needed && interval){clearInterval(interval);interval=undefined;}
  }
  function setup(host){
    const view={host,data:read(host),radioGroup:newID(),editing:false,result:null,busy:false,loading:false,draftSelection:null,message:''};
    views.set(host,view);paint(view);
    if(view.data.published)void refresh(view);
  }
  function update(v,patch,redraw=true){
    v.data={...v.data,...patch};v.host.dataset.wordPoll=JSON.stringify(v.data);changed({target:v.host});
    if(redraw)paint(v);
    if('published' in patch || 'closed' in patch)scheduleRefresh();
  }
  function updateDraft(v,patch,redraw=true){
    if(!v.editing){update(v,patch,redraw);return;}
    v.editDraft={...v.editDraft,...patch};
    if(redraw)paint(v);
  }
  function endpoint(v){return '/api/v1/projects/'+context.projectID+'/documents/'+context.documentID+'/polls/'+v.data.id;}
  async function refresh(v){
    if(!context.request || !context.documentID || !v.data.published || v.loading || v.busy || signal.aborted)return;
    v.loading=true;const generation=v.generation || 0;
    try{
      const result=await context.request(endpoint(v),{cache:'no-store',signal});
      if(signal.aborted || !v.host.isConnected || generation!==(v.generation || 0))return;
      const changed=JSON.stringify(v.result)!==JSON.stringify(result) || v.message;
      v.result=result;v.message='';if(changed && !v.editing)paint(v);
    }catch(error){
      if(signal.aborted || !v.host.isConnected || generation!==(v.generation || 0))return;
      v.result=null;v.message=error?.status===404?'投票等待保存，保存后即可参与。':'暂时无法读取投票结果。';
      if(!v.editing)paint(v);
    }finally{v.loading=false;}
  }
  function modeSwitch(name,checked,disabled,change){
    const label=element('label'),input=element('input');input.type='checkbox';input.setAttribute('role','switch');
    input.checked=checked;input.disabled=disabled;input.onchange=()=>change(input.checked);label.append(input,name);return label;
  }
  function dateControl(v,wrapper,canEdit){
    const data=v.editing?v.editDraft:v.data;if(!data.timed)return;
    const date=element('input');date.type='datetime-local';date.value=localDate(data.deadline);date.disabled=!canEdit;
    date.setAttribute('aria-label','截止时间');date.oninput=()=>updateDraft(v,{deadline:date.value?new Date(date.value).toISOString():null},false);wrapper.append(date);
  }
  async function commit(v){
    if(!context.commitDocument)return;
    v.busy=true;
    try{
      if(!(await context.commitDocument()))throw new Error('正在等待文档保存。');
    }catch{v.message='文档尚未保存，保存后即可参与。';}
    finally{v.busy=false;if(!signal.aborted && v.host.isConnected){paint(v);void refresh(v);}}
  }
  function draft(v,canEdit){
    const data=v.editing?v.editDraft:v.data,wrap=v.host,settings=element('div'),options=element('div'),title=element('input');
    title.type='text';title.maxLength=200;title.required=true;title.placeholder='请输入投票主题...';title.setAttribute('aria-label','投票题目');title.value=data.title;title.disabled=!canEdit;
    title.oninput=()=>updateDraft(v,{title:title.value},false);
    const status=element('div',data.published?'编辑投票':'投票尚未发布');status.className='word-poll-status';
    const flags=element('div',(data.multiple?'多选':'单选')+' · '+(data.anonymous?'匿名':'实名'));flags.className='word-poll-mode';
    wrap.append(title,flags,status,options);
    const fixed=data.published;
    data.options.forEach((item,index)=>{
      const row=element('label'),input=element('input');row.className='word-poll-option';
      const letter=String.fromCharCode(65+index);
      input.type='text';input.placeholder='请输入选项';input.setAttribute('aria-label','选项 '+letter);input.value=item.label;input.maxLength=100;input.disabled=!canEdit || fixed;
      input.oninput=()=>update(v,{options:v.data.options.map(o=>o.id===item.id?{...o,label:input.value}:o)},false);
      row.append(element('span',letter),input);
      if(canEdit && !fixed && data.options.length>2){const remove=button('×',()=>update(v,{options:v.data.options.filter(o=>o.id!==item.id)}));remove.setAttribute('aria-label','删除选项 '+letter);row.append(remove);}
      options.append(row);
    });
    if(canEdit && !fixed && data.options.length<30)wrap.append(button('添加选项',()=>{update(v,{options:[...v.data.options,{id:newID(),label:''}]});v.host.querySelector('.word-poll-option:last-child input')?.focus();}));
    settings.className='word-poll-switches';
    settings.append(modeSwitch('定时截止',data.timed,!canEdit,flag=>updateDraft(v,{timed:flag,deadline:flag?(data.deadline || new Date(Date.now()+86400000).toISOString()):null})),
      modeSwitch('匿名投票',data.anonymous,!canEdit || fixed,flag=>update(v,{anonymous:flag})),
      modeSwitch('多选',data.multiple,!canEdit || fixed,flag=>update(v,{multiple:flag})));
    wrap.append(settings);dateControl(v,wrap,canEdit);
    if(canEdit){
      const submit=button(fixed?'完成编辑':'发布投票',()=>{
        const next=v.editing?v.editDraft:v.data,problem=issue(next);
        if(problem){v.message=problem;paint(v);v.host.querySelector(!next.title.trim()?'input[aria-label="投票题目"]':'input[aria-label^="选项"]')?.focus();return;}
        v.message='';v.editing=false;update(v,{...next,id:fixed?next.id:newID(),title:next.title.trim(),published:true});void commit(v);
      });submit.className='word-poll-primary';wrap.append(submit);
      if(fixed)wrap.append(button('取消',()=>{v.editing=false;v.message='';paint(v);}));
    }
  }
  function published(v,canEdit){
    const host=v.host,d=v.data,r=v.result;
    const closed=d.closed || r?.closed || d.timed && Date.parse(d.deadline)<=Date.now();
    host.append(element('strong',d.title),element('div',[d.multiple?'多选':'单选',d.anonymous?'匿名':'实名',
      closed?'投票已截止':d.timed?'截止 '+new Date(d.deadline).toLocaleString():'投票中'].join(' · ')));
    const picked=v.draftSelection ?? new Set(r?.mine || []);
    for(const option of d.options){
      const row=element('label'),input=element('input');row.className='word-poll-option';
      input.type=d.multiple?'checkbox':'radio';input.name=v.radioGroup;input.checked=picked.has(option.id);input.disabled=Boolean(closed || !r || v.busy);
      input.onchange=()=>{v.draftSelection=d.multiple?new Set(v.draftSelection ?? r.mine):new Set();if(input.checked)v.draftSelection.add(option.id);else v.draftSelection.delete(option.id);};
      row.append(input,element('span',option.label));if(r)row.append(element('small',(r.counts[option.id] || 0)+' 票'));host.append(row);
    }
    if(r){
      host.append(element('div',r.total+' 人参与'));
      if(!d.anonymous && r.voters?.length){
        const detail=element('details');detail.append(element('summary','查看投票人'));
        for(const voter of r.voters)detail.append(element('p',voter.name+' · '+d.options.filter(o=>voter.choices.includes(o.id)).map(o=>o.label).join('、')));host.append(detail);
      }
    }
    if(!closed && r)host.append(button(r.mine.length?'更新投票':'投票',async()=>{
      if(v.busy)return;
      const choices=[...(v.draftSelection ?? r.mine)];
      if(!choices.length){v.message='请选择投票选项';paint(v);return;}
      v.busy=true;v.generation=(v.generation || 0)+1;v.message='';paint(v);
      try{v.result=await context.request(endpoint(v),{method:'PUT',body:{choices,expected:definition(d)},signal});v.draftSelection=null;}
      catch(error){v.message=error?.message || '投票失败，请重试。';}
      finally{v.busy=false;if(!signal.aborted && v.host.isConnected)paint(v);}
    }));
    if(canEdit && !closed && !v.busy){
      host.append(button('编辑投票',()=>{v.editDraft=structuredClone(d);v.editing=true;v.message='';paint(v);}),button('结束投票',()=>{update(v,{closed:true});void commit(v);}));
    }
    if(!r && v.message)host.append(button('重试',()=>void refresh(v)));
  }
  function paint(v){
    const host=v.host,canEdit=page.isContentEditable;
    host.replaceChildren();host.className='word-poll';host.setAttribute('role','group');host.setAttribute('aria-label','投票');
    if(v.data.published && (!v.editing || !canEdit))published(v,canEdit);else draft(v,canEdit);
    if(v.message){const message=element('div',v.message);message.setAttribute('role','status');host.append(message);}
  }
  function scan(){
    for(const [node] of views)if(!page.contains(node))views.delete(node);
    for(const node of page.querySelectorAll(selector))if(!views.has(node) && read(node))setup(node);
    scheduleRefresh();
  }
  const hasBlock=node=>node.nodeType===1 && (node.matches(selector) || node.querySelector(selector));
  const observer=new MutationObserver(records=>{
    if(records.some(r=>r.target===page && r.type==='attributes'))for(const v of views.values())paint(v);
    if(records.some(r=>[...r.addedNodes,...r.removedNodes].some(hasBlock)))scan();
  });
  observer.observe(page,{subtree:true,childList:true,attributes:true,attributeFilter:['contenteditable']});
  window.addEventListener('focus',refreshAll,{signal});
  page.addEventListener('input',e=>{if(e.target.closest(selector))e.stopPropagation();},{signal});
  signal.addEventListener('abort',()=>{observer.disconnect();clearInterval(interval);views.clear();},{once:true});
  scan();
}
