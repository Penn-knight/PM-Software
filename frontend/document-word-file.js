import {documentLanguages} from './document-translation-languages.js?v=1';
import {commentThreads} from './document-word-comments.js?v=2';
import {formatRelativeCommentTime,avatarInitials} from './document-word-comments-ui.js?v=1';

const groups=[
  [['width','页宽设置'],['presentation','演示模式']],
  [['follow','关注文档更新'],['followComments','关注文档评论'],['search','查找和替换']],
  [['shortcut','添加快捷方式到'],['move','移动到'],['pin','添加到“置顶”'],['favorite','添加到收藏']],
  [['template','保存为我的模板'],['duplicate','创建副本'],['download','下载为'],['translateEnglish','翻译为英语']],
  [['print','打印']],
  [['version','另存为版本']],
  [['widgets','文档小组件'],['info','文档信息'],['mentions','提及的人'],['history','历史记录'],['comments','历史评论']],
  [['other','更多']], [['delete','删除']]
];
const widgets=[['batchFormat','批量格式设置'],['typeset','文字排版助手'],['glossary','词条助手'],['quickTranslate','飞书快译']];

function element(tag,text) {
  const node=document.createElement(tag);node.textContent=text;return node;
}
function control(label,click) {
  const button=element('button',label);button.type='button';button.onclick=click;return button;
}
function readingCopy(dialog,fileName) {
  const page=dialog.querySelector('.word-page').cloneNode(true);
  page.removeAttribute('role');page.removeAttribute('contenteditable');page.removeAttribute('data-word-editor');
  for(const node of page.querySelectorAll('script,iframe,button,[data-word-ui]'))node.remove();
  for(const node of page.querySelectorAll('[id],[contenteditable]')){node.removeAttribute('id');node.removeAttribute('contenteditable');}
  const title=dialog.querySelector('.word-title-entry')?.value || fileName().replace(/\.docx$/i,'');
  const icon=dialog.querySelector('.word-document-icon')?.textContent;
  page.prepend(element('h1',(icon?icon+' ':'')+title));
  const cover=dialog.querySelector('.word-document-header > img[src]:not([hidden])');
  if(cover)page.prepend(cover.cloneNode());return page;
}
function openPanel(host,title,signal,presentation=false) {
  const panel=document.createElement('dialog');panel.className='word-file-panel'+(presentation?' word-file-presentation':'');
  panel.setAttribute('aria-label',title);
  const header=document.createElement('header'), content=document.createElement('section');
  const close=control('×',()=>panel.close());close.setAttribute('aria-label','关闭'+title);
  header.append(element('strong',title),close);panel.append(header,content);host.append(panel);panel.showModal();
  const abort=()=>panel.close();signal.addEventListener('abort',abort,{once:true});
  panel.onclose=()=>{signal.removeEventListener('abort',abort);panel.remove();};
  return {panel,content};
}
function present(context) {
  const {panel,content}=openPanel(context.dialog,'演示模式',context.signal,true);
  const page=readingCopy(context.dialog,context.fileName),sections=[];
  let slide;
  for(const block of [...page.children]) {
    if(!slide || (/^H[12]$/.test(block.tagName)&&slide.children.length)) {
      slide=document.createElement('article');slide.className='word-page';sections.push(slide);
    }
    slide.append(block);
  }
  let index=0;
  const nav=document.createElement('nav'),position=element('span','');
  const previous=control('上一页',()=>show(index-1)), next=control('下一页',()=>show(index+1));
  function show(i) {
    index=Math.max(0,Math.min(sections.length-1,i));
    content.replaceChildren(sections[index]);content.scrollTop=0;
    previous.disabled=index===0;next.disabled=index===sections.length-1;
    position.textContent=(index+1)+' / '+sections.length;
  }
  nav.append(previous,position,next);panel.append(nav);show(0);
  panel.onkeydown=event=>{
    if(['ArrowRight','ArrowDown','PageDown','ArrowLeft','ArrowUp','PageUp'].includes(event.key)){
      event.preventDefault();show(index+(['ArrowRight','ArrowDown','PageDown'].includes(event.key)?1:-1));
    }
  };
}
async function printDocument(context) {
  const frame=document.createElement('iframe');frame.className='word-print-frame';frame.title='文档打印预览';
  context.dialog.append(frame);
  const doc=frame.contentDocument,win=frame.contentWindow;
  const cleanup=()=>{context.signal.removeEventListener('abort',cleanup);frame.remove();};
  context.signal.addEventListener('abort',cleanup,{once:true});
  try {
    doc.title=context.fileName().replace(/\.docx$/i,'');
    const style=doc.createElement('style');
    style.textContent='@page{margin:18mm}body{font:12pt/1.6 system-ui,sans-serif;color:#1f2329}h1,h2,h3{break-after:avoid}img,svg{max-width:100%;height:auto}table{width:100%;border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px}pre{white-space:pre-wrap}blockquote{border-left:3px solid #bbb;padding-left:12px}';
    doc.head.append(style);doc.body.append(doc.importNode(readingCopy(context.dialog,context.fileName),true));
    await Promise.allSettled([...doc.images].map(img=>img.decode()));
    if(context.signal.aborted || !frame.isConnected){cleanup();return;}
    win.addEventListener('afterprint',cleanup,{once:true});win.focus();win.print();
  } catch(error){cleanup();throw error;}
}
function activity(context,id) {
  const comments=id==='comments',title=comments?'历史评论':'提及的人';
  const {panel,content}=openPanel(context.dialog,title,context.signal);
  const page=context.dialog.querySelector('.word-workspace .word-page');
  if(comments) {
    panel.classList.add('word-history-comments-dialog');
    const headerStrong=panel.querySelector('header strong');
    if(headerStrong){
      const hint=document.createElement('span');
      hint.className='word-history-comments-info';
      hint.title='在这可查看所有已解决的评论';
      hint.setAttribute('aria-label','在这可查看所有已解决的评论');
      hint.textContent='i';
      headerStrong.after(hint);
    }
    const renderResolved=()=>{
      content.replaceChildren();
      const all=context.controller().getContent().comments || [];
      const resolvedThreads=[...commentThreads(all).entries()].filter(([root])=>root.resolved);
      if(!resolvedThreads.length){
        const empty=document.createElement('div');
        empty.className='word-history-comments-empty';
        empty.append(element('p','暂无历史评论'),element('small','在这可查看所有已解决的评论'));
        content.append(empty);
        return;
      }
      for(const [root,replies] of resolvedThreads){
        const card=document.createElement('article');
        card.className='word-history-comment-card';
        const top=document.createElement('div');
        top.className='word-history-comment-top';
        top.append(element('span','已解决此评论'));
        if(context.canWrite()){
          const reopen=control('重新打开',()=>{
            context.controller()?.reopenComment?.(root.id);
            renderResolved();
          });
          reopen.className='word-history-reopen-btn';
          top.append(reopen);
        }
        card.append(top);
        const block=[...page.children].find(b=>b.dataset.blockId===root.blockId);
        const quoteText=root.quote || block?.textContent?.trim()?.slice(0,60) || '';
        if(quoteText){
          const quote=document.createElement('button');
          quote.type='button';
          quote.className='word-history-quote';
          quote.textContent=quoteText;
          quote.disabled=!block;
          quote.onclick=()=>{panel.close();block?.scrollIntoView({block:'center'});};
          card.append(quote);
        }
        for(const msg of [root,...replies]){
          const row=document.createElement('div');
          row.className='word-history-msg';
          const av=document.createElement('span');
          av.className='word-comment-avatar';
          av.textContent=avatarInitials(msg.author || '成员');
          const body=document.createElement('div');
          body.className='word-history-msg-body';
          const meta=document.createElement('div');
          meta.className='word-history-msg-meta';
          meta.append(element('strong',msg.author || '成员'),element('time',formatRelativeCommentTime(msg.createdAt)));
          body.append(meta,element('p',msg.text));
          row.append(av,body);
          card.append(row);
        }
        content.append(card);
      }
    };
    renderResolved();
    return;
  }else{
    const people=new Set();
    for(const node of page.querySelectorAll('[data-word-team]')) {
      let model;
      try{model=JSON.parse(node.dataset.wordTeam);}catch{continue;}
      if(model.type!=='人员' || people.has(model.id || model.title))continue;
      people.add(model.id || model.title);
      content.append(control(model.title,()=>{panel.close();node.scrollIntoView({block:'center'});}));
    }
  }
  if(!content.children.length)content.append(element('p',comments?'暂无历史评论':'文档中暂无提及的人'));
}

function formatBlocks(context,typeset) {
  const {panel,content}=openPanel(context.dialog,typeset?'文字排版助手':'批量格式设置',context.signal);
  const form=document.createElement('form');form.className='word-file-form';
  function select(label,choices){
    const row=element('label',label),field=document.createElement('select');
    for(const [value,title] of choices)field.append(new Option(title,value));
    row.append(field);form.append(row);return field;
  }
  const scope=select('应用范围',[['p','正文'],['h1,h2,h3,h4,h5,h6','标题'],['p,h1,h2,h3,h4,h5,h6,li','全部段落']]);
  let alignment,spacing;
  if(typeset)spacing=select('中英文间距',[['add','在中英文之间添加空格'],['remove','移除中英文之间的空格']]);
  else alignment=select('段落对齐',[['left','左对齐'],['center','居中对齐'],['right','右对齐'],['justify','两端对齐']]);
  const submit=element('button','应用');submit.type='submit';form.append(submit);content.append(form);
  form.onsubmit=event=>{
    event.preventDefault();
    if(context.canWrite())context.controller().applyParagraphFormat(scope.value,alignment?.value,spacing?.value);
    panel.close();
  };
}

function manageWidgets(context,hidden,save) {
  const {content}=openPanel(context.dialog,'管理小组件',context.signal);
  for(const [id,label] of widgets){
    const row=document.createElement('label'),toggle=document.createElement('input');
    row.className='word-widget-setting';toggle.type='checkbox';toggle.checked=!hidden.has(id);
    toggle.onchange=()=>{if(toggle.checked)hidden.delete(id);else hidden.add(id);save();};row.append(toggle,label);content.append(row);
  }
}

function openGlossary(context) {
  const {panel,content}=openPanel(context.dialog,'词条助手',context.signal);
  const storageKey='document-project-glossary:'+(context.projectID || 'default');
  let items=[];
  try{const parsed=JSON.parse(localStorage.getItem(storageKey)||'[]');if(Array.isArray(parsed))items=parsed.filter(x=>x&&typeof x.term==='string');}catch{}
  const persist=()=>{try{localStorage.setItem(storageKey,JSON.stringify(items));}catch{}};
  const search=document.createElement('input');
  search.type='search';search.placeholder='搜索词条或释义…';search.setAttribute('aria-label','搜索词条');
  search.className='word-glossary-search';
  const list=document.createElement('div');list.className='word-glossary-list';
  const addForm=document.createElement('form');addForm.className='word-file-form word-glossary-form';
  const termInput=document.createElement('input');termInput.placeholder='词条名称（如：SLA / 冒烟测试）';termInput.maxLength=80;termInput.required=true;
  const defInput=document.createElement('textarea');defInput.placeholder='词条释义与说明';defInput.rows=2;defInput.maxLength=500;defInput.required=true;
  const addBtn=element('button','添加词条');addBtn.type='submit';
  addForm.append(termInput,defInput,addBtn);
  function render(){
    list.replaceChildren();
    const q=search.value.trim().toLowerCase();
    const visible=items.filter(item=>!q || (item.term+' '+(item.definition||'')).toLowerCase().includes(q));
    if(!visible.length){list.append(element('p',items.length?'没有匹配的词条':'当前项目暂无词条，可在下方添加团队常用术语。'));return;}
    for(const item of visible){
      const card=element('article','');card.className='word-glossary-item';
      const head=element('div','');head.className='word-glossary-head';
      head.append(element('strong',item.term));
      const actions=element('div','');actions.className='word-glossary-actions';
      if(context.canWrite()){
        actions.append(control('插入正文',()=>{
          context.controller()?.insertGlossaryTerm?.(item.term,item.definition);
          panel.close();
        }));
      }
      actions.append(control('删除',()=>{items=items.filter(x=>x!==item);persist();render();}));
      head.append(actions);
      card.append(head,element('p',item.definition||''));
      list.append(card);
    }
  }
  search.oninput=render;
  addForm.onsubmit=event=>{
    event.preventDefault();
    const term=termInput.value.trim(),definition=defInput.value.trim();
    if(!term || !definition)return;
    const existing=items.find(x=>x.term.toLowerCase()===term.toLowerCase());
    if(existing)existing.definition=definition;
    else items.unshift({term,definition,updatedAt:new Date().toISOString()});
    persist();termInput.value='';defInput.value='';render();
  };
  content.append(search,list,addForm);
  render();
}

export function wordFileCommands(context) {
  const {dialog,accountID,projectID,documentID}=context;
  const widths=[['standard','默认'],['wide','较宽'],['full','全宽']];
  const key='document-page-width:'+accountID+':'+projectID+':'+documentID;
  let width='standard';try{width=localStorage.getItem(key)||width;}catch{}
  if(!widths.some(([id])=>id===width))width='standard';dialog.dataset.wordWidth=width;
  const widgetKey='document-office-widgets:'+accountID;
  let hiddenWidgets=new Set();
  try{hiddenWidgets=new Set(JSON.parse(localStorage.getItem(widgetKey)||'[]'));}catch{}
  const displayKey='word-display:'+accountID+':'+projectID+':'+documentID;
  let display={};
  try{display=JSON.parse(localStorage.getItem(displayKey)||'{}') || {};}catch{}
  let referencePanel=null;
  async function refreshReferences() {
    referencePanel?.remove();referencePanel=null;
    const column=dialog.querySelector('.word-column');
    if(!display.references || !column || !context.projectID)return;
    const section=document.createElement('section');section.className='word-references';
    section.setAttribute('aria-label','引用列表');section.setAttribute('aria-busy','true');
    column.append(section);referencePanel=section;
    try{
      const path='/api/v1/projects/'+projectID+'/documents/'+documentID+'/references';
      const result=await context.request(path,{cache:'no-store',signal:context.signal});
      if(!section.isConnected || context.signal.aborted)return;
      for(const [key,title] of [['outgoing','本文引用的文档'],['references','引用本文的文档']]){
        const group=document.createElement('div');group.append(element('h3',title));
        const links=result[key] || [];
        if(!links.length)group.append(element('p','暂无引用'));
        for(const file of links){
          const link=element('a',file.file_name);link.target='_blank';link.rel='noopener';
          const url=new URL('/',location.origin);
          url.searchParams.set('documentProject',String(file.project_id || projectID));url.searchParams.set('document',String(file.id));url.searchParams.set('openFile','1');
          link.href=url.href;group.append(link);
        }
        section.append(group);
      }
    }catch(error){if(section.isConnected && !context.signal.aborted)section.append(element('p',error.message||'引用列表加载失败'),control('重试',refreshReferences));}
    finally{section.removeAttribute('aria-busy');}
  }
  function toggleDisplay(id){
    display[id]=!display[id];try{localStorage.setItem(displayKey,JSON.stringify(display));}catch{}
    if(id==='authors')dialog.classList.toggle('word-show-authors',display.authors);else void refreshReferences();
  }
  dialog.classList.toggle('word-show-authors',Boolean(display.authors));
  let language='en';
  const languageTitle=()=>documentLanguages.find(([id])=>id===language)[1];
  async function translate(target=language,blockId) {
    const {openWordTranslation}=await import('./document-word-translation.js?v=2');
    if(context.signal.aborted || dialog.querySelector('[data-office-stage]').inert)return;
    language=target;openWordTranslation(context,language,next=>{language=next;},blockId);
  }
  const submenus=new Map([
    ['width',()=>[[null,'为当前窗口选择合适页宽'],...widths.map(([id,title])=>['width-'+id,title,id===width])]],
    ['download',()=>[['docx','Word'],['pdf','PDF'],['md','Markdown']]],
    ['translateEnglish',()=>documentLanguages.map(([id,title])=>['word-lang-'+id,title])],
    ['widgets',()=>[...widgets.filter(([id])=>!hiddenWidgets.has(id)),['widgetCatalog','更多小组件'],['manageWidgets','管理小组件']]],
    ['other',()=>[['references','显示引用列表',Boolean(display.references),'switch'],['authors','在段落前显示作者',Boolean(display.authors),'switch'],['report','举报']]]
  ]);
  const commands={
    presentation:()=>present(context), search:context.find, print:()=>printDocument(context),
    widgetCatalog:()=>context.controller().openWidgets(),quickTranslate:()=>translate(),translateEnglish:()=>translate(),
    batchFormat:()=>formatBlocks(context,false),typeset:()=>formatBlocks(context,true),glossary:()=>openGlossary(context),
    manageWidgets:()=>manageWidgets(context,hiddenWidgets,()=>{try{localStorage.setItem(widgetKey,JSON.stringify([...hiddenWidgets]));}catch{}}),
    mentions:()=>activity(context,'mentions'),comments:()=>activity(context,'comments'),
    references:()=>toggleDisplay('references'),authors:()=>toggleDisplay('authors')
  };
  async function downloadAs(type) {
    const {renderWordDownload}=await import('./document-word-download.js?v=1');
    context.signal.throwIfAborted();
    const file=await renderWordDownload(dialog,readingCopy(dialog,context.fileName),type,context.signal);
    if(!context.signal.aborted && !dialog.querySelector('[data-office-more]').disabled)
      await context.download(file,context.fileName().replace(/\.docx$/i,'')+'.'+type);
  }
  commands.pdf=()=>downloadAs('pdf');
  commands.md=()=>downloadAs('md');
  return {groups,submenus,translateBlock:id=>translate(language,id),ready:refreshReferences,primary:id=>id==='translateEnglish',label:id=>id==='translateEnglish'?'翻译为'+languageTitle():null,reason:()=>'',
    disabled:id=>['widgetCatalog','typeset','batchFormat'].includes(id)&&!context.canWrite(),handles:id=>id.startsWith('width-')||id.startsWith('word-lang-')||Object.hasOwn(commands,id),
    run(id){
      if(id.startsWith('width-')){width=id.slice(6);dialog.dataset.wordWidth=width;try{localStorage.setItem(key,width);}catch{}return;}
      if(id.startsWith('word-lang-'))return translate(id.slice(10));
      return commands[id]();
    }};
}
