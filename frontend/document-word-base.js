import {tableSettings,tableRows,fieldStatistic,statsMenu} from './document-word-base-statistics.js?v=1';

export const baseEntries = ['表格','看板','甘特图','画册','关联已有多维表格'];
const views = baseEntries.slice(0,4);
const statuses = ['未开始','进行中','已完成'];
const builtInFields = [['title','文本'],['status','单选'],['start','开始日期'],['end','结束日期']];
const deleteRecord = Symbol('delete record');
const uid = () => globalThis.crypto?.randomUUID?.() || 'base-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const text = (v,limit=200) => typeof v === 'string' ? v.slice(0,limit) : '';
const identifier = v => typeof v === 'string' && /^[\w-]{1,80}$/.test(v);
function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(value+'T') ? value : '';
}
function node(tag, label) {
  const item = document.createElement(tag);
  if (label != null) item.textContent = label;
  return item;
}
function action(label, command) {
  const item = node('button',label);
  item.type='button'; item.dataset.baseAction=command;
  return item;
}
function linkURL(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password ||
        !/(^|\.)(feishu\.cn|larksuite\.com)$/.test(url.hostname) ||
        !/^\/(base|wiki)\/[a-z\d]+\/?$/i.test(url.pathname)) return '';
    return url.href;
  } catch { return ''; }
}
function emptyRecord() {
  return {id:uid(),title:'',status:'',start:'',end:'',values:{}};
}
function normalize(raw) {
  if (!raw || !views.includes(raw.view)) return null;
  const settings=raw.gallery?{gallery:{
    filter:[...statuses,'未分组'].includes(raw.gallery.filter)?raw.gallery.filter:'',
    sort:['asc','desc'].includes(raw.gallery.sort)?raw.gallery.sort:'',
    hideCover:raw.gallery.hideCover===true,showStatus:raw.gallery.showStatus===true,
  }}:{};
  if(raw.table && typeof raw.table==='object')settings.table=tableSettings(raw.table);
  if (raw.link) {
    if (!identifier(raw.link) && !linkURL(raw.link)) return null;
    return {view:raw.view,link:raw.link,title:text(raw.title) || '多维表格',...settings};
  }
  if (!Array.isArray(raw.fields) || !Array.isArray(raw.rows) || raw.fields.length>100 || raw.rows.length>5000) return null;
  const fields=[], rows=[], names=new Set(), ids=new Set();
  for (const field of raw.fields) {
    if (!identifier(field?.id) || builtInFields.some(([key])=>key===field.id) || names.has(field.id)) return null;
    names.add(field.id);fields.push({id:field.id,name:text(field.name,80) || '文本'});
  }
  for (const row of raw.rows) {
    if (!identifier(row?.id) || ids.has(row.id)) return null;
    ids.add(row.id);
    const values={};
    for (const {id} of fields) values[id]=text(row.values?.[id],2000);
    rows.push({id:row.id,title:text(row.title,2000),status:statuses.includes(row.status)?row.status:'',
      start:dateValue(row.start),end:dateValue(row.end),values});
  }
  return {view:raw.view,title:text(raw.title) || '多维表格',fields,rows,...(raw.schema===2?{schema:2}:{}),...settings};
}
function read(block) {
  if (!block?.matches('div[data-word-base]') || block.dataset.wordBase.length>2*1024*1024) return null;
  try { return normalize(JSON.parse(block.dataset.wordBase)); } catch { return null; }
}
function cellValue(row,key) { return row.values[key] ?? row[key] ?? ''; }
function formatDate(value) { return value ? value.slice(5).replace('-','/') : ''; }
function editRecord(row) {
  const button = action(row.title || '未命名记录','edit');
  button.dataset.rowId=row.id;return button;
}
function tableFields(source) {
  const custom=source.fields.map(({id,name})=>[id,name]);
  if(source.schema!==2)return [...builtInFields,...custom];
  return [builtInFields[0],...custom.filter(([key])=>key==='text2'),builtInFields[1],...custom.filter(([key])=>key!=='text2')];
}
function mark(name) {
  const paths={
    表格:'M2 2.5h12v11H2z M2 6h12 M6 6v7.5',看板:'M2 2.5h12v3H2z M3 6v7h2V6 M7 6v5h2V6 M11 6v3h2V6',
    甘特图:'M1 3h9v2H1z M5 7h9v2H5z M3 11h5v2H3z',画册:'M2 3h5v4H2z M9 3h5v4H9z M2 9h5v4H2z M9 9h5v4H9z',
    文本:'m1 12 3-8 3 8 M2 9h4 M9 5h6 M9 8h6 M9 11h4',
    单选:'M14 8a6 6 0 1 1-12 0 6 6 0 1 1 12 0z m-8-1 2 2 2-2',锁:'M4 7h8v6H4z M6 7V5a2 2 0 0 1 4 0v2',
    设置:'m6 2 1-1h2l1 2 2 .5 1.5 2-1 2 .5 2.5-1.5 2-2.5-.1-2 1.1-2-1.5-2-.5-1-2 .8-2-.4-2L4 3.5z M10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    筛选:'M2 3h12L9 8v5l-2-1V8z',排序:'M4 13V3m-2 2 2-2 2 2 M9 4h5 M9 8h4 M9 12h2',
    打开:'M9 2h5v5 M14 2 7 9 M6 3H2v11h11v-4',
    字段设置:'M2 3h12v10H2z M7 3v10 M10 3v10',
    分组:'M2 2h4v4H2z M2 10h4v4H2z M8 4h6 M8 12h6',
    行高:'M2 2h12 M2 14h12 M8 4v8 m-2-6 2-2 2 2 m-4 4 2 2 2-2',
    批注:'M2 2h12v9H8l-4 3v-3H2z M5 5h6 M5 8h4',
  };
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('aria-hidden','true');svg.setAttribute('viewBox','0 0 16 16');svg.classList.add('base-icon');
  path.setAttribute('d',paths[name]);svg.append(path);return svg;
}
function checkbox(label,command) {
  const box=action('',command);
  box.setAttribute('role','checkbox');box.setAttribute('aria-checked','false');box.setAttribute('aria-label',label);
  return box;
}
const tablePreview=new WeakMap();
function drawTable(header,body,footer,source,settings) {
  const tools=node('div');tools.className='base-gallery-tools base-table-tools';header.append(tools);
  const allFields=tableFields(source),fields=allFields.filter(([key])=>!settings.hidden?.includes(key));
  function choices(label,key,values,current){
    const group=node('details'),summary=node('summary'),menu=node('div');
    summary.setAttribute('aria-label',label);summary.title=label;summary.append(mark(label));
    for(const [value,caption] of values){
      const option=action(caption,'table-option');option.dataset.key=key;option.dataset.value=value;
      const selected=key==='visibility'?!settings.hidden?.includes(value):String(value)===String(current);
      option.setAttribute('aria-pressed',String(selected));menu.append(option);
    }
    group.append(summary,menu);tools.append(group);
  }
  choices('设置','grid',[[true,'显示网格线'],[false,'隐藏网格线']],settings.grid!==false);
  choices('字段设置','visibility',allFields.filter(([id])=>id!=='title'),null);
  choices('筛选','filter',[['','全部记录'],...[...statuses,'未分组'].map(status=>[status,status])],settings.filter || '');
  choices('分组','group',[['','不分组'],...allFields],settings.group || '');
  choices('排序','sort',[['','默认顺序'],['asc','标题升序'],['desc','标题降序']],settings.sort || '');
  choices('行高','height',[[32,'标准'],[48,'中等'],[64,'高']],settings.height || 32);
  for(const [name,command] of [['批注','table-comment'],['打开','gallery-open']]){
    const control=action('',command);control.title=name;control.setAttribute('aria-label',name==='打开'?'展开表格':name);
    control.append(mark(name));tools.append(control);
  }
  const table=node('table'),columns=node('colgroup');table.append(columns);
  const head=table.createTHead().insertRow(),tbody=table.createTBody();
  const select=node('th'), widths=[59,...fields.map(([key])=>key==='title'?256:180),145];
  const stats=node('div');stats.className='base-statistics';footer.className='base-table-footer';footer.append(stats);
  stats.style.gridTemplateColumns=widths.map(width=>width+'fr').join(' ');
  for(const width of widths){
    const col=node('col');
    col.style.width=(width/(59+256+(fields.length-1)*180+145)*100)+'%';columns.append(col);
  }
  table.style.minWidth=stats.style.minWidth=(fields.length*110+100)+'px';
  table.style.setProperty('--base-row-height',(settings.height || 32)+'px');
  table.classList.toggle('base-hide-grid',settings.grid===false);
  select.append(checkbox('选择全部记录','select-all'));head.append(select);
  for (const [key,name] of fields) {
    const th=node('th'),label=node('span');
    if(key==='title')label.append(mark('锁'));
    label.append(mark(key==='status'?'单选':'文本'),name);th.append(label);head.append(th);
  }
  const addField=node('th'), plus=action('＋','field');plus.setAttribute('aria-label','添加字段');plus.title='添加字段';
  addField.append(plus);head.append(addField);
  const {rows,group}=tableRows(source,settings,cellValue,allFields);
  let lastGroup;
  for (const [index,row] of rows.entries()) {
    if(group && cellValue(row,group)!==lastGroup){
      lastGroup=cellValue(row,group);
      const caption=tbody.insertRow().insertCell();caption.colSpan=fields.length+2;caption.className='base-table-group';caption.textContent=lastGroup || '未填写';
    }
    const tr=tbody.insertRow(), open=action(String(index+1),'edit');
    open.dataset.rowId=row.id;
    open.setAttribute('aria-label','打开第 '+(index+1)+' 条记录');
    const box=checkbox('选择第 '+(index+1)+' 条记录','select-row');box.dataset.rowId=row.id;
    tr.insertCell().append(box,open);
    for (const [key] of fields) {
      const cell = tr.insertCell();cell.textContent=cellValue(row,key);
      cell.dataset.rowId = row.id;cell.dataset.fieldId = key;
      cell.tabIndex = 0;
    }
    tr.insertCell();
  }
  const addCell=table.createTFoot().insertRow().insertCell(),add=action('＋','append');
  add.setAttribute('aria-label','添加记录');add.title='添加记录';
  addCell.colSpan=fields.length+2;addCell.append(add);
  body.append(table);
  stats.append(node('span'));
  for(const [id,name] of fields){
    const stat=settings.stats?.[id] || (id==='title'?'count':'none'),button=action('','table-stats');
    button.dataset.column=id;button.dataset.stat=stat;
    button.className='base-statistic';button.setAttribute('aria-label',name+'列统计');button.title=name+'列统计';
    button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
    const value=node('span',fieldStatistic(rows,id,cellValue,stat));
    if(id==='title'){value.className='base-record-count';value.dataset.summary=value.textContent;}
    button.append(value);stats.append(button);
  }
  stats.append(node('span'));
  body.onscroll=()=>{footer.scrollLeft=body.scrollLeft;};
}
function drawBoard(body, source) {
  const groups = [...statuses,...(source.rows.some(row=>!row.status)?['']:[])];
  for (const group of groups) {
    const bucket = node('section');
    const matches = source.rows.filter(row=>group===row.status);
      bucket.dataset.baseGroup = group;
      const head=node('div'),name=group || '未分组';head.className='base-board-head';
      const more=node('details'),summary=node('summary','…'),options=node('div'),toggle=action('收起分组','fold-group');
      summary.setAttribute('aria-label',name+'分组选项');options.append(toggle);more.append(summary,options);
      const plus=action('＋','add');plus.setAttribute('aria-label','在'+name+'添加记录');
      head.append(node('strong',name),node('small',String(matches.length)),more,plus);bucket.append(head);
    for (const row of matches) {
      const btn=editRecord(row);
      btn.draggable=true;
      const subtitle = [formatDate(row.start),formatDate(row.end)].filter(Boolean).join(' · ');
      if (subtitle) btn.append(node('small',subtitle));
      bucket.append(btn);
    }
    const bottomAdd=action('＋','add');bottomAdd.className='base-board-add';bottomAdd.setAttribute('aria-label','在'+(group || '未分组')+'末尾添加记录');
    bucket.append(bottomAdd);
    body.append(bucket);
  }
}
const galleryPreview=new WeakMap();
function drawGallery(header,body,source,settings) {
  const options=node('div');options.className='base-gallery-tools';header.append(options);
  function menu(label,items){
    const group=node('details'),summary=node('summary'),content=node('div');
    summary.setAttribute('aria-label',label);summary.title=label;summary.append(mark(label));
    for(const [caption,key,value,selected] of items){
      const choice=action(caption,'gallery-option');choice.dataset.key=key;choice.dataset.value=value;
      choice.setAttribute('aria-pressed',String(selected));content.append(choice);
    }
    group.append(summary,content);options.append(group);
  }
  menu('设置',[[settings.hideCover?'显示封面':'隐藏封面','hideCover',String(!settings.hideCover),!settings.hideCover],
    [settings.showStatus?'隐藏单选字段':'显示单选字段','showStatus',String(!settings.showStatus),!!settings.showStatus]]);
  menu('筛选',['',...statuses,'未分组'].map(group=>[group||'全部记录','filter',group,(settings.filter||'')===group]));
  menu('排序',[['','默认顺序'],['asc','标题升序'],['desc','标题降序']].map(([value,caption])=>[caption,'sort',value,(settings.sort||'')===value]));
  const open=action('','gallery-open');open.setAttribute('aria-label','打开画册');open.title='打开画册';open.append(mark('打开'));options.append(open);
  const rows=settings.filter?source.rows.filter(row=>(row.status || '未分组')===settings.filter):[...source.rows];
  if(settings.sort)rows.sort((a,b)=>a.title.localeCompare(b.title,'zh-CN',{numeric:true})*(settings.sort==='asc'?1:-1));
  for(const row of rows){
    const card=action('','edit');card.className='base-gallery-card';card.dataset.rowId=row.id;
    if(!settings.hideCover){const cover=node('span');cover.className='base-gallery-cover';card.append(cover);}
    card.append(node('strong',row.title || '未命名记录'));
    if(settings.showStatus)card.append(node('small',row.status || '未分组'));
    body.append(card);
  }
}
const day=86400000;
const isoDay=time=>new Date(time).toISOString().slice(0,10);
function todayUTC() {
  const date=new Date();return Date.UTC(date.getFullYear(),date.getMonth(),date.getDate());
}
function monday(timestamp) {return timestamp-((new Date(timestamp).getUTCDay()+6)%7)*day;}
function drawGantt(body,source,block) {
  const zoom=block.dataset.ganttZoom || '月',today=todayUTC();
  const dates=source.rows.flatMap(row=>[row.start,row.end]).filter(Boolean).map(Date.parse);
  const pivot=block.dataset.ganttPivot?Date.parse(block.dataset.ganttPivot):(dates.length?Math.min(...dates):today);
  const pivotDate=new Date(pivot),isYear=zoom==='年',isQuarter=zoom==='季';
  const min=isYear?Date.UTC(pivotDate.getUTCFullYear(),0,1):monday(pivot);
  const span=isYear?Date.UTC(pivotDate.getUTCFullYear()+1,0,1)-min:(isQuarter?91:zoom==='周'?7:13)*day;
  const max=min+span;
  body.dataset.from=isoDay(min);body.dataset.to=isoDay(max-day);
  body.classList.toggle('base-names-collapsed',block.dataset.ganttCollapsed==='true');
  const controls=node('div');controls.className='base-gantt-controls';
  for(const unit of ['周','月','季','年']){
    const control=action(unit,'gantt-zoom');control.dataset.zoom=unit;control.setAttribute('aria-pressed',String(unit===zoom));controls.append(control);
  }
  const ganttChevron = dir => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.65');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', dir === 'prev' ? 'M10.25 3.75 5.75 8l4.5 4.25' : 'M5.75 3.75 10.25 8l-4.5 4.25');
    svg.appendChild(path);
    return svg;
  };
  const todayCtrl = action('今天', 'gantt-today');
  todayCtrl.setAttribute('aria-label', '定位到今天');
  controls.append(todayCtrl);
  for(const [dir,cmd,title] of [['prev','gantt-prev','上一时间段'],['next','gantt-next','下一时间段']]){
    const control=action('',cmd);control.className='base-gantt-icon-btn';control.append(ganttChevron(dir));control.setAttribute('aria-label',title);controls.append(control);
  }
  body.append(controls);
  const head=node('div');head.className='base-gantt-head';
  const toggle=action('','gantt-names');
  toggle.className='base-gantt-icon-btn';
  toggle.append(ganttChevron(block.dataset.ganttCollapsed==='true'?'next':'prev'));
  toggle.setAttribute('aria-label',block.dataset.ganttCollapsed==='true'?'展开任务名':'收起任务名');
  const label=node('div');label.className='base-gantt-name';label.append(node('span','任务名'),toggle);
  const axisHead=node('div'),months=node('div'),ticks=node('div'),backdrop=node('div');
  axisHead.className='base-gantt-axis-head';months.className='base-gantt-months';ticks.className='base-gantt-ticks';backdrop.className='base-gantt-grid';
  let monthLabel,lastMonth;
  for(let t=min;t<max;){
    const date=new Date(t),year=date.getUTCFullYear(),month=date.getUTCMonth(),dateNum=date.getUTCDate();
    const next=isYear?Date.UTC(year,month+1,1):Math.min(max,t+(isQuarter?7:1)*day);
    const key=isYear?String(year):year+'年'+(month+1)+'月';
    if(key!==lastMonth){monthLabel=node('span',key);months.append(monthLabel);lastMonth=key;}
    monthLabel.style.flexGrow=String(Number(monthLabel.style.flexGrow || 0)+(next-t)/day);
    const tick=node('span',String(isYear?month+1:dateNum)+(isYear?'月':'')),stripe=node('i');
    tick.style.flexGrow=stripe.style.flexGrow=String((next-t)/day);
    if(!isYear && !isQuarter && [0,6].includes(date.getUTCDay())){tick.className='base-weekend';stripe.className='base-weekend';}
    ticks.append(tick);backdrop.append(stripe);t=next;
  }
  if(today>=min && today<max && block.dataset.ganttToday!=='false'){
    const mark=node('i');mark.className='base-today';mark.style.left=(100*(today-min)/span)+'%';backdrop.append(mark);
  }
  axisHead.append(months,ticks);head.append(label,axisHead);body.append(head);
  for (const [index,row] of source.rows.entries()) {
    const line=node('div');line.className='base-timeline-row';
    const name=action('','edit');name.dataset.rowId=row.id;
    name.setAttribute('aria-label','打开记录 '+(row.title || '未命名记录'));
    name.append(node('small',String(index+1)),node('span',row.title));
    line.append(name);
    const axis=node('div');axis.className='base-axis';axis.append(backdrop.cloneNode(true));
    if (row.start || row.end) {
      const start=Math.max(min,Date.parse(row.start||row.end)),end=Math.min(max-day,Date.parse(row.end||row.start));
      if(end>=start){
      const bar=action(row.title || '未命名记录','edit');bar.dataset.rowId=row.id;
      bar.style.left=(100*(start-min)/span)+'%';
      bar.style.width=(100*(end-start+day)/span)+'%';bar.title=[row.start,row.end].filter(Boolean).join(' – ');
      axis.append(bar);
      }
    }
    line.append(axis);body.append(line);
  }
  const add=action('＋','append');add.setAttribute('aria-label','添加记录');add.className='base-gantt-add';body.append(add);
}
function paint(block,model,source=model,view=model.view) {
  block.contentEditable='false';block.dataset.wordBase=JSON.stringify(model);
  const header=node('header');
  block.replaceChildren(header);
  if(!source || source.link)header.append(node('strong',model.title));
  if(model.link && linkURL(model.link)) {
    const a=node('a','打开多维表格');a.href=model.link;a.target='_blank';a.rel='noopener noreferrer';header.append(a);return block;
  }
  if(!source || source.link) {block.append(node('small','关联的数据表不在此文档中'));return block;}
  const picker=node('details'),summary=node('summary'),options=node('div');
  picker.className='base-view-picker';summary.setAttribute('aria-label','切换视图，当前为'+view);
  summary.append(mark(view),view);
  for(const name of views) {const btn=action(name,'view');btn.dataset.view=name;btn.setAttribute('aria-pressed',String(view===name));options.append(btn);}
  options.append(action('重命名数据表','rename'));
  if(view!=='表格')options.append(action('添加字段','field'));
  picker.append(summary,options);header.append(picker);
  if(view==='甘特图'){
    const settings=node('details'),gear=node('summary','⚙'),menu=node('div'),today=action(block.dataset.ganttToday==='false'?'显示今日线':'隐藏今日线','gantt-marker');
    settings.className='base-gantt-settings';gear.setAttribute('aria-label','甘特图设置');menu.append(today);settings.append(gear,menu);header.append(settings);
  }
  if(model.link) header.append(node('small','关联的多维表格'));
  const body=node('div');body.className='base-grid-content';body.dataset.view=view;
  const footer=node('footer');
  if(view==='表格')drawTable(header,body,footer,source,tablePreview.get(block) || model.table || {});
  else if(view==='甘特图')drawGantt(body,source,block);
  else if(view==='画册')drawGallery(header,body,source,galleryPreview.get(block) || model.gallery || {});
  else drawBoard(body,source);
  if(view==='画册'){
    const plus=action('＋ 添加记录','add');plus.setAttribute('aria-label','添加记录');
    footer.className='base-gallery-footer';footer.append(plus);
  }
  block.append(body);
  if(!['看板','甘特图'].includes(view))block.append(footer);
  return block;
}
export function sanitizeBaseBlock(source) {
  const model=read(source);
  if(!model)return null;
  const block=paint(node('div'),model);
  if(identifier(source.dataset.blockId))block.dataset.blockId=source.dataset.blockId;
  return block;
}
export function exportBaseBlocks(root) {
  const blocks=[...root.querySelectorAll('div[data-word-base]')];
  const sources=new Map(blocks.map(el=>[el.dataset.blockId,read(el)]));
  for(const block of blocks){
    const model=read(block);if(!model)continue;
    const source=model.link?sources.get(model.link):model;
    const out=node('div');out.dataset.blockId=block.dataset.blockId || '';
    out.append(node('h3',source?.title || model.title));
    if(source && !source.link){
      const fields=tableFields(source);
      if(source.schema===2)for(const field of builtInFields.slice(2))if(source.rows.some(row=>row[field[0]]))fields.push(field);
      const table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
      for(const [,name] of fields)head.append(node('th',name));
      for(const row of source.rows){
        const tr=body.insertRow();for(const [key] of fields)tr.insertCell().textContent=cellValue(row,key);
      }
      out.append(table);
    }else if(linkURL(model.link)){
      const para=node('p'),a=node('a',model.link);a.href=model.link;para.append(a);out.append(para);
    }
    block.replaceWith(out);
  }
}
function compose(title, signal, build, allowDelete=false) {
  if(signal?.aborted)return Promise.resolve(null);
  return new Promise(resolve=>{
    const dialog=node('dialog');dialog.className='word-base-dialog';dialog.setAttribute('aria-label',title);
    const form=node('form'),head=node('header'),close=action('×','close');
    close.setAttribute('aria-label','关闭');close.onclick=()=>dialog.close();head.append(node('strong',title),close);
    dialog.append(head,form);
    const footer=node('footer'),cancel=action('取消','cancel'),ok=action('确定','save');ok.type='submit';cancel.onclick=close.onclick;
    footer.append(cancel,ok);
    const error=node('small');error.setAttribute('role','alert');
    let result=null;
    if(allowDelete){
      const remove=action('删除记录','delete');
      remove.onclick=()=>{result=deleteRecord;dialog.close();};
      footer.prepend(remove);
    }
    const readInput=build(form);
    form.append(error,footer);
    form.onsubmit=e=>{e.preventDefault();try{const data=readInput();if(data!=null){result=data;dialog.close();}}catch(err){error.textContent=err.message;}};
    const abort=()=>dialog.close();
    signal?.addEventListener('abort',abort,{once:true});
    dialog.addEventListener('close',()=>{signal?.removeEventListener('abort',abort);dialog.remove();resolve(result);},{once:true});
    document.body.append(dialog);dialog.showModal();
  });
}
function input(form,label,type,value='') {
  const tag=node('label'), item=node(type==='select'?'select':'input');
  if(type!=='select'){item.type=type;item.value=value;item.maxLength=2000;}
  tag.append(node('span',label),item);form.append(tag);return item;
}
export async function createBaseBlock(view,{page,signal}) {
  if(!baseEntries.includes(view))return null;
  if(view!=='关联已有多维表格'){
    const rows=Array.from({length:view==='甘特图'?6:3},emptyRecord);
    if(view==='画册')rows.forEach((row,i)=>row.title='卡片 '+(i+1));
    if(view==='看板')rows.forEach((row,i)=>{row.title='任务 '+(i+1);row.status='未开始';});
    if(view==='甘特图')rows.slice(0,3).forEach((row,i)=>{
      const start=todayUTC()+i*2*day;
      row.title='任务 '+(i+1);row.start=isoDay(start);row.end=isoDay(start+3*day);
    });
    return paint(node('div'),{schema:2,view,title:'多维表格',fields:[{id:'text2',name:'文本 2'}],rows});
  }
  const ref = await compose(view,signal,form=>{
    const select=input(form,'本文档的数据表','select');
    select.append(new Option('选择数据表',''));
    for(const block of page.querySelectorAll(':scope > div[data-word-base]')) {
      const source=read(block);if(source && !source.link && identifier(block.dataset.blockId))select.append(new Option(source.title,block.dataset.blockId));
    }
    const url=input(form,'多维表格链接','url');url.placeholder='https://…feishu.cn/base/…';
    return ()=>{
      if(url.value){const link=linkURL(url.value);if(!link)throw Error('请输入飞书或 Lark 的多维表格链接。');return {view:'表格',link,title:'多维表格'};}
      if(!select.value)throw Error('请选择数据表或粘贴链接。');
      return {view:'表格',link:select.value,title:select.selectedOptions[0].textContent};
    };
  });
  return ref?paint(node('div'),ref):null;
}

function editFields(form, model, row, onlyKey) {
  const keys=[...builtInFields,...model.fields.map(({id,name})=>[id,name])].filter(([key])=>!onlyKey || key===onlyKey);
  const controls=new Map();
  for(const [key,label] of keys){
    const type=key==='start'||key==='end'?'date':key==='status'?'select':'text';
    const item=input(form,label,type,cellValue(row,key));
    if(type==='select'){
      for(const value of ['',...statuses])item.append(new Option(value||'未选择',value));
      item.value=row.status;
    }
    controls.set(key,item);
  }
  return ()=>{
    const values=Object.fromEntries([...controls].map(([key,field])=>[key,field.value.trim()]));
    const start=values.start??row.start,end=values.end??row.end;
    if(start && end && end<start)throw Error('结束日期必须晚于或等于开始日期。');
    return values;
  };
}
export function mountBaseBlocks({page,changed,signal,comment}) {
  page.classList.toggle('word-base-comments-enabled',Boolean(comment));
  const roots=()=>[...page.querySelectorAll(':scope > div[data-word-base]')];
  const sourceOf=(model,block)=>model.link ? roots().find(el=>el.dataset.blockId===model.link && !read(el)?.link) : block;
  const last=new WeakMap();
  function refresh(){
    for(const block of roots()){
      const model=read(block);if(!model?.link || linkURL(model.link))continue;
      const other=sourceOf(model,block), source=read(other);
      const key=block.dataset.wordBase+'\n'+(other?.dataset.wordBase || '');
      if(last.get(block)===key)continue;
      last.set(block,key);paint(block,model,source);
    }
  }
  const observer=new MutationObserver(refresh);
  observer.observe(page,{childList:true});refresh();
  signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  function save(block,data) {
    if(data.link){
      const owner=sourceOf(data,block);
      paint(block,data,read(owner));
    }else paint(block,data);
    refresh();
    changed();
  }
  let dragged=null;
  page.addEventListener('dragstart',e=>{
    const card=e.target.closest('[data-base-group] button[draggable=true][data-row-id]');
    if (!card) return;
    if (!page.isContentEditable) {e.preventDefault();return;}
    const block=card.closest('[data-word-base]');
    dragged={block,rowId:card.dataset.rowId};
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('application/x-pm-base-record',card.dataset.rowId);
  },{signal});
  function dropBucket(target) {
    const bucket=target.closest('[data-base-group]');
    return dragged && page.isContentEditable && bucket?.closest('[data-word-base]')===dragged.block ? bucket : null;
  }
  page.addEventListener('dragover',e=>{
    if (!dropBucket(e.target)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect='move';
  },{signal});
  page.addEventListener('drop',e=>{
    if (!dragged) return;
    const bucket=dropBucket(e.target),{block,rowId}=dragged;
    dragged=null;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!bucket) return;
    const model=read(block);
    if (!model) return;
    const owner=sourceOf(model,block),source=read(owner);
    const record=source?.rows?.find(row=>row.id===rowId),group=bucket.dataset.baseGroup;
    if (!record || record.status===group || (group && !statuses.includes(group))) return;
    record.status=group;
    save(owner,source);
  },{signal});
  page.addEventListener('dragend',()=>{dragged=null;},{signal});
  async function run(block,command,control) {
    const model=read(block);if(!model)return;
    const owner=sourceOf(model,block),source=read(owner);
    if(!owner || !source || source.link)return;
    const writable=()=>!signal.aborted && page.isContentEditable && page.contains(block) && page.contains(owner);
    if(command==='table-comment'){if(writable() && comment)await comment(block);return;}
    if(command==='table-stats' || command==='table-option'){
      const settings=tablePreview.get(block) || model.table || {};
      function update(newSettings){
        if(!page.contains(block))return;
        const current=read(block);
        if(!current)return;
        const next=tableSettings(newSettings);
        if(writable()){tablePreview.delete(block);save(block,{...current,table:next});}
        else {tablePreview.set(block,next);paint(block,current,read(owner),'表格');}
      }
      if(command==='table-stats'){
        const {column,stat}=control.dataset;
        statsMenu(control,stat,value=>{
          update({...settings,stats:{...settings.stats,[column]:value}});
          block.querySelector('[data-base-action=table-stats][data-column="'+column+'"]')?.focus({preventScroll:true});
        });return;
      }
      const {key,value}=control.dataset;
      if(key==='visibility'){
        const hidden=new Set(settings.hidden || []);
        if(hidden.has(value))hidden.delete(value);else hidden.add(value);
        update({...settings,hidden:[...hidden]});
      }else if(['filter','sort','height','grid','group'].includes(key)){
        update({...settings,[key]:key==='height'?Number(value):key==='grid'?value==='true':value});
      }
      return;
    }
    if(command==='gallery-open'){
      if(block.classList.contains('base-expanded'))block.classList.remove('base-expanded');
      else if(document.fullscreenElement===block)await document.exitFullscreen();
      else if(block.requestFullscreen)await block.requestFullscreen().catch(()=>block.classList.toggle('base-expanded'));
      else block.classList.toggle('base-expanded');
      return;
    }
    if(command==='gallery-option'){
      const {key,value}=control.dataset,settings={...(galleryPreview.get(block) || model.gallery)};
      if(key==='filter' || key==='sort')settings[key]=value;
      else if(key==='hideCover' || key==='showStatus')settings[key]=value==='true';
      else return;
      if(writable()){galleryPreview.delete(block);save(block,{...model,gallery:settings});}
      else {galleryPreview.set(block,settings);paint(block,model,source,'画册');}
      return;
    }
    if(command.startsWith('gantt-')){
      const axis=block.querySelector('.base-grid-content[data-view=甘特图]');
      if(!axis)return;
      const start=Date.parse(axis.dataset.from),end=Date.parse(axis.dataset.to);
      if(command==='gantt-zoom')block.dataset.ganttZoom=control.dataset.zoom;
      if(command==='gantt-today')block.dataset.ganttPivot=isoDay(todayUTC());
      if(command==='gantt-prev' || command==='gantt-next'){
        const direction=command==='gantt-prev'?-1:1;
        const weeks=Math.max(1,Math.floor((end-start+day)/(7*day)));
        const next=block.dataset.ganttZoom==='年'?Date.UTC(new Date(start).getUTCFullYear()+direction,0,1):start+direction*weeks*7*day;
        if(Number.isFinite(next) && new Date(next).getUTCFullYear()>0 && new Date(next).getUTCFullYear()<10000)block.dataset.ganttPivot=isoDay(next);
      }
      if(command==='gantt-names')block.dataset.ganttCollapsed=String(block.dataset.ganttCollapsed!=='true');
      if(command==='gantt-marker')block.dataset.ganttToday=String(block.dataset.ganttToday==='false');
      paint(block,model,source,'甘特图');
      const selector=command==='gantt-marker'?'.base-gantt-settings summary':'[data-base-action="'+command+'"]'+(command==='gantt-zoom'?'[data-zoom="'+control.dataset.zoom+'"]':'');
      block.querySelector(selector)?.focus({preventScroll:true});return;
    }
    if(command==='fold-group'){
      const folded=control.closest('[data-base-group]').classList.toggle('base-folded');
      control.closest('details').open=false;control.textContent=folded?'展开分组':'收起分组';return;
    }
    if(command==='select-all' || command==='select-row'){
      const rows=[...block.querySelectorAll('[data-base-action=select-row]')],all=block.querySelector('[data-base-action=select-all]');
      const select=control.getAttribute('aria-checked')!=='true';
      for(const box of command==='select-all'?rows:[control]){
        box.setAttribute('aria-checked',String(select));box.closest('tr').classList.toggle('base-selected',select);
      }
      const count=rows.filter(box=>box.getAttribute('aria-checked')==='true').length;
      all.setAttribute('aria-checked',count===0?'false':count===rows.length?'true':'mixed');
      const label=block.querySelector('.base-record-count');
      if(label)label.textContent=count?'已选 '+count+' 条记录':label.dataset.summary;
      return;
    }
    if(command==='view' && views.includes(control.dataset.view)){
      control.closest('details').open=false;
      if(!writable())paint(block,model,source,control.dataset.view);
      else if(model.view!==control.dataset.view)save(block,{...model,view:control.dataset.view});
      return;
    }
    if(!writable())return;
    if(command==='append'){
      if(source.rows.length>=5000)return;
      source.rows.push(emptyRecord());save(owner,source);
      const records=block.querySelectorAll('td[data-field-id=title],.base-timeline-row > [data-base-action=edit]');
      records[records.length-1]?.focus();
      return;
    }
    if(command==='rename' || command==='field'){
      const rename=command==='rename';
      const name=await compose(rename?'重命名数据表':'新增字段',signal,form=>{
        const title=input(form,rename?'数据表名称':'字段名称','text',rename?source.title:'');title.required=true;title.maxLength=80;
        return ()=>title.value.trim() || null;
      });
      const current=read(owner);
      if(!name || !writable() || !current || current.link)return;
      if(rename)current.title=name;
      else if(current.fields.length<100)current.fields.push({id:uid(),name});
      else return;
      save(owner,current);return;
    }
    if(!['add','edit','cell'].includes(command))return;
    const row=command==='add'?emptyRecord():source.rows.find(row=>row.id===control.dataset.rowId);
    if(!row || command==='add' && source.rows.length>=5000)return;
    if(command==='add')row.status=control.closest('[data-base-group]')?.dataset.baseGroup || '';
    const values=await compose(command==='add'?'添加记录':'编辑记录',signal,form=>editFields(form,source,row,command==='cell'?control.dataset.fieldId:null),command==='edit');
    const current=read(owner);
    if(!values || !writable() || !current || current.link)return;
    const record=command==='add'?row:current.rows.find(r=>r.id===row.id);
    if(!record)return;
    if(values===deleteRecord){
      current.rows=current.rows.filter(item=>item.id!==record.id);
      save(owner,current);
      return;
    }
    for(const [key,value] of Object.entries(values)) {
      if(value===cellValue(row,key) && command!=='add')continue;
      if(builtInFields.some(([builtin])=>builtin===key))record[key]=value;
      else if(current.fields.some(field=>field.id===key))record.values[key]=value;
    }
    if(command==='add')current.rows.push(record);
    save(owner,current);
  }
  page.addEventListener('click',e=>{
    const button=e.target.closest('[data-base-action][type="button"]'),block=button?.closest('div[data-word-base]');
    if(button && block){e.preventDefault();void run(block,button.dataset.baseAction,button);}
  },{signal});
  document.addEventListener('pointerdown',e=>{
    for(const menu of page.querySelectorAll('[data-word-base] details[open]'))if(!menu.contains(e.target))menu.open=false;
  },{signal});
  const editCell=e=>{
    const cell=e.target.closest('[data-row-id][data-field-id]'),block=cell?.closest('div[data-word-base]');
    if(cell && block){e.preventDefault();void run(block,'cell',cell);}
  };
  page.addEventListener('dblclick',editCell,{signal});
  page.addEventListener('keydown',e=>{
    if(e.key==='Enter' && e.target.matches('[data-field-id]'))editCell(e);
    if(e.key==='Escape'){
      const block=e.target.closest('[data-word-base]');
      if(block) {
        block.classList.remove('base-expanded');
        for(const menu of block.querySelectorAll('details[open]'))menu.open=false;
      }
    }
  },{signal});
}
