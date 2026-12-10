function findScrollContainer(node) {
  let cur = node;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const overflowY = typeof getComputedStyle === 'function' ? getComputedStyle(cur).overflowY : '';
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

export function mountProjectActivityHistory(root, {getContext, readPage, renderTimeline, bindLinks, cleanup = () => {}}) {
  root.innerHTML = '<div data-history-content></div><div class="project-activity-sentinel" data-history-sentinel aria-hidden="true"></div><div class="project-activity-error" data-history-failure hidden><span data-history-error role="status"></span><button type="button" class="ghost-button" data-history-retry>重试</button></div>';
  const content=root.querySelector('[data-history-content]'), sentinel=root.querySelector('[data-history-sentinel]'), failure=root.querySelector('[data-history-failure]'), error=root.querySelector('[data-history-error]');
  let key, rows=[], references={}, next=0, hasMore=true, loaded=false, busy=false, revision=0, updated=0, destroyed=false;
  let readingOlder=false, refreshPending=false, retryHead=false;
  const scrollRoot = findScrollContainer(root);
  const observer=new IntersectionObserver(entries=>{
    if(entries.some(entry=>entry.isIntersecting)&&!busy&&hasMore&&!error.textContent&&!destroyed)void load();
  },{root: scrollRoot, rootMargin:'0px 0px 240px 0px'});
  const onScroll = () => {
    if (!loaded || busy || !hasMore || error.textContent || destroyed) return;
    if (scrollRoot) {
      if (scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 240) void load();
    } else if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 240) {
      void load();
    }
  };
  const scrollTarget = scrollRoot || window;
  scrollTarget.addEventListener('scroll', onScroll, { passive: true });
  function controls() {
    content.setAttribute('aria-busy',String(busy));
    failure.hidden=!error.textContent;
    observer.disconnect();
    if(loaded&&hasMore&&!busy&&!error.textContent&&!destroyed)observer.observe(sentinel);
  }
  function redraw() {
    if (!loaded || destroyed || key !== getContext().key) return;
    cleanup(content);
    content.innerHTML=rows.length?renderTimeline(rows,references):'<p class="instrument-empty">暂无项目动态</p>';
    bindLinks(content);
  }
  async function load(reset=false, refreshHead=false) {
    const context=getContext();
    if(!context.valid||destroyed)return;
    if(key!==context.key)reset=true;
    if(busy&&!reset)return;
    const request=++revision;
    key=context.key;
    if(reset){cleanup(content);rows=[];references={};next=0;loaded=false;hasMore=true;content.innerHTML='';}
    readingOlder=loaded&&!refreshHead;
    refreshPending=false;
    retryHead=refreshHead;
    busy=true;error.textContent='';controls();
    try {
      const page=await readPage({before_id:refreshHead?'':next||''},context);
      if(request!==revision||getContext().key!==key)return;
      const incoming=page.activity_logs||[];
      // History is newest first. Keep loaded older pages only when the new
      // first page overlaps them, otherwise continue from the new cursor.
      const lastID=incoming.at(-1)?.id;
      const overlap=refreshHead && page.has_more ? rows.findIndex(row=>row.id===lastID) : -1;
      if(refreshHead) rows=[...incoming,...(overlap>=0?rows.slice(overlap+1):[])];
      else {
        const ids=new Set(rows.map(row=>Number(row.id)));
        rows.push(...incoming.filter(row=>!ids.has(Number(row.id))));
      }
      for(const [name,values] of Object.entries(page.references||{})) {
        const merged=new Map((references[name]||[]).map(value=>[Number(value.id),value]));
        for(const value of values)merged.set(Number(value.id),value);
        references[name]=[...merged.values()];
      }
      if(overlap<0){next=page.next_cursor||0;hasMore=page.has_more===true;}
      loaded=true;updated=Date.now();
      redraw();
    } catch(failure) {
      if(request!==revision||getContext().key!==key)return;
      error.textContent=`读取失败：${failure.message||'请重试'}`;
    } finally {if(request===revision){busy=false;controls();if(refreshPending&&!error.textContent)void load(false,true);}}
  }
  root.querySelector('[data-history-retry]').onclick=()=>void load(false,retryHead);
  return {ensure(refresh=false){
    if(destroyed)return;
    const context=getContext();
    if(!context.valid){cleanup(content);revision++;key=context.key;rows=[];busy=false;loaded=false;content.innerHTML='';error.textContent='';controls();return;}
    if(key!==context.key)void load(true);
    else if(refresh&&busy&&readingOlder)refreshPending=true;
    else if(refresh&&!busy)void load(false,true);
    else if(!busy&&!loaded&&!error.textContent)void load();
    else if(!busy&&loaded&&Date.now()-updated>60000)void load(false,true);
    else controls();
  },redraw,destroy(){cleanup(content);destroyed=true;revision++;observer.disconnect();scrollTarget.removeEventListener('scroll', onScroll);}};
}
