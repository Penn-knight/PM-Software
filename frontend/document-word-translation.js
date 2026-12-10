import {translateDocumentTexts} from './document-sheet-translation.js?v=3';
import {documentLanguages} from './document-translation-languages.js?v=1';

export function openWordTranslation(context,language,onLanguage,blockId) {
  const workspace=context.dialog.querySelector('.word-workspace'),page=workspace.querySelector('.word-page');
  const previous=workspace.querySelector('.word-translation');
  if(previous)previous.querySelector('[data-close]').click();
  const pane=document.createElement('aside');
  pane.className='word-translation';pane.setAttribute('aria-label','翻译校验助手');
  pane.innerHTML='<header><button type="button" data-insert disabled>插入全部译文</button><select aria-label="翻译目标语言"></select><button type="button" data-close>退出</button></header><h3>翻译校验助手</h3><p data-summary></p><section aria-live="polite"></section>';
  const insert=pane.querySelector('[data-insert]'),select=pane.querySelector('select'),list=pane.querySelector('section'),summary=pane.querySelector('[data-summary]');
  if(blockId)insert.textContent='插入译文';
  for(const [id,title] of documentLanguages)select.append(new Option(title,id));
  select.value=language;workspace.querySelector('.word-body').append(pane);
  const cache=new Map(),overrides=new Map();
  let request,timer,rows=[],closed=false,confirmed=false;
  function setSummary(count){summary.textContent=count+' 处翻译可能不准确，建议人工校验。如修改原文，系统将自动重新翻译。';}
  function refreshAccess(){insert.disabled=!context.canWrite() || !rows.some(row=>row.translated?.trim()&&row.translated!==row.source);}
  const modeObserver=new MutationObserver(refreshAccess);
  const mode=context.dialog.querySelector('[data-office-mode]');if(mode)modeObserver.observe(mode,{attributes:true});
  const observer=new MutationObserver(schedule);
  observer.observe(page,{subtree:true,childList:true,characterData:true});
  function close(){
    if(closed)return;closed=true;clearTimeout(timer);request?.abort();observer.disconnect();modeObserver.disconnect();
    context.signal.removeEventListener('abort',close);pane.remove();
  }
  pane.querySelector('[data-close]').onclick=close;
  context.signal.addEventListener('abort',close,{once:true});
  insert.onclick=()=>{
    if(context.canWrite() && context.controller().insertTranslations(rows)){close();}
    else schedule();
  };
  select.onchange=()=>{language=select.value;onLanguage(language);cache.clear();overrides.clear();void refresh();};
  function schedule(){insert.disabled=true;request?.abort();clearTimeout(timer);timer=setTimeout(refresh,450);}
  async function refresh(){
    request?.abort();request=new AbortController();const {signal}=request;
    rows=[];insert.disabled=true;setSummary(0);
    const sources=[...page.children].filter(block=>(!blockId || block.dataset.blockId===blockId) && !block.matches('pre,[contenteditable=false]')).map(block=>({id:block.dataset.blockId,source:block.innerText.trim()})).filter(row=>/\p{L}/u.test(row.source));
    if(!sources.length){list.textContent='暂无可校验的翻译内容';return;}
    const missing=[...new Set(sources.map(r=>r.source))].filter(s=>!cache.has(s));
    try{
      if(missing.length){
        list.textContent='正在翻译文档…';
        const result=await translateDocumentTexts(missing,language,{...context,word:true,blockId,
          translationApproved:()=>confirmed,approveTranslation:()=>{confirmed=true;}},signal);
        if(signal.aborted||closed)return;
        if(!result){list.textContent='已取消翻译';return;}
        for(const [source,target] of result)cache.set(source,target);
      }
      rows=sources.map(row=>({...row,translated:overrides.get(row.id+'\n'+row.source)??cache.get(row.source)}));
      list.replaceChildren();
      for(const row of rows){
        const block=document.createElement('article'),source=document.createElement('p'),field=document.createElement('textarea');
        source.textContent=row.source;field.value=row.translated;field.setAttribute('aria-label','译文');
        field.oninput=()=>{row.translated=field.value;overrides.set(row.id+'\n'+row.source,field.value);refreshAccess();};
        block.append(source,field);list.append(block);
      }
      refreshAccess();
    }catch(error){if(!signal.aborted && !closed)list.textContent=error.message || '翻译失败，请重试';}
  }
  void refresh();
}
