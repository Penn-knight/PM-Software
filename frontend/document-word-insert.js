import {openMacPrompt} from './mac-dialog.js?v=2';
import {editWordDrawing} from './document-word-drawing.js?v=2';
import {createSheetBlock} from './document-word-sheet-block.js?v=3';
import {editFormula,formulaNode} from './document-word-formula.js?v=1';
import {createCallout} from './document-word-callout.js?v=1';
import {teamEntries,createTeamBlock} from './document-word-team.js?v=5';
import {widgetGroups,widgetSubmenus,createWordWidget} from './document-word-widgets.js?v=3';
import {baseEntries,createBaseBlock} from './document-word-base.js?v=4';

const basic = ['标题 1','标题 2','标题 3','有序列表','无序列表','任务','代码块','引用','高亮块','同步块','分割线','链接'];
const common = ['任务','图片','视频或文件','表格','分栏','高亮块','同步块','按钮','公式'];
const drawing = ['画板','思维导图','流程图','UML 图'];
const groups = [['常用',[...common,'模板']],['多维表格',baseEntries],['数据',['电子表格']],['绘图',drawing],['团队协作',teamEntries],...widgetGroups];
const headingH = 'M2 3.5v13 M11 3.5v13 M2 10h9';
const iconPaths = {
  '标题 1':headingH+' M14 11l2-1.5v7',
  '标题 2':headingH+' M13.5 11a2 2 0 0 1 4 .2c0 1.5-2.6 3.1-4 5.3h4.3',
  '标题 3':headingH+' M13.5 10c2.8-2 5.7 1 2.2 3 3.4.4 2.4 4.9-2.2 3.1',
  有序列表:'M2 3l1.3-.8v3.3 M1.8 8.5c.7-1.2 2.8-.8 2.4.5-.2.7-1.6 1.3-2.3 2.5h2.6 M1.8 14.5c1.6-1 3.4.4 1.6 1.5 2 .4 1.2 2.4-1.5 1.6 M8 4h10 M8 10h10 M8 16h10',
  无序列表:'M2 4h1 M2 10h1 M2 16h1 M7 4h11 M7 10h11 M7 16h11',
  任务:'M3.5 2.5h13a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M6 9.5l2.8 2.8 5.4-5.6',
  代码块:'M7 2.5C3.5 2.5 5 6 4.5 8.3c-.2 1-1 1.6-2.3 1.7 1.3.1 2.1.7 2.3 1.7.5 2.3-1 5.8 2.5 5.8 M13 2.5c3.5 0 2 3.5 2.5 5.8.2 1 1 1.6 2.3 1.7-1.3.1-2.1.7-2.3 1.7-.5 2.3 1 5.8-2.5 5.8',
  引用:'M8.4 3.4C4.6 5.5 2 9.1 2 12.6c0 2 1.3 3.5 3.2 3.5a3 3 0 1 0-.3-6c.5-2.1 1.8-4.3 4.3-5.9z M17.8 3.4c-3.8 2.1-6.4 5.7-6.4 9.2 0 2 1.3 3.5 3.2 3.5a3 3 0 1 0-.3-6c.5-2.1 1.8-4.3 4.3-5.9z',
  高亮块:'M2.5 2.5h15v6h-15z M3 12.3h14 M3 16.4h8',
  同步块:'M8 12H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v4 M12 7h4a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V8',
  分割线:'M2 4h2 M8 4h3 M15 4h3 M2 10h16 M2 16h2 M8 16h3 M15 16h3',
  链接:'M8 8.5l4-4a3.3 3.3 0 0 1 4.7 4.7l-3 3 M12 11.5l-4 4a3.3 3.3 0 0 1-4.7-4.7l3-3 M7.5 12.5l5-5',
  图片:'M2.5 2.5h15v15h-15z M3 14l4.5-4.5 2.7 2.7 3.8-4.6 3.5 4.1 M7.5 6.5a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  视频或文件:'M15.8 10.5l-6.5 6.4a4.6 4.6 0 0 1-6.5-6.5l7.6-7.6a3.1 3.1 0 0 1 4.4 4.4l-7.4 7.4a1.6 1.6 0 0 1-2.3-2.3L12 5.4',
  分栏:'M2.5 3h5.8v14H2.5z M11.7 3h5.8v14h-5.8z',
  按钮:'M11 14H2.5V3.5h15V12 M11.2 10.5l6.2 3.1-2.9.8 1.4 2.9-1.7.8-1.3-3z',
  公式:'M1 6h6 M4 6v8 M6.5 9h4.5 M7 9v7h4 M7 12.5h3 M12.5 6l5.8 8 M18.2 6l-5.8 8',
  电子表格:'M3.5 2.5h13a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z M2.5 9h15 M9.2 2.5v15',
  画板:'M2.5 14V4a1.5 1.5 0 0 1 1.5-1.5h11.5A1.5 1.5 0 0 1 17 4v3 M2.5 17.5h4 M8 16l.7-3.6 6.9-6.9 2.9 2.9-6.9 6.9z M14.5 6.6l2.9 2.9',
  思维导图:'M2 10h6 M5 10V6a3 3 0 0 1 3-3h2 M5 10v4a3 3 0 0 0 3 3h2 M12 3h6 M10 10h8 M12 17h6',
  流程图:'M10 1.7L13.5 5 10 8.3 6.5 5z M6.5 5H4v8 M2 13h4v4H2z M13.5 5H16v6 M11 11h7v6h-7z',
  'UML 图':'M1 6v6a2.2 2.2 0 0 0 4.4 0V6 M8 14V6l2.8 4.6L13.5 6v8 M16 6v8h3',
  表格:'M2 3h16v14H2z M2 8h16 M2 12h16 M7 3v14',看板:'M2 3h16v4H2z M3 7v10h3V7 M9 7v7h3V7 M15 7v4h2V7',
  甘特图:'M2 3h11v3H2z M7 9h11v3H7z M4 15h8v3H4z',画册:'M3 3h5v5H3z M12 3h5v5h-5z M3 12h5v5H3z M12 12h5v5h-5z',
  关联已有多维表格:'M8 13l4-6 M7 12l-1 2a2 2 0 0 1-4-2l3-5a3 3 0 0 1 4-1 M13 8l1-2a2 2 0 0 1 4 2l-3 5a3 3 0 0 1-4 1',
  人员:'M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M3 17c0-7 14-7 14 0',群名片:'M2 4h16v12H2z M6 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M4 13h5 M12 8h4 M12 12h3',
  云文档:'M4 2h8l4 4v12H4z M12 2v5h4 M7 11h6 M7 14h5',任务清单:'M3 4h14v13H3z M5 9l1 1 2-3 M10 8h5 M5 13h3 M10 13h5',
  投票:'M2 17h16 M4 14v-4h2v4z M9 14V4h2v10z M14 14V7h2v7z',日期提醒:'M4 15l2-3V8a4 4 0 0 1 8 0v4l2 3z M8 17h4',
  信息收集:'M4 3h12v15H4z M7 7h6 M7 11h6 M7 15h3',日程:'M3 5h14v12H3z M3 9h14 M6 2v5 M14 2v5',会议议程:'M3 3h14v14H3z M6 7h8 M6 10h7 M6 13h5',
  Jira:'M10 2l8 8-8 8-8-8z M10 7l3 3-3 3-3-3z',飞书项目:'M2 6l8-4 8 4-8 4z M2 11l8 4 8-4 M2 14l8 4 8-4',
  网页卡片:'M2 4h16v12H2z M2 8h16 M5 12h7',订阅号文章:'M3 3h14v14H3z M6 6h8 M6 10h8 M6 13h4',
  倒计时:'M5 2h10 M5 18h10 M6 3c0 5 4 5 4 7s-4 2-4 7 M14 3c0 5-4 5-4 7s4 2 4 7',
  'HTML 块':'M6 5l-4 5 4 5 M14 5l4 5-4 5 M12 3L8 17',目录导航:'M3 4h3 M8 4h9 M3 10h3 M8 10h9 M3 16h3 M8 16h9',
  时间轴:'M5 2v16 M5 5h11 M5 10h7 M5 15h10',文本绘图:'M3 4h5v5H3z M12 11h5v5h-5z M8 6h6v5',
  更多小组件:'M3 3h5v5H3z M12 3h5v5h-5z M3 12h5v5H3z M12 14h6 M15 11v6',
  内嵌网页:'M2 3h16v14H2z M2 7h16 M6 10l-2 2 2 2 M14 10l2 2-2 2',
};
const insertIconColors = {
  任务:'#655fff',图片:'#f5b300',视频或文件:'#00b8d9',表格:'#00b9a5',分栏:'#7b71ff',
  高亮块:'#ff8800',同步块:'#3370ff',按钮:'#765dff',公式:'#2b2f36',
  电子表格:'#19b64b',画板:'#39bb24',思维导图:'#00b8d9',流程图:'#ff8800','UML 图':'#705dff',
};

export {icon as wordInsertIcon};
function icon(name,quick,group){
  const ns='http://www.w3.org/2000/svg';
  const span=document.createElement('span'),svg=document.createElementNS(ns,'svg');
  span.className='word-insert-icon word-insert-vector';
  span.setAttribute('aria-hidden','true');
  span.dataset.iconGroup=quick?'基础':group;
  if(!quick && group!=='多维表格' && insertIconColors[name])span.style.color=insertIconColors[name];
  svg.setAttribute('viewBox','0 0 20 20');
  svg.setAttribute('focusable','false');
  if(name==='模板'){
    for(const [shape,color] of [['M4 3h7v8H4z','#3370ff'],['M14 4a3.4 3.4 0 1 0 0 6.8A3.4 3.4 0 0 0 14 4z','#ffab00'],['M10.5 7.5l6.2 9H4.3z','#ee5c9c']]){
      const part=document.createElementNS(ns,'path');part.setAttribute('d',shape);part.setAttribute('stroke',color);svg.append(part);
    }
  }else{
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',iconPaths[name] || iconPaths.云文档);
    if(name==='引用'){path.setAttribute('fill','currentColor');path.setAttribute('stroke','none');}
    svg.append(path);
  }
  span.append(svg);
  return span;
}
function newTable(rows,cols){
  const table=document.createElement('table');
  for(let r=0;r<rows;r++){
    const row=table.insertRow();
    for(let c=0;c<cols;c++)row.insertCell().append(document.createElement('br'));
  }
  return table;
}
export function mountInsertPanel({workspace,page,commands,changed,upload,teamContext,signal}){
  const menu=document.createElement('div'),sub=document.createElement('div'),tint=document.createElement('div');
  menu.className='word-add-panel';sub.className='word-add-sub';tint.className='word-add-highlight';
  for(const [el,label] of [[menu,'插入内容'],[sub,'插入选项']]){
    el.setAttribute('role','menu');el.setAttribute('aria-label',label);
  }
  menu.tabIndex=-1;tint.setAttribute('aria-hidden','true');
  menu.hidden=sub.hidden=tint.hidden=true;workspace.append(menu,sub,tint);
  let target,trigger,opener,cascade;
  const belowAnchors=new WeakMap();
  function valid(block){
    if(signal.aborted || workspace.classList.contains('word-suggesting'))return false;
    const anchor=belowAnchors.get(block);
    if(anchor)return anchor.parentElement===page && page.isContentEditable;
    return block && page.contains(block) && block.isContentEditable && page.isContentEditable &&
      !block.textContent.trim() && [...block.children].every(el=>el.matches('br'));
  }
  function closeSub(){opener?.setAttribute('aria-expanded','false');opener=null;sub.hidden=true;}
  function close(focus=false){
    closeSub();menu.hidden=tint.hidden=true;
    if(cascade)trigger?.closest('[role=menu]')?.removeEventListener('scroll',placeCascade);
    cascade=null;
    if(trigger?.matches('button'))trigger.setAttribute('aria-expanded','false');
    if(focus && trigger?.isConnected){
      if(trigger===target && valid(target))focusBlock(target);
      else trigger.focus({preventScroll:true});
    }
    target=null;trigger=null;
  }
  function focusBlock(el){page.focus({preventScroll:true});getSelection().collapse(el,0);}
  function commandTarget(block){
    if(!valid(block))return null;
    const anchor=belowAnchors.get(block);
    if(anchor){anchor.after(block);belowAnchors.delete(block);}
    focusBlock(block);
    return getSelection().getRangeAt(0).cloneRange();
  }
  function runCommand(block,name){
    if(belowAnchors.has(block) && (name==='图片' || name==='链接')){
      page.dispatchEvent(new CustomEvent('word-insert-at-range',{detail:{name,resolveRange:()=>commandTarget(block)}}));
    }else if(commands.has(name) && commandTarget(block))commands.get(name)();
  }
  function replace(block,nodes,caret){
    if(!valid(block))return;
    const anchor=belowAnchors.get(block);
    if(anchor){anchor.after(...nodes);belowAnchors.delete(block);}
    else{
      if(block.dataset.blockId)nodes[0].dataset.blockId=block.dataset.blockId;
      if(block.matches('td,th'))block.replaceChildren(...nodes);
      else block.replaceWith(...nodes);
    }
    const first=nodes[0];focusBlock(caret || first.querySelector('td,li') || first);changed();
  }
  function insertObject(block,object){
    const next=document.createElement('p');next.append(document.createElement('br'));
    replace(block,[object,next],next);
  }
  const choose=async action=>{
    const block=target,done=cascade?.done;close();done?.();
    if(!valid(block))return;
    if(!belowAnchors.has(block))focusBlock(block);
    try{await action(block);}
    catch(error){
      if(signal.aborted)return;
      const status=workspace.querySelector('.word-block-message');
      if(status){status.textContent=error?.message || '插入失败，请重试';status.hidden=false;}
    }
  };
  function row(container,name,run,quick=false,group=''){
    const b=document.createElement('button');b.type='button';b.title=name;b.setAttribute('aria-label',name);b.setAttribute('role','menuitem');
    b.onmousedown=e=>e.preventDefault();
    if(menu.contains(container))b.append(icon(name,quick,group));
    if(!quick)b.append(name);b.onclick=run;container.append(b);return b;
  }
  function caption(name){const el=document.createElement('div');el.className='word-add-caption';el.dataset.group=name;el.textContent=name;menu.append(el);}
  function position(panel,x,y){
    panel.style.left=Math.max(5,Math.min(x,innerWidth-panel.offsetWidth-5))+'px';
    panel.style.top=Math.max(5,Math.min(y,innerHeight-panel.offsetHeight-5))+'px';
  }
  function link(block,url,text,asButton=false){
    const p=document.createElement('p'),a=document.createElement('a');a.href=url;a.textContent=text;
    a.target='_blank';a.rel='noopener noreferrer';if(asButton)a.dataset.wordButton='link';
    p.append(a);replace(block,[p]);
  }
  async function linkButton(block){
    const url=await openMacPrompt({title:'链接按钮',label:'目标网址',placeholder:'https://',validate:value=>/^https?:\/\//i.test(value.trim())?'':'请输入 HTTP 或 HTTPS 地址'});
    if(!url || !valid(block))return;
    const name=await openMacPrompt({title:'链接按钮',label:'按钮文字',defaultValue:'打开超链接',validate:value=>value.trim()?'':'请输入按钮文字'});
    if(name?.trim())link(block,url.trim(),name.trim(),true);
  }
  function pickTemplate(block){
    const dialog=document.createElement('dialog');
    dialog.className='word-template-picker';
    dialog.setAttribute('aria-label','更多模板');
    const heading=document.createElement('h3');heading.textContent='选择模板插入文档';
    const search=document.createElement('input');search.type='search';search.placeholder='搜索模板';search.setAttribute('aria-label','搜索模板');
    const results=document.createElement('div');
    const cancel=document.createElement('button');cancel.type='button';cancel.textContent='取消';cancel.onclick=()=>dialog.close();
    const render=()=>{
      results.replaceChildren();
      for(const key of commands.keys()){
        if(!key.startsWith('模板 · '))continue;
        const name=key.slice('模板 · '.length);
        if(!name.includes(search.value.trim()))continue;
        const item=document.createElement('button');item.type='button';item.textContent=name;
        item.onclick=()=>{dialog.close();runCommand(block,key);};
        results.append(item);
      }
      if(!results.childElementCount)results.textContent='没有匹配的模板';
    };
    search.oninput=render;render();dialog.append(heading,search,results,cancel);workspace.append(dialog);
    const cleanup=()=>dialog.remove();signal.addEventListener('abort',cleanup,{once:true});
    dialog.addEventListener('close',()=>{signal.removeEventListener('abort',cleanup);cleanup();},{once:true});
    dialog.showModal();search.focus();
  }
  function execute(name,group){
    choose(async block=>{
      const options={workspace,page,anchor:belowAnchors.get(block) || block,teamContext,signal};
      if(group==='团队协作'){
        if(name==='日期提醒' && belowAnchors.has(block) && !commandTarget(block))return;
        const result=await createTeamBlock(name,{...options,anchor:block});
        if(result)insertObject(block,result);
      }else if(group==='多维表格'){
        const result=await createBaseBlock(name,options);
        if(result)insertObject(block,result);
      }else if(widgetGroups.some(([label])=>label===group)){
        const result=await createWordWidget(name,options);
        if(result)insertObject(block,result);
      }else if(drawing.includes(name)){
        const picture=await editWordDrawing(name,{signal});
        if(picture)insertObject(block,picture);
      }else if(name==='高亮块'){
        const box=createCallout(),next=document.createElement('p'); next.append(document.createElement('br'));
        replace(block,[box,next],box.querySelector('p'));
      }else if(name==='同步块'){
        const p=document.createElement('div');
        p.dataset.wordSync=globalThis.crypto?.randomUUID?.() || 'sync-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
        p.append(document.createElement('br'));replace(block,[p]);
      }else if(name==='公式'){
        const p=document.createElement('p'),formula=formulaNode('');
        p.append(formula);insertObject(block,p);
        if(page.contains(formula)) editFormula(formula,changed,signal);
      }else if(name==='视频或文件'){
        const input=document.createElement('input');input.type='file';
        input.onchange=async()=>{
          if(!input.files[0] || !valid(block))return;
          try{const file=input.files[0],url=await upload(file);link(block,url,file.name);}
          catch(error){const status=workspace.querySelector('.word-block-message');if(status){status.hidden=false;status.textContent=error.message || '文件上传失败';}}
        };input.click();
      }else runCommand(block,name==='任务'?'待办事项':name);
    });
  }
  function openSub(name,b){
    const sheet=name==='电子表格',gridPicker=sheet || name==='表格';
    closeSub();opener=b;b.setAttribute('aria-expanded','true');sub.hidden=false;sub.replaceChildren();sub.classList.toggle('word-grid-picker',gridPicker);
    sub.classList.toggle('word-columns-picker',name==='分栏');
    const option=(label,action,parent=sub)=>row(parent,label,()=>choose(action));
    function hint(text){const label=document.createElement('small');label.textContent=text;sub.append(label);return label;}
    if(widgetSubmenus[name]){
      for(const [group,items] of widgetSubmenus[name]){
        if(group)hint(group);
        for(const variant of items)option(variant,async block=>{
          const result=await createWordWidget(name,{workspace,page,anchor:belowAnchors.get(block) || block,signal,variant});
          if(result)insertObject(block,result);
        });
      }
    }else if(gridPicker){
      const header=document.createElement('div'),size=document.createElement('span'),tiles=document.createElement('div');
      header.className='word-grid-heading';size.textContent='0 x 0';
      header.append(sheet?'插入支持数据处理的电子表格':'插入支持富文本的表格',size);
      tiles.className='word-grid-tiles';sub.append(header,tiles);
      for(let r=1;r<=9;r++)for(let c=1;c<=9;c++){
        const tile=option(r+' 行 × '+c+' 列',async block=>{
          if(sheet)insertObject(block,await createSheetBlock(null,r,c));
          else replace(block,[newTable(r,c)]);
        },tiles);tile.textContent='';tile.dataset.r=r;tile.dataset.c=c;
        tile.onfocus=tile.onpointerenter=()=>{size.textContent=r+' x '+c;for(const other of sub.querySelectorAll('button'))other.classList.toggle('picked',+other.dataset.r<=r && +other.dataset.c<=c);};
      }
    }else if(name==='模板'){
      hint('选择模板插入文档');
      for(const label of ['读书笔记','个人总结','SWOT 分析思维导图','工作汇报','会议记录'])
        option(label,block=>runCommand(block,'模板 · '+(label==='会议记录'?'会议记录（简洁版）':label)));
      option('更多模板',block=>pickTemplate(block));
    }else if(name==='分栏'){
      hint('选择栏数');
      for(const count of [1,2,3,4,5]){
        const tile=option(count+' 栏',block=>{const table=newTable(1,count);table.dataset.wordColumns=String(count);replace(block,[table]);});
        tile.replaceChildren(...Array.from({length:count},()=>document.createElement('i')));
      }
    }else if(name==='按钮'){
      hint('选择按钮类型');option('打开超链接',linkButton);
      function actionButton(block,kind,label){
        const p=document.createElement('p'),action=document.createElement('span');
        action.dataset.wordButton=kind;action.setAttribute('role','button');action.tabIndex=0;action.contentEditable='false';
        action.textContent=label;p.append(action);replace(block,[p]);
      }
      if(upload)option('创建副本',block=>actionButton(block,'copy','创建副本'));
      option('关注文档更新',block=>actionButton(block,'follow','关注文档更新'));
    }
    placeSubmenu();
  }
  function placeSubmenu(){
    if(!opener || sub.hidden)return;
    const bounds=menu.getBoundingClientRect(),r=opener.getBoundingClientRect();
    if(r.bottom<=bounds.top || r.top>=bounds.bottom){closeSub();return;}
    position(sub,bounds.right+sub.offsetWidth+3<innerWidth?bounds.right+2:bounds.left-sub.offsetWidth-2,r.top);
  }
  caption('基础');
  const grid=document.createElement('div');grid.className='word-basic-grid';menu.append(grid);
  for(const name of basic)row(grid,name,()=>execute(name),true);
  for(const [label,items] of groups){
    caption(label);
    for(const name of items){
      const nested=Boolean(widgetSubmenus[name]) || (label!=='多维表格' && ['表格','分栏','按钮','电子表格','模板'].includes(name));
      const button=row(menu,name,()=>nested?openSub(name,button):execute(name,label),false,label);
      button.dataset.group=label;
      if(name==='Jira'){
        const badge=document.createElement('small');badge.className='word-add-badge';
        badge.textContent='未获取';button.append(badge);
      }
      if(name==='视频或文件' && !upload)button.disabled=true;
      if(nested){
        button.setAttribute('aria-haspopup','menu');
        button.setAttribute('aria-expanded','false');
        button.classList.add('word-submenu-arrow');
      }
      button.onpointerenter=e=>{
        if(e.pointerType!=='mouse' || opener===button)return;
        if(nested)openSub(name,button);else closeSub();
      };
    }
  }
  function available(group,name,block){
    return !block.closest('td,th') || (group!=='多维表格' && name!=='模板' && name!=='会议议程');
  }
  function placeCascade(){
    const parent=trigger.closest('[role=menu]').getBoundingClientRect(),row=trigger.getBoundingClientRect();
    if(row.bottom<=parent.top || row.top>=parent.bottom){close();return;}
    const x=parent.right+menu.offsetWidth+8<=innerWidth?parent.right+3:parent.left-menu.offsetWidth-3;
    position(menu,innerWidth<620?parent.left:x,row.top);
    placeSubmenu();
  }
  function show(block,anchor,below=null){
    if(!valid(block))return;
    for(const item of menu.querySelectorAll('[data-group]')){
      const name=item.getAttribute('aria-label');
      item.hidden=!available(item.dataset.group,name,block);
    }
    target=block;trigger=anchor;cascade=below;
    if(trigger.matches('button'))trigger.setAttribute('aria-expanded','true');
    const r=anchor.getBoundingClientRect();
    menu.hidden=false;menu.scrollTop=0;
    if(below){
      menu.style.maxHeight=Math.min(643,innerHeight-16)+'px';
      anchor.closest('[role=menu]').addEventListener('scroll',placeCascade,{signal,passive:true});
      placeCascade();
      if(below.keyboard)menu.focus({preventScroll:true});
      return;
    }
    const line=block.getBoundingClientRect();
    Object.assign(tint.style,{left:line.left+'px',top:line.top+'px',width:line.width+'px',height:line.height+'px'});
    tint.hidden=menu.hidden=false;
    const left=r.left-menu.offsetWidth-8,beside=left>=5;
    menu.scrollTop=0;
    menu.style.maxHeight=Math.min(643,beside?innerHeight-10:Math.max(130,Math.max(innerHeight-r.bottom-14,r.top-14)))+'px';
    position(menu,beside?left:r.left,beside?r.top-menu.offsetHeight/3:(innerHeight-r.bottom>r.top?r.bottom+5:r.top-menu.offsetHeight-5));
    menu.focus({preventScroll:true});
  }
  page.addEventListener('word-insert',e=>{
    if(!menu.hidden){close(true);return;}
    show(e.detail.block,e.detail.anchor);
  },{signal});
  page.addEventListener('word-insert-below',e=>{
    const request=e.detail;
    if(!request.block || request.block.parentElement!==page || !page.isContentEditable)return;
    if(cascade && trigger===request.anchor){
      if(request.keyboard)menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
      return;
    }
    close();
    const blank=document.createElement('p');blank.append(document.createElement('br'));
    belowAnchors.set(blank,request.block);
    show(blank,request.anchor,request);
  },{signal});
  page.addEventListener('word-insert-below-close',()=>{if(cascade)close();},{signal});
  for(const panel of [menu,sub]){
    panel.addEventListener('keydown',e=>{
      const items=[...panel.querySelectorAll('button:enabled')].filter(b=>!b.hidden),i=items.indexOf(document.activeElement);
      const tile=e.target.closest('[data-r][data-c]');
      if(tile && e.key.startsWith('Arrow')){
        const dr=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'),dc=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft');
        const neighbor=sub.querySelector('[data-r="'+(+tile.dataset.r+dr)+'"][data-c="'+(+tile.dataset.c+dc)+'"]');
        if(neighbor || e.key!=='ArrowLeft'){e.preventDefault();neighbor?.focus();return;}
      }
      if(e.key==='Escape' || e.key==='ArrowLeft' && (panel===sub || cascade)){e.preventDefault();e.stopPropagation();if(!sub.hidden){const b=opener;closeSub();b?.focus();}else close(true);}
      else if(e.key==='ArrowRight' && e.target.hasAttribute('aria-haspopup')){e.preventDefault();e.target.click();sub.querySelector('button')?.focus();}
      else if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();items[(i+(e.key==='ArrowDown'?1:items.length-1))%items.length]?.focus();}
      else if(e.key==='Tab')close();
    },{signal});
  }
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target)&&!sub.contains(e.target)&&!trigger?.contains(e.target))close();},{signal});
  menu.addEventListener('scroll',placeSubmenu,{signal,passive:true});
  workspace.querySelector('.word-scroll').addEventListener('scroll',()=>close(),{signal,passive:true});
  window.addEventListener('resize',()=>close(),{signal});
  return {
    entries(block){
      const result=[];
      for(const [name,key] of [['文本','正文'],['一级标题','标题 1'],['二级标题','标题 2'],['三级标题','标题 3'],
        ['有序列表','有序列表'],['无序列表','无序列表'],['代码块','代码块'],['引用','引用'],['分隔线','分割线'],['链接','链接']]){
        result.push({group:'基础',name,alias:key,icon:()=>name==='文本'?document.createTextNode('T'):icon(key,true,'基础'),
          run:()=>{if(valid(block)){target=block;execute(key,'基础');}}});
      }
      function add(group,name,sourceGroup=group,parent=name,variant=''){
        const button=menu.querySelector(':scope > button[data-group="'+sourceGroup+'"][aria-label="'+parent+'"]');
        if(!button || !available(sourceGroup,parent,block))return;
        const disabled=button.disabled || (name==='创建副本' && !upload);
        result.push({group,name,disabled,alias:variant?parent:'',icon:()=>icon(parent,false,sourceGroup),run:()=>{
          if(disabled || !valid(block))return;
          if(!button.hasAttribute('aria-haspopup')){target=block;execute(parent,sourceGroup);return;}
          show(block,block);button.click();
          if(variant){
            const option=[...sub.querySelectorAll('button')].find(row=>row.getAttribute('aria-label')===variant);
            if(option)option.click();else close(true);
          }else sub.querySelector('button')?.focus({preventScroll:true});
        }});
      }
      for(const name of [...common,'模板'])if(name!=='按钮')add('常用',name);
      for(const name of ['打开超链接','创建副本','关注文档更新'])add('按钮',name,'常用','按钮',name);
      add('数据','电子表格');
      for(const name of baseEntries)add('多维表格',name);
      for(const name of drawing)add('绘图',name);
      for(const name of teamEntries)add('团队协作',name);
      add('项目管理','Jira','项目管理','Jira','Jira 问题');
      for(const [,variants] of widgetSubmenus.飞书项目)for(const name of variants)add('项目管理',name,'项目管理','飞书项目',name);
      for(const [group,names] of widgetGroups)if(group==='进阶' || group==='文档小组件')for(const name of names)add(group,name);
      for(const [,variants] of widgetSubmenus.内嵌网页)for(const name of variants)add('内嵌网页',name,'应用连接','内嵌网页',name);
      return result;
    },
  };
}
