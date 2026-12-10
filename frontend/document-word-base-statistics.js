export const statistics = [
  ['none','不展示'],['count','记录总数'],['empty','未填写'],['filled','已填写'],['distinct','唯一值'],
  ['emptyRate','未填写占比'],['filledRate','已填写占比'],['distinctRate','唯一值占比'],
];
const labels = new Map(statistics);
const statuses = ['未开始','进行中','已完成','未分组'];
const fieldID = value => typeof value==='string' && /^[\w-]{1,80}$/.test(value);

export function tableSettings(raw = {}) {
  const options={};
  if(raw.stats && typeof raw.stats==='object'){
    const stats=Object.entries(raw.stats).filter(([id,value])=>fieldID(id) && labels.has(value)).slice(0,104);
    if(stats.length)options.stats=Object.fromEntries(stats);
  }
  if(Array.isArray(raw.hidden))options.hidden=[...new Set(raw.hidden.filter(id=>fieldID(id) && id!=='title'))].slice(0,103);
  if(statuses.includes(raw.filter))options.filter=raw.filter;
  if(['asc','desc'].includes(raw.sort))options.sort=raw.sort;
  if(fieldID(raw.group))options.group=raw.group;
  if([48,64].includes(raw.height))options.height=raw.height;
  if(raw.grid===false)options.grid=false;
  return options;
}

export function tableRows(source,settings,valueOf,fields){
  const rows=settings.filter?source.rows.filter(row=>(row.status || '未分组')===settings.filter):[...source.rows];
  const group=fields.some(([key])=>key===settings.group)?settings.group:'';
  const compare=(a,b)=>a.localeCompare(b,'zh-CN',{numeric:true});
  if(group || settings.sort)rows.sort((a,b)=>{
    const byGroup=group && compare(valueOf(a,group),valueOf(b,group));
    return byGroup || (settings.sort?compare(a.title,b.title)*(settings.sort==='desc'?-1:1):0);
  });
  return {rows,group};
}

export function fieldStatistic(rows,field,valueOf,stat) {
  if(stat==='none')return '';
  if(stat==='count')return rows.length+' 条记录';
  const values=rows.map(row=>String(valueOf(row,field))).filter(value=>value.trim()!=='');
  const metric=stat.replace('Rate','');
  const counts={empty:rows.length-values.length,filled:values.length,distinct:new Set(values).size};
  const count=counts[metric];
  const value=stat.endsWith('Rate')?Number((rows.length ? count/rows.length*100 : 0).toFixed(2))+'%':String(count);
  return labels.get(stat)+' '+value;
}

export function statsMenu(button,current,choose) {
  const menu=document.createElement('div');
  menu.className='base-stats-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','统计方式');
  menu.popover='auto';button.closest('[data-word-base]').append(menu);
  let restore=false;
  for(const [value,caption] of statistics){
    const item=document.createElement('button');item.type='button';item.textContent=caption;
    item.setAttribute('role','menuitemradio');item.setAttribute('aria-checked',String(value===current));
    item.onclick=()=>{menu.hidePopover();choose(value);};
    menu.append(item);
  }
  menu.onkeydown=event=>{
    if(event.key==='Escape'){restore=true;return;}
    const items=[...menu.children],index=items.indexOf(document.activeElement);
    if(['ArrowUp','ArrowDown','Home','End'].includes(event.key)){
      event.preventDefault();
      const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:items.length-1))%items.length;
      items[next].focus();
    }
  };
  menu.addEventListener('toggle',event=>{
    if(event.newState!=='closed')return;
    menu.remove();button.setAttribute('aria-expanded','false');if(restore && button.isConnected)button.focus();
  });
  menu.showPopover();button.setAttribute('aria-expanded','true');
  const rect=button.getBoundingClientRect(),height=menu.offsetHeight;
  menu.style.left=Math.max(4,Math.min(rect.left,innerWidth-menu.offsetWidth-4))+'px';
  menu.style.top=Math.max(4,rect.bottom+height+4<=innerHeight?rect.bottom+3:rect.top-height-3)+'px';
  menu.querySelector('[aria-checked=true]').focus({preventScroll:true});
}
