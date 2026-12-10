export const teamEntries = ['人员', '群名片', '云文档', '任务清单', '投票', '日期提醒', '信息收集', '日程', '会议议程'];

const directories = {
  人员: ['members', '搜索人员'],
  云文档: ['documents', '搜索云文档'],
  任务清单: ['task-lists', '搜索任务清单'],
};
const accents = {
  人员: ['@', 'blue'], 群名片: ['群', 'green'], 云文档: ['文', 'blue'], 任务清单: ['☑', 'purple'],
  投票: ['✓', 'purple'], 日期提醒: ['◷', 'blue'], 信息收集: ['▤', 'green'], 日程: ['◷', 'orange'],
};
const short = (value, max = 200) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const positive = value => Number.isSafeInteger(value) && value > 0;
function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}
function button(label) {
  const btn = element('button', label);
  btn.type = 'button';
  return btn;
}
function openPanel(name, {signal, anchor, caretRect}, build) {
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const dialog = element('dialog');
    dialog.className = 'word-team-dialog';
    dialog.setAttribute('aria-label', name);
    const head = element('header'), close = button('×');
    close.setAttribute('aria-label', '关闭');
    head.append(element('strong', name), close);
    const form = element('form');
    dialog.append(head, form);
    const controller = new AbortController();
    let result = null;
    function release() {
      if (!dialog.isConnected) return;
      controller.abort();
      signal?.removeEventListener('abort', cancel);
      dialog.remove();
      resolve(result);
    }
    const cancel = () => { dialog.close(); release(); };
    const finish = value => { result = value; cancel(); };
    close.onclick = cancel;
    signal?.addEventListener('abort', cancel, {once:true});
    dialog.addEventListener('close', release, {once:true});
    dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
    form.onsubmit = event => event.preventDefault();
    document.body.append(dialog);
    build({form, finish, cancel, signal:controller.signal, dialog});
    dialog.showModal();
    if (anchor?.isConnected && dialog.classList.contains('word-team-picker')) {
      const rect = caretRect || anchor.getBoundingClientRect(), box = dialog.getBoundingClientRect();
      dialog.style.left = Math.max(8, Math.min(rect.left, innerWidth - box.width - 8)) + 'px';
      dialog.style.top = Math.max(8, Math.min(rect.bottom + 4, innerHeight - box.height - 8)) + 'px';
    }
  });
}
function field(form, name, control) {
  const label = element('label');
  label.append(element('span', name), control);
  form.append(label);
  return control;
}
function footer(form, cancel, label = '插入') {
  const foot = element('footer'), back = button('取消'), submit = button(label);
  back.onclick = cancel;
  submit.type = 'submit';
  foot.append(back, submit);
  form.append(foot);
}
function candidates(type, data) {
  if (type === '人员') {
    const members = new Set((data.members || []).map(row => Number(row.user_id)));
    return (data.users || []).filter(user => members.has(Number(user.id))).map(user =>
      ({id:user.id, name:user.display_name || user.username, detail:user.username || ''}));
  }
  if (type === '云文档') return (data.documents || []).map(doc =>
    ({id:doc.id, name:doc.file_name, detail:doc.document_path || ''}));
  return (data.task_lists || []).filter(row => Number(row.parent_id) > 0).map(row =>
    ({id:row.id, name:row.name, detail:(data.task_lists || []).find(parent => parent.id === row.parent_id)?.name || ''}));
}
function chooseReference(type, options) {
  const [endpoint, placeholder] = directories[type];
  return openPanel(type, options, ({form, finish, signal, dialog}) => {
    dialog.classList.add('word-team-picker');
    const search = element('input'), list = element('div'), status = element('p');
    search.type = 'search'; search.placeholder = placeholder; search.setAttribute('aria-label', placeholder);
    list.className = 'word-team-results';
    status.setAttribute('role','status');
    let items = [];
    function render() {
      const query = search.value.trim().toLocaleLowerCase();
      list.replaceChildren();
      for (const item of items.filter(item => (item.name+' '+item.detail).toLocaleLowerCase().includes(query))) {
        const btn = button(item.name);
        if (item.detail && item.name !== item.detail) btn.append(element('small',item.detail));
        btn.onclick = () => finish({type, projectID:options.teamContext.projectID, id:item.id, title:item.name, detail:item.detail});
        list.append(btn);
      }
      status.textContent = list.childElementCount ? '' : '没有匹配的'+type;
    }
    search.oninput = render;
    form.append(search, list, status);
    async function load() {
      list.replaceChildren(); status.textContent = '加载中…';
      try {
        const {request, projectID} = options.teamContext;
        const data = await request('/api/v1/projects/'+projectID+'/'+endpoint, {signal});
        if (signal.aborted) return;
        items = candidates(type, data); render();
      } catch {
        if (signal.aborted) return;
        status.textContent = '读取失败，请重试。';
        const retry = button('重试'); retry.onclick = load; list.append(retry);
      }
    }
    void load();
  });
}

function mentionPicker(options) {
  const {teamContext = {}, page} = options;
  return openPanel('@ 搜索人、文档、群组', options, ({form, finish, cancel, signal, dialog}) => {
    dialog.classList.add('word-team-picker', 'word-team-mention-picker');
    dialog.querySelector('header').remove();
    const search = element('input'), list = element('div'), status = element('p');
    search.type = 'search';
    search.autofocus = true;
    search.placeholder = '@ 搜索人、文档、群组';
    search.setAttribute('aria-label', search.placeholder);
    list.className = 'word-team-results';
    status.setAttribute('role','status');
    const listed = new Map(), errors = new Set();
    const groups = new Map();
    for (const block of page?.querySelectorAll('[data-team-type="群名片"]') || []) {
      const group = readBlock(block);
      if (group) groups.set(group.url, group);
    }
    listed.set('群名片', [...groups.values()]);
    let pending = 0;
    function render() {
      const query = search.value.trim().toLocaleLowerCase();
      list.replaceChildren();
      for (const type of ['人员', '云文档', '群名片']) {
        for (const item of listed.get(type) || []) {
          if (!(item.title+' '+(item.detail || '')).toLocaleLowerCase().includes(query)) continue;
          const row = button(item.title);
          row.prepend(element('span', type === '人员' ? Array.from(item.title)[0] : accents[type][0]));
          row.firstChild.className = 'word-team-symbol '+accents[type][1];
          row.setAttribute('aria-label', item.title);
          if (item.detail && item.detail !== item.title) row.append(element('small', item.detail));
          row.onclick = () => finish(item);
          list.append(row);
        }
      }
      const count = list.childElementCount;
      status.textContent = pending && !count ? '加载中…' : errors.size ? [...errors].join('、')+'读取失败' : count ? '' : '没有匹配结果';
      if (errors.size) {
        const retry = button('重试');
        retry.onclick = () => { for (const type of [...errors]) void load(type); };
        list.append(retry);
      }
    }
    async function load(type) {
      errors.delete(type);
      pending++;
      render();
      try {
        const data = await teamContext.request('/api/v1/projects/'+teamContext.projectID+'/'+directories[type][0], {signal});
        listed.set(type, candidates(type, data).map(item => ({
          type, id:item.id, title:item.name, detail:item.detail, projectID:teamContext.projectID,
        })));
      } catch {
        errors.add(type);
      } finally {
        pending--;
        if (!signal.aborted) render();
      }
    }
    const group = button('使用群分享链接');
    group.className = 'word-team-group-link';
    group.onclick = () => finish({createGroup:true});
    form.append(search, list, status, group);
    search.oninput = render;
    dialog.onkeydown = event => {
      const rows = [...list.querySelectorAll('button')];
      const index = rows.indexOf(document.activeElement);
      if (event.key === 'Enter' && document.activeElement === search && rows.length) {
        event.preventDefault();
        rows[0].click();
      } else if (event.key === 'ArrowDown' && rows.length) {
        event.preventDefault(); rows[(index+1)%rows.length].focus();
      } else if (event.key === 'ArrowUp' && index >= 0) {
        event.preventDefault(); (index ? rows[index-1] : search).focus();
      }
    };
    dialog.addEventListener('pointerdown', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) cancel();
    });
    void load('人员');
    void load('云文档');
  });
}

async function insertMention(options, marker) {
  const {page, signal} = options;
  let model = await mentionPicker({...options, caretRect:marker?.getBoundingClientRect()});
  if (model?.createGroup) model = await configure('群名片', options);
  const value = normalized(model);
  if (signal?.aborted) return null;
  const chip = value && paint(element('span'), value);
  if (!marker) return chip;
  if (!page?.isContentEditable || !page.contains(marker.startContainer) || marker.toString() !== '@') return null;
  if (chip) {
    marker.deleteContents();
    marker.insertNode(chip);
    marker.setStartAfter(chip);
  }
  marker.collapse(false);
  page.focus({preventScroll:true});
  getSelection().removeAllRanges();
  getSelection().addRange(marker);
  if (chip) page.dispatchEvent(new InputEvent('input', {bubbles:true,inputType:'insertReplacementText'}));
  return null;
}

function webURL(value) {
  try {
    const url = new URL(short(value, 2048));
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
function normalized(raw) {
  if (!raw || !teamEntries.includes(raw.type) || !short(raw.title)) return null;
  const data = {type:raw.type, title:short(raw.title)};
  if (directories[raw.type]) {
    if (!positive(raw.id) || !positive(raw.projectID)) return null;
    return {...data, id:raw.id, projectID:raw.projectID, detail:short(raw.detail)};
  }
  if (raw.type === '群名片') {
    const url = webURL(raw.url);
    return url ? {...data, url} : null;
  }
  if (raw.type === '日期提醒' || raw.type === '日程') {
    const date = value => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value || '') && Number.isFinite(Date.parse(value));
    if (!date(raw.start) || (raw.type === '日程' && (!date(raw.end) || raw.end < raw.start))) return null;
    const instant = (stored, local) => typeof stored === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(stored) && Number.isFinite(Date.parse(stored))
      ? stored : new Date(local).toISOString();
    const startAt = instant(raw.startAt,raw.start);
    if (raw.type === '日期提醒') return {...data, start:raw.start, startAt};
    const endAt = instant(raw.endAt,raw.end);
    if (endAt < startAt) return null;
    const event = {...data, start:raw.start, end:raw.end, startAt, endAt};
    if (typeof raw.eventID === 'string' && /^[\w-]{1,80}$/.test(raw.eventID)) event.eventID = raw.eventID;
    return event;
  }
  if (raw.type === '投票') {
    if (!Array.isArray(raw.options) || raw.options.length < 2 || raw.options.length > 30) return null;
    const options = raw.options.map(value => short(value, 100));
    if (options.some(value => !value) || new Set(options).size !== options.length) return null;
    const votes = {};
    for (const [id, choice] of Object.entries(raw.votes || {})) {
      if (positive(Number(id)) && Number.isSafeInteger(choice) && choice >= 0 && choice < options.length) votes[String(Number(id))] = choice;
    }
    return {...data, options, votes};
  }
  if (raw.type === '信息收集') {
    if (raw.mode === 'read') return typeof raw.receiptID === 'string' && /^[\w-]{1,80}$/.test(raw.receiptID) ? {...data, mode:'read', receiptID:raw.receiptID} : null;
    const responses = {};
    for (const [id, text] of Object.entries(raw.responses || {})) {
      if (positive(Number(id)) && short(text, 1000)) responses[String(Number(id))] = short(text, 1000);
    }
    return {...data, responses};
  }
  return null;
}
function readBlock(node) {
  if (!node?.matches(':is(div,span)[data-word-team]') || node.dataset.wordTeam.length > 1024 * 1024) return null;
  try {
    const model = normalized(JSON.parse(node.dataset.wordTeam));
    if (node.tagName === 'SPAN' && !['人员','云文档','群名片'].includes(model?.type)) return null;
    return model;
  } catch { return null; }
}
function paint(block, model) {
  block.dataset.wordTeam = JSON.stringify(model);
  block.dataset.teamType = model.type;
  block.contentEditable = 'false';
  if (model.mode === 'read') {
    renderReadReceipt(block);
    return block;
  }
  block.tabIndex = 0;
  block.setAttribute('role', 'button');
  block.setAttribute('aria-label', model.type+'：'+model.title);
  const symbol = element('span', accents[model.type][0]), copy = element('span');
  symbol.className = 'word-team-symbol '+accents[model.type][1];
  symbol.setAttribute('aria-hidden','true');
  copy.className = 'word-team-summary';
  copy.append(element('strong', model.title));
  let detail = model.detail;
  if (model.start) detail = dateLabel(model);
  if (model.type === '群名片') detail = new URL(model.url).hostname;
  if (model.type === '投票') detail = model.options.join(' / ')+' · '+Object.keys(model.votes).length+' 人参与';
  if (model.type === '信息收集') detail = Object.keys(model.responses).length+' 份回复';
  if (detail && detail !== model.title) copy.append(element('small', detail));
  block.replaceChildren(symbol, copy);
  return block;
}
export function sanitizeTeamBlock(source) {
  const data = readBlock(source);
  if (!data) return null;
  const block = paint(element(source.localName), data);
  if (/^[\w-]{1,80}$/.test(source.dataset.blockId || '')) block.dataset.blockId = source.dataset.blockId;
  return block;
}
export function exportTeamBlocks(root) {
  for (const block of root.querySelectorAll('[data-word-team]')) {
    const data = readBlock(block);
    if (!data) continue;
    if (block.localName === 'span') {
      const text = data.type === '人员' ? '@'+data.title : data.title;
      const run = element(data.type === '群名片' ? 'a' : 'span', text);
      if (data.type === '群名片') run.href = data.url;
      block.replaceWith(run);
      continue;
    }
    const out = element('div'), heading = element('p');
    out.dataset.blockId = block.dataset.blockId || '';
    heading.append(element('strong',data.type+' · '+data.title));out.append(heading);
    if (data.type === '群名片') {
      const p = element('p'), a = element('a',data.url);a.href=data.url;p.append(a);out.append(p);
    } else if (data.start) {
      out.append(element('p',dateLabel(data)));
    } else if (data.type === '投票') {
      const answers=Object.values(data.votes), list=element('ul');
      data.options.forEach((option,i)=>list.append(element('li',option+'（'+answers.filter(value=>value===i).length+' 票）')));
      out.append(list);
    } else if (data.type === '信息收集' && data.mode !== 'read') {
      const list=element('ul');
      for(const answer of Object.values(data.responses)) list.append(element('li',answer));
      out.append(list);
    } else if (data.detail && data.detail !== data.title) out.append(element('p',data.detail));
    block.replaceWith(out);
  }
}
// Two people can answer a poll between revisions. Merge their independent
// answers while letting the normal document conflict flow handle other edits.
export function mergeTeamBlockHTML(before, local, remote) {
  function parse(html) {
    if (typeof html !== 'string' || !html.includes('data-word-team=')) return null;
    const template = element('template');
    template.innerHTML = html;
    const source = template.content.firstElementChild;
    if (!source || template.content.childElementCount !== 1) return null;
    const data = readBlock(source);
    return data && {data, id:source.dataset.blockId};
  }
  const base = parse(before), left = parse(local), right = parse(remote);
  if (!base || !left || !right || !base.id || base.id !== left.id || base.id !== right.id) return null;
  if (base.data.mode === 'read' || left.data.mode === 'read' || right.data.mode === 'read') return null;
  const key = base.data.type === '投票' ? 'votes' : base.data.type === '信息收集' ? 'responses' : null;
  if (!key) return null;
  const configuration = data => JSON.stringify({...data,[key]:{}});
  if (configuration(base.data) !== configuration(left.data) || configuration(base.data) !== configuration(right.data)) return null;
  const answers = {};
  for (const id of new Set([...Object.keys(base.data[key]), ...Object.keys(left.data[key]), ...Object.keys(right.data[key])])) {
    const original = base.data[key][id], a = left.data[key][id], b = right.data[key][id];
    if (a !== original && b !== original && a !== b) return null;
    const winner = a === original ? b : a;
    if (winner !== undefined) answers[id] = winner;
  }
  const merged = paint(element('div'), {...left.data, [key]:answers});
  merged.dataset.blockId = base.id;
  return merged.outerHTML;
}
function localTime(date) {
  return new Date(date.getTime() - date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function dateLabel(model) {
  const format = instant => localTime(new Date(instant)).replace('T',' ');
  return format(model.startAt)+(model.endAt?' – '+format(model.endAt):'');
}

function chooseSchedule(options) {
  const source = options.page || options.anchor?.closest('[contenteditable="true"]');
  const events = new Map();
  for (const node of source?.querySelectorAll('[data-team-type="日程"]') || []) {
    const data = readBlock(node);
    if (!data) continue;
    const key = data.eventID || node.dataset.blockId;
    const identity = key || JSON.stringify([data.title,data.startAt,data.endAt]);
    if (!events.has(identity)) events.set(identity, key ? {...data,eventID:key} : data);
  }
  return openPanel('插入日程', options, ({form, finish, cancel, dialog}) => {
    dialog.classList.add('word-team-schedule-picker');
    const search = element('input'), list = element('div'), empty = element('p','没有匹配的搜索结果');
    search.type = 'search'; search.autofocus = true; search.placeholder = '搜索日程';
    search.setAttribute('aria-label', search.placeholder);
    list.className = 'word-team-results';
    empty.setAttribute('role','status');
    function render() {
      const query = search.value.trim().toLocaleLowerCase();
      list.replaceChildren();
      for (const data of events.values()) {
        const date = dateLabel(data);
        if (!(data.title+' '+date).toLocaleLowerCase().includes(query)) continue;
        const option = button(data.title);
        option.append(element('small',date));
        option.onclick = () => finish(data);
        list.append(option);
      }
      empty.hidden = list.childElementCount > 0;
    }
    search.oninput = render;
    const actions = element('footer');
    const createBtn = button('＋ 新建日程');
    createBtn.className = 'word-team-primary';
    createBtn.onclick = () => finish('__create_schedule__');
    const closeBtn = button('取消');
    closeBtn.onclick = cancel;
    actions.append(closeBtn, createBtn);
    form.append(search, list, empty, actions);
    render();
  });
}
function configure(type, options, previous) {
  return openPanel(type, options, ({form, finish, cancel}) => {
    const title = field(form, type === '投票' ? '投票主题' : type === '信息收集' ? '问题' : '标题', element('input'));
    title.maxLength = 200; title.required = true; title.value = previous?.title || '';
    let collect = () => ({});
    if (type === '群名片') {
      const link = field(form,'群分享链接',element('input')); link.type = 'url'; link.required = true; link.placeholder = 'https://';
      collect = () => ({url:link.value});
    } else if (type === '日期提醒' || type === '日程') {
      const start = field(form, type === '日程' ? '开始时间' : '提醒时间', element('input'));
      start.type = 'datetime-local'; start.required = true;
      start.value = previous?.start || localTime(new Date(Date.now()+3600000));
      if (type === '日程') {
        const end = field(form,'结束时间', element('input'));
        end.type = 'datetime-local'; end.required = true; end.min = start.value;
        end.value = previous?.end || localTime(new Date(Date.parse(start.value)+3600000));
        start.onchange = () => { end.min = start.value; if (end.value < start.value) end.value = start.value; };
        collect = () => ({start:start.value, end:end.value});
      } else collect = () => ({start:start.value});
    } else if (type === '投票') {
      const rows = field(form,'选项',element('div'));
      function addOption() {
        const input = element('input'); input.required = true; input.maxLength = 100;
        input.placeholder = '选项 '+(rows.childElementCount+1); input.setAttribute('aria-label',input.placeholder); rows.append(input);
      }
      addOption(); addOption();
      const add = button('＋ 添加选项');
      add.onclick = () => { addOption(); rows.lastElementChild.focus(); add.disabled = rows.childElementCount >= 30; };
      form.append(add);
      collect = () => ({options:[...rows.children].map(input => input.value), votes:{}});
    } else if (type === '信息收集') {
      collect = () => ({responses:{}});
    }
    const error = element('p'); error.setAttribute('role','alert'); form.append(error);
    footer(form, cancel);
    form.onsubmit = event => {
      event.preventDefault();
      const value = normalized({type, title:title.value, ...collect()});
      if (value) finish(value);
      else error.textContent = type === '投票' ? '请填写不同的投票选项。' : '请检查填写的内容。';
    };
  });
}
export async function createTeamBlock(type, options) {
  if (!teamEntries.includes(type)) return null;
  if(type==='日期提醒' && options.page && options.anchor){
    const {insertDateReminder}=await import('./document-word-date-reminder.js?v=2');
    return insertDateReminder(options);
  }
  if (type === '信息收集') return paint(element('div'), createReadReceipt());
  if(type==='投票'){const {createPollBlock}=await import('./document-word-poll.js?v=2');return createPollBlock();}
  if (type === '人员' || type === '云文档' || type === '群名片') {
    const {page, anchor} = options;
    if (!page?.isContentEditable || !anchor || !page.contains(anchor)) return insertMention(options);
    const prefix = document.createTextNode('@');
    anchor.replaceChildren(prefix);
    const marker = document.createRange();
    marker.selectNodeContents(prefix);
    page.dispatchEvent(new InputEvent('input', {bubbles:true,inputType:'insertText'}));
    return insertMention(options, marker);
  }
  if (type === '会议议程') {
    const table = element('table');
    const header = table.createTHead().insertRow(), body = table.createTBody().insertRow();
    for (const title of ['议题','负责人','时长','会议记录']) {
      header.append(element('th',title)); body.insertCell().append(element('br'));
    }
    return table;
  }
  let model = type === '日程' ? await chooseSchedule(options) :
    directories[type] ? await chooseReference(type, options) : await configure(type, options);
  if (model === '__create_schedule__') model = await configure('日程', options);
  const value = normalized(model);
  return value ? paint(element('div'), value) : null;
}

function participation(model, options, accountID, canWrite) {
  return openPanel(model.type, options, ({form, cancel, finish}) => {
    form.append(element('strong', model.title));
    if (model.type === '投票') {
      const answers = Object.values(model.votes);
      const selection = element('fieldset');
      selection.append(element('legend', '单选'));
      model.options.forEach((text, index) => {
        const label = element('label'), radio = element('input');
        radio.type = 'radio'; radio.name = 'vote'; radio.value = String(index);
        radio.required = true; radio.disabled = !canWrite; radio.checked = model.votes[accountID] === index;
        label.append(radio, element('span',text), element('small',answers.filter(choice => choice === index).length+' 票'));
        selection.append(label);
      });
      form.append(selection);
      if (canWrite) {
        footer(form,cancel,'投票');
        form.onsubmit = event => { event.preventDefault(); finish(Number(new FormData(form).get('vote'))); };
      }
    } else {
      const count = Object.keys(model.responses).length;
      form.append(element('small','回复保存在文档内，文档成员可查看。'));
      if (canWrite) {
        const reply = field(form,'我的回复',element('textarea'));
        reply.maxLength = 1000; reply.required = true; reply.value = model.responses[accountID] || '';
        form.onsubmit = event => { event.preventDefault(); if (reply.value.trim()) finish(reply.value.trim()); };
      }
      const answers = element('details'), summary = element('summary',count+' 份回复');
      answers.append(summary);
      for (const response of Object.values(model.responses)) answers.append(element('p',response));
      form.append(answers);
      if (canWrite) footer(form,cancel,'提交回复');
    }
  });
}
function downloadCalendar(model, uid) {
  const escape = value => value.replace(/\\/g,'\\\\').replace(/[,;]/g,c=>'\\'+c).replace(/[\r\n]+/g,'\\n');
  const stamp = date => new Date(date).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//PM Software//Document//ZH','BEGIN:VEVENT',
    'UID:'+uid+'@pm-software', 'DTSTAMP:'+stamp(Date.now()), 'DTSTART:'+stamp(model.startAt),
    'DTEND:'+stamp(model.endAt || Date.parse(model.startAt)+60000), 'SUMMARY:'+escape(model.title)];
  if (model.type === '日期提醒') lines.push('BEGIN:VALARM','ACTION:DISPLAY','TRIGGER:PT0S','DESCRIPTION:'+escape(model.title),'END:VALARM');
  lines.push('END:VEVENT','END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')+'\r\n'], {type:'text/calendar;charset=utf-8'});
  const url = URL.createObjectURL(blob), a = element('a');
  a.href = url; a.download = model.title+'.ics';
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function mountTeamBlocks({page, teamContext = {}, changed, signal, readOnly}) {
  mountReadReceipts({page, teamContext, signal});
  const root = page.closest('dialog') || page.parentElement;
  const notice = element('div'); notice.className = 'word-team-notice'; notice.setAttribute('role','status'); notice.hidden = true;
  root.append(notice);
  const delivered = new Set();
  function checkReminders() {
    const now = Date.now();
    for (const row of page.querySelectorAll('[data-team-type="日期提醒"]')) {
      const data = readBlock(row);
      if (!data) continue;
      const delay = now-Date.parse(data.startAt), key = row.dataset.blockId+' '+data.startAt;
      if (delay < 0 || delay > 60000 || delivered.has(key)) continue;
      delivered.add(key);
      const dismiss = button('关闭'); dismiss.onclick = () => { notice.hidden = true; };
      notice.replaceChildren(element('span','日期提醒 · '+data.title),dismiss); notice.hidden = false;
    }
  }
  const timer = setInterval(checkReminders,15000);
  signal.addEventListener('abort',()=>{clearInterval(timer);notice.remove();},{once:true});
  if (!readOnly) page.addEventListener('input', event => {
    if (event.isComposing || event.data !== '@' || !page.isContentEditable) return;
    const selection = getSelection();
    const text = selection.anchorNode, end = selection.anchorOffset;
    if (!selection.isCollapsed || text?.nodeType !== 3 || text.data[end-1] !== '@' ||
        !page.contains(text) || text.parentElement.closest('[contenteditable="false"]')) return;
    const marker = document.createRange();
    marker.setStart(text, end-1);
    marker.setEnd(text, end);
    void insertMention({page, teamContext, signal, anchor:text.parentElement}, marker);
  }, {signal});
  async function open(block) {
    const model = readBlock(block);
    if (!model || model.mode === 'read') return;
    const opts = {teamContext, signal, anchor:block};
    const accountID = Number(teamContext.accountID);
    if (model.type === '投票' || model.type === '信息收集') {
      const write = !readOnly && page.isContentEditable && positive(accountID);
      const value = await participation(model, opts, accountID, write);
      if (value == null || !write || signal.aborted || !page.contains(block)) return;
      const next = readBlock(block);
      if (!next || next.type !== model.type || next.title !== model.title) return;
      if (next.type === '投票') {
        if (JSON.stringify(next.options) !== JSON.stringify(model.options)) return;
        next.votes[accountID] = value;
      } else next.responses[accountID] = value;
      paint(block,next); changed(); return;
    }
    const sameProject = model.projectID === Number(teamContext.projectID);
    if (model.type === '云文档' && sameProject && teamContext.openDocument) { await teamContext.openDocument(model.id); return; }
    if (model.type === '任务清单' && sameProject && teamContext.openTaskList) { await teamContext.openTaskList(model.id); return; }
    await openPanel(model.type, opts, ({form})=>{
      form.append(element('strong',model.title));
      if (model.detail && model.title !== model.detail) form.append(element('p',model.detail));
      if (model.type === '群名片') {
        const link = element('a','打开群分享链接'); link.href = model.url; link.rel = 'noopener noreferrer'; link.target = '_blank'; form.append(link);
      }
      if (model.start) {
        form.append(element('p',dateLabel(model)));
        if (model.type === '日期提醒') form.append(element('small','打开此文档时可收到提醒。'));
        const download = button('添加到日历');
        download.onclick = () => downloadCalendar(model,model.eventID || block.dataset.blockId || String(Date.parse(model.start)));
        form.append(download);
      }
    });
  }
  page.addEventListener('click', event=>{
    const block = event.target.closest('[data-word-team]');
    if (block && page.contains(block) && !block.querySelector('[data-mark-read]')) { event.preventDefault(); void open(block); }
  },{signal});
  page.addEventListener('keydown', event=>{
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-word-team]')) {
      event.preventDefault(); event.stopPropagation(); void open(event.target);
    }
  },{signal});
}
import {createReadReceipt, renderReadReceipt, mountReadReceipts} from './document-word-read-receipt.js?v=2';
