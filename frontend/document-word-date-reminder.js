const selector='span[data-word-date]';
const periods=[[0,'事件发生时'],[5,'提前 5 分钟'],[15,'提前 15 分钟'],[30,'提前 30 分钟'],[60,'提前 1 小时'],[120,'提前 2 小时'],[1440,'提前 1 天'],[2880,'提前 2 天'],[10080,'提前 1 周']];
const allDayPeriods=[[0,'当天 (09:00)'],[1440,'提前 1 天 (09:00)'],[2880,'提前 2 天 (09:00)'],[10080,'提前 1 周 (09:00)']];
const uniqueID=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
const calendarDate=(y,m,d)=>new Date(Date.UTC(y,m,d)).toISOString().slice(0,10);
const dateParts=day=>day.split('-').map(Number);
const zoneFormat=new Map();
function formatter(zone){
  if(!zoneFormat.has(zone)){
    const format=new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    if(zoneFormat.size>48)zoneFormat.clear();
    zoneFormat.set(zone,format);
  }
  return zoneFormat.get(zone);
}
function wallClock(instant,zone){
  const parts=Object.fromEntries(formatter(zone).formatToParts(instant).map(p=>[p.type,p.value]));
  return {day:parts.year+'-'+parts.month+'-'+parts.day,time:parts.hour+':'+parts.minute};
}
export function dateReminderInstant(value){
  const target=Date.parse(value.day+'T'+(value.withTime?value.time:'00:00')+':00Z');
  if(!Number.isFinite(target))return NaN;
  const localStamp=ms=>{const wall=wallClock(ms,value.zone);return Date.parse(wall.day+'T'+wall.time+':00Z');};
  const candidates=[target-86400000,target+86400000].map(ms=>target-(localStamp(ms)-ms)).filter(ms=>localStamp(ms)===target);
  // During a fall-back overlap choose the earlier occurrence, just like the server.
  return candidates.length?Math.min(...candidates):NaN;
}
export function dateReminderTrigger(value){
  if(value.withTime)return dateReminderInstant(value)-value.offset*60000;
  const day=addDays(value.day,-value.offset/1440);
  return dateReminderInstant({...value,day,time:'09:00',withTime:true});
}
export function parseDateReminder(raw){
  try{
    const v=typeof raw==='string'?JSON.parse(raw):raw;
    if(!v || !/^[a-f0-9]{32}$/.test(v.id) || !/^\d{4}-\d\d-\d\d$/.test(v.day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time))return null;
    const [year,month,day]=dateParts(v.day);
    if(year<1000 || year>9999 || calendarDate(year,month-1,day)!==v.day || typeof v.zone!=='string' || v.zone.length>80)return null;
    if(typeof v.withTime!=='boolean' || typeof v.reminder!=='boolean' || !periods.some(([minutes])=>minutes===v.offset))return null;
    const offset=v.withTime || allDayPeriods.some(([minutes])=>minutes===v.offset)?v.offset:0;
    const data={id:v.id,day:v.day,time:v.time,zone:v.zone,withTime:v.withTime,reminder:v.reminder,offset};
    return Number.isFinite(dateReminderTrigger(data))?data:null;
  }catch{return null;}
}
const addDays=(day,days)=>{const [year,month,d]=dateParts(day);return calendarDate(year,month-1,d+days);};
function initial(now=new Date()){
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',local=wallClock(now,zone);
  const id=uniqueID();
  const time=local.time.slice(0,3)+(Number(local.time.slice(3))<30?'00':'30');
  const data={id,day:addDays(local.day,1),time,zone,withTime:true,reminder:true,offset:0};
  // A clock change can remove this half hour. Walk forward on the calendar
  // until the first existing half hour (including a skipped civil day).
  let wall=Date.parse(data.day+'T'+data.time+':00Z');
  while(!Number.isFinite(dateReminderInstant(data))){
    wall+=1800000;
    const next=new Date(wall).toISOString();data.day=next.slice(0,10);data.time=next.slice(11,16);
  }
  return data;
}
export function dateReminderText(data,relative=false){
  let day=data.day;
  if(relative){
    const today=wallClock(Date.now(),data.zone).day;
    const difference=(Date.parse(day)-Date.parse(today))/86400000;
    day=({[-1]:'昨天',0:'今天',1:'明天'})[difference] || (day.startsWith(today.slice(0,4))?Number(day.slice(5,7))+'月'+Number(day.slice(8))+'日':day);
  }
  return day+(data.withTime?' '+data.time:'');
}
function paint(chip,data,relative){
  chip.dataset.wordDate=JSON.stringify(data);chip.contentEditable='false';chip.setAttribute('role','button');
  chip.tabIndex=0;chip.textContent=dateReminderText(data,relative);chip.title=dateReminderText(data)+' ('+data.zone+')';
  return chip;
}
export function dateReminderNode(data){
  return paint(document.createElement('span'),data,false);
}
export function separateCopiedDates(root,page){
  const nodes=[...(root.matches?.(selector)?[root]:[]),...root.querySelectorAll(selector)];
  if(!nodes.length)return;
  const existing=new Set([...page.querySelectorAll(selector)].map(chip=>parseDateReminder(chip.dataset.wordDate)?.id));
  for(const chip of nodes){
    const data=parseDateReminder(chip.dataset.wordDate);
    if(!data || chip.closest('[data-word-sync]'))continue;
    if(existing.has(data.id))paint(chip,{...data,id:uniqueID()},false);
    existing.add(JSON.parse(chip.dataset.wordDate).id);
  }
}
export function insertDateReminder({page,anchor,signal}){
  if(signal?.aborted || !page?.isContentEditable || !anchor || !page.contains(anchor))return null;
  // Keep the blank block untouched until the user commits the date.
  anchor.dispatchEvent(new CustomEvent('word-date-insert',{bubbles:true,detail:initial()}));
  return null;
}
function button(label,click){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=click;return b;
}
function downloadDate(data,enabled){
  const stamp=ms=>new Date(ms).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const time=dateReminderInstant(data),calendar=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//PM Software//Dates//ZH','BEGIN:VEVENT',
    'UID:'+data.id+'@pm-software','DTSTAMP:'+stamp(Date.now()),'SUMMARY:日期提醒'];
  if(data.withTime)calendar.push('DTSTART:'+stamp(time),'DTEND:'+stamp(time+60000));
  else calendar.push('DTSTART;VALUE=DATE:'+data.day.replaceAll('-',''),'DTEND;VALUE=DATE:'+addDays(data.day,1).replaceAll('-',''));
  if(enabled)calendar.push('BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:日期提醒','TRIGGER;VALUE=DATE-TIME:'+stamp(dateReminderTrigger(data)),'END:VALARM');
  calendar.push('END:VEVENT','END:VCALENDAR');
  const url=URL.createObjectURL(new Blob([calendar.join('\r\n')+'\r\n'],{type:'text/calendar;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='日期提醒.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function mountDateReminders({page,teamContext={},changed,signal,author}){
  const {request,projectID,documentID,commitDocument}=teamContext,server=Boolean(request && projectID && documentID);
  const workspace=page.closest('.word-workspace') || page.parentElement;
  const states=new Map(),delivered=new Set();
  let panel=null,anchor=null,draft=null,currentMonth='',timer;
  const path=id=>'/api/v1/projects/'+projectID+'/documents/'+documentID+'/reminders/'+id;
  const writable=()=>page.isContentEditable && !workspace.classList.contains('word-suggesting');
  function state(id){if(!states.has(id))states.set(id,{version:0,pending:Promise.resolve()});return states.get(id);}
  function presentState(message=''){
    const area=panel?.querySelector('[role=status]');
    if(area){area.textContent=message;area.hidden=!message;}
  }
  function synchronize(data,enabled){
    const local=state(data.id);
    if(enabled!==undefined)local.subscribed=enabled;
    const version=++local.version;
    local.pending=local.pending.catch(()=>{}).then(async()=>{
      // A date can be committed before the personal subscription GET returns.
      if(enabled===undefined){
        await local.reading;
        if(!local.subscribed)return;
        enabled=true;
      }
      if(version!==local.version || signal.aborted)return;
      if(commitDocument && !(await commitDocument()))throw Error('文档尚未保存，提醒未更新');
      if(version!==local.version || signal.aborted)return;
      const at=new Date(dateReminderTrigger(data)).toISOString();
      await request(path(data.id),enabled?{method:'PUT',body:{remind_at:at},signal}:{method:'DELETE',signal});
      if(version===local.version){local.error='';if(draft?.data.id===data.id)presentState();}
    }).catch(error=>{
      if(signal.aborted || version!==local.version)return;
      local.error=error.message || '提醒未更新';if(draft?.data.id===data.id)draw(false);
    });
  }
  function close(){panel?.remove();panel=null;anchor=null;draft=null;}
  function commit(){
    if(!anchor?.isConnected || !page.contains(anchor)){close();return;}
    const clock=panel.querySelector('input[type=time]');
    // pointerdown precedes blur/change for a focused time input.
    if(clock && !clock.disabled && clock.value!==draft.data.time){
      const value=parseDateReminder({...draft.data,time:clock.value});
      if(!value){presentState('请填写有效的时间');return;}
      draft.data=value;
    }
    const {data,original,inserted,subscription}=draft;
    const updated=inserted || JSON.stringify(data)!==JSON.stringify(original);
    if(updated){
      if(!writable()){close();return;}
      if(inserted){
        if(anchor.textContent.trim() || [...anchor.children].some(node=>!node.matches('br'))){close();return;}
        const chip=paint(document.createElement('span'),data,true);
        anchor.replaceChildren(chip);
        const range=document.createRange();range.setStartAfter(chip);range.collapse(true);
        const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
        page.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText'}));
      }else{
        paint(anchor,data,true);changed({target:anchor});
      }
      schedule();
    }
    const local=state(data.id);
    const toggled=subscription!==undefined && subscription!==local.subscribed;
    if(server && (toggled || (updated && local.subscribed!==false))){
      synchronize(data,subscription ?? local.subscribed);
    }
    close();
  }
  function buttonDay(text,day,choose){
    const b=button(text,choose);b.dataset.day=day;b.setAttribute('aria-label',day);return b;
  }
  function draw(focus=false,focusDay=''){
    if(!anchor?.isConnected){close();return;}
    const {data}=draft;
    const local=state(data.id),enabled=draft.subscription ?? local.subscribed ?? data.reminder,editable=writable();
    const [year,month]=dateParts(currentMonth);
    const previous=panel.contains(document.activeElement)?document.activeElement:null;
    const updateDraft=(next,redraw=true)=>{
      if(!editable || !writable() || !page.contains(anchor))return;
      const value=parseDateReminder({...draft.data,...next});
      if(!value){presentState('这个时间在所选时区不存在');return;}
      draft.data=value;
      if(redraw){currentMonth=value.day;draw();}
      else presentState(local.error);
    };
    const navSVG = pathD => {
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
      path.setAttribute('d', pathD);
      svg.appendChild(path);
      return svg;
    };
    const arrow=(delta)=>{
      const b=button('',()=>{currentMonth=calendarDate(year,month-1+delta,1);draw();});
      b.className='word-date-nav';
      b.append(navSVG(delta<0?'M10.25 3.75 5.75 8l4.5 4.25':'M5.75 3.75 10.25 8l-4.5 4.25'));
      b.setAttribute('aria-label',delta<0?'上个月':'下个月');return b;
    };
    const monthBar=document.createElement('header'),caption=document.createElement('strong');caption.textContent=year+'年'+month+'月';
    const dismiss=button('',close);dismiss.className='word-date-nav';dismiss.append(navSVG('M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5'));dismiss.setAttribute('aria-label','关闭');monthBar.append(arrow(-1),caption,arrow(1),dismiss);
    const grid=document.createElement('div');grid.className='word-date-grid';
    for(const day of '日一二三四五六'){const label=document.createElement('small');label.textContent=day;grid.append(label);}
    const first=calendarDate(year,month-1,1),start=addDays(first,-new Date(first).getUTCDay());
    for(let index=0;index<42;index++){
      const day=addDays(start,index),b=buttonDay(String(Number(day.slice(-2))),day,()=>updateDraft({day}));
      b.disabled=!editable;b.classList.toggle('other-month',Number(day.slice(5,7))!==month);
      const selected=day===data.day;
      b.setAttribute('aria-pressed',String(selected));
      b.tabIndex=day===(focusDay || (data.day.startsWith(first.slice(0,7))?data.day:first))?0:-1;grid.append(b);
    }
    grid.onkeydown=event=>{
      const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key],day=event.target.dataset.day;
      if(!editable || !delta || !day)return;
      event.preventDefault();
      const next=addDays(day,delta);currentMonth=next;draw(true,next);
    };
    const fields=document.createElement('div');fields.className='word-date-fields';
    function check(label,checked,set,available=editable){
      const row=document.createElement('div'),name=document.createElement('label'),box=document.createElement('input');
      box.type='checkbox';box.checked=checked;box.disabled=!available;box.onchange=()=>set(box.checked);
      name.append(box,label);row.append(name);fields.append(row);return row;
    }
    const timeRow=check('设置时间',data.withTime,withTime=>updateDraft({withTime}));
    if(data.withTime){
      const clock=document.createElement('input');clock.type='time';clock.value=data.time;clock.disabled=!editable;clock.setAttribute('aria-label','时间');
      clock.oninput=()=>{if(clock.value)updateDraft({time:clock.value},false);};timeRow.append(clock);
    }
    const alarmRow=check('提醒',enabled,reminder=>{
      if(server){draft.subscription=reminder;draw();}
      else updateDraft({reminder});
    },server || editable);
    if(enabled){
      const prior=document.createElement('select');prior.setAttribute('aria-label','提醒时机');prior.disabled=!editable;
      for(const [minutes,label] of (data.withTime?periods:allDayPeriods))prior.append(new Option(label,String(minutes)));
      prior.value=String(data.offset);prior.onchange=()=>updateDraft({offset:Number(prior.value)});alarmRow.append(prior);
    }
    const status=document.createElement('div');status.setAttribute('role','status');
    const retry=button('重试',()=>{local.error='';synchronize(draft.original,local.subscribed);draw();});retry.hidden=!local.error || !server;
    const download=button('添加到日历',()=>downloadDate(draft.data,enabled));download.className='word-date-download';
    const recipient=document.createElement('small');recipient.className='word-date-recipient';recipient.hidden=!enabled || !author;
    if(!recipient.hidden)recipient.textContent='提醒：'+author;
    panel.replaceChildren(monthBar,grid,fields,recipient,status,retry,download);presentState(local.error);
    const rect=anchor.getBoundingClientRect();
    panel.style.left=Math.max(4,Math.min(rect.left,innerWidth-panel.offsetWidth-4))+'px';
    panel.style.top=Math.max(4,rect.bottom+panel.offsetHeight+4<=innerHeight?rect.bottom+4:rect.top-panel.offsetHeight-4)+'px';
    if(focus)(grid.querySelector('[tabindex="0"]:enabled') || dismiss).focus({preventScroll:true});
    else if(previous){
      const replacement=previous.dataset.day?grid.querySelector('[tabindex="0"]'):[...panel.querySelectorAll('input,button,select')].find(control=>
        control.tagName===previous.tagName && (previous.getAttribute('aria-label')?control.getAttribute('aria-label')===previous.getAttribute('aria-label'):
          previous.labels?.[0] && control.labels?.[0]?.textContent===previous.labels[0].textContent));
      replacement?.focus({preventScroll:true});
    }
  }
  function open(chip,initialData){
    if(anchor===chip)return;
    close();const data=parseDateReminder(initialData ?? chip.dataset.wordDate);if(!data)return;
    draft={data,original:data,inserted:Boolean(initialData),subscription:server?initialData?.reminder:undefined};
    anchor=chip;currentMonth=data.day;
    panel=document.createElement('div');panel.className='word-date-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-label','日期提醒');
    panel.popover='manual';workspace.append(panel);panel.showPopover();
    const local=state(data.id);
    if(!initialData && server && local.subscribed===undefined && !local.reading){
      local.reading=request(path(data.id),{cache:'no-store',signal}).then(result=>{
        if(local.subscribed!==undefined || signal.aborted)return;
        local.subscribed=Boolean(result?.remind_at);
        if(draft?.data.id===data.id && draft.subscription===undefined)draw();
      }).catch(error=>{if(!signal.aborted && anchor===chip)presentState(error.message || '提醒状态暂时无法读取');})
        .finally(()=>{local.reading=null;});
    }
    draw(true);
  }
  page.addEventListener('word-date-insert',event=>open(event.target,event.detail),{signal});
  page.addEventListener('click',event=>{const chip=event.target.closest(selector);if(chip)open(chip);},{signal});
  page.addEventListener('keydown',event=>{
    const chip=event.target.closest(selector);
    if(chip && ['Enter',' '].includes(event.key)){event.preventDefault();open(chip);}
  },{signal});
  document.addEventListener('pointerdown',event=>{
    if(!panel || event.button!==0 || panel.contains(event.target))return;
    if(draft.inserted || !anchor.contains(event.target))commit();
  },{signal,capture:true});
  document.addEventListener('keydown',event=>{
    if(panel && event.key==='Escape'){event.preventDefault();event.stopPropagation();const chip=anchor;close();chip?.focus({preventScroll:true});}
  },{signal,capture:true});
  function schedule(){
    clearTimeout(timer);
    const chips=page.querySelectorAll(selector);
    if(anchor && !anchor.isConnected)close();
    if(!chips.length)return;
    let next=Date.now()+60000;
    for(const chip of chips){
      const data=parseDateReminder(chip.dataset.wordDate);if(!data)continue;
      const label=dateReminderText(data,true);if(chip.textContent!==label)chip.textContent=label;
      if(server || !data.reminder)continue;
      const at=dateReminderTrigger(data),token=data.id+'-'+at;
      if(at>Date.now())next=Math.min(next,at);
      else if(Date.now()-at<=60000 && !delivered.has(token)){
        delivered.add(token);const notice=document.createElement('div');notice.className='word-team-notice';notice.setAttribute('role','status');
        notice.append('日期提醒 · '+label,button('关闭',()=>notice.remove()));workspace.append(notice);
      }
    }
    timer=setTimeout(schedule,Math.max(1,next-Date.now()));
  }
  const observer=new MutationObserver(records=>{
    if(records.some(record=>[...record.addedNodes,...record.removedNodes].some(node=>node.nodeType===1 && (node.matches(selector) || node.querySelector(selector)))))schedule();
  });
  observer.observe(page,{childList:true,subtree:true});schedule();
  signal.addEventListener('abort',()=>{observer.disconnect();clearTimeout(timer);close();},{once:true});
  return {flush:()=>Promise.all([...states.values()].map(entry=>entry.pending))};
}
