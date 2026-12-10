const selector='span[data-word-button="follow"]';

export function mountWordSubscriptions({page,requestState,signal,report}) {
  let subscribed, loading, saving=false;
  function paint() {
    for(const host of page.querySelectorAll(selector)){
      const content=host.shadowRoot || host.attachShadow({mode:'open'});
      content.textContent=subscribed?'已关注文档更新':'关注文档更新';
      host.setAttribute('aria-label',content.textContent);
      host.setAttribute('aria-pressed',String(subscribed===true));
    }
  }
  async function read(force=false) {
    if(loading)return loading;
    if(!requestState || subscribed!==undefined && !force)return;
    if(!loading)loading=requestState().then(result=>{subscribed=result.subscribed;}).finally(()=>{loading=null;});
    await loading;
  }
  async function activate(event) {
    const host=event.target.closest?.(selector);
    if(!host || (event.type==='keydown' && !['Enter',' '].includes(event.key)))return;
    event.preventDefault();
    if(saving)return;
    if(!requestState){report('请在项目文档中关注更新');return;}
    saving=true;
    try {
      await read();
      if(signal.aborted)return;
      const result=await requestState(!subscribed);
      if(signal.aborted)return;
      subscribed=result.subscribed;paint();report(subscribed?'已关注，文档更新会显示在消息中心':'已取消关注');
    }catch(error){if(!signal.aborted)report(error.message || '关注状态更新失败，请重试');}
    finally {saving=false;}
  }
  function refresh() {
    if(!page.querySelector(selector))return;
    paint();
    if(requestState && subscribed===undefined && !loading)read().then(()=>{if(!signal.aborted)paint();}).catch(()=>{});
  }
  const refreshVisible=()=>{
    if(document.hidden || saving || !page.querySelector(selector))return;
    read(true).then(()=>{if(!signal.aborted)paint();}).catch(()=>{});
  };
  const observer=new MutationObserver(records=>{
    if(records.some(record=>[...record.addedNodes].some(n=>n.nodeType===1 && (n.matches(selector)||n.querySelector(selector)))))refresh();
  });
  observer.observe(page,{childList:true,subtree:true});
  signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  page.addEventListener('click',activate,{signal});page.addEventListener('keydown',activate,{signal});
  window.addEventListener('focus',refreshVisible,{signal});
  document.addEventListener('visibilitychange',refreshVisible,{signal});
  refresh();
}
