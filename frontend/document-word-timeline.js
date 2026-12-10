const fields = [['title','输入标题'], ['detail','输入详情'], ['time','输入时间']];
const blank = () => ({title:'', detail:'', time:''});

export function timelineModel(model) {
  let nodes = model.nodes;
  if (nodes === undefined) {
    nodes = model.value.split(/\r?\n/).filter(line => line.trim()).map(title => ({...blank(), title}));
    if (!nodes.length) nodes = [blank(), blank()];
  }
  if (!Array.isArray(nodes) || !nodes.length || !nodes.every(node => node && fields.every(([key]) => typeof node[key] === 'string'))) return null;
  return {type:'时间轴', title:model.title.slice(0,255), value:'', nodes:nodes.map(({title,detail,time}) => ({title,detail,time}))};
}

export function timelineText(model) {
  return model.nodes.map(node => fields.map(([key]) => node[key]).filter(Boolean).join('\n')).filter(Boolean).join('\n');
}

export function renderTimeline(host, model, {writable, save}) {
  const track = document.createElement('ol');
  track.className = 'word-widget-timeline';
  track.setAttribute('aria-label','时间轴');
  const editable = writable();
  function action(label, symbol, run) {
    const control = document.createElement('button');
    control.type = 'button';
    control.setAttribute('aria-label',label);
    control.title = label;
    control.textContent = symbol;
    control.onclick = () => { if (writable()) run(); };
    return control;
  }
  function modify(index, remove) {
    const next = model.nodes.slice();
    if (remove) next.splice(index,1);
    else next.splice(index+1,0,blank());
    if (!next.length || !save({...model,nodes:next})) return;
    renderTimeline(host,{...model,nodes:next},{writable,save});
    const target = Math.min(remove ? index : index+1,next.length-1);
    host.querySelectorAll('[data-timeline-field=title]')[target]?.focus({preventScroll:true});
  }
  model.nodes.forEach((node,index) => {
    const item = document.createElement('li');
    const card = document.createElement('div');
    card.className = 'word-timeline-card';
    item.append(card);
    for (const [key,placeholder] of fields) {
      const input = document.createElement('textarea');
      input.rows = 1;
      input.dataset.timelineField = key;
      input.setAttribute('aria-label',placeholder);
      input.placeholder = placeholder;
      input.readOnly = !editable;
      input.value = node[key];
      input.oninput = event => {
        event.stopPropagation();
        if (!writable()) { input.value = node[key]; return; }
        const previous = node[key];
        node[key] = input.value;
        if (!save(model,event)) { node[key] = input.value = previous; }
      };
      input.addEventListener('beforeinput',event => {
        if (!event.inputType.startsWith('history')) event.stopPropagation();
      });
      (key === 'time' ? item : card).append(input);
    }
    if (editable) {
      const actions = document.createElement('div');
      actions.className = 'word-timeline-actions';
      actions.append(action('添加节点','＋',() => modify(index,false)));
      if (model.nodes.length > 1) actions.append(action('删除节点','−',() => modify(index,true)));
      item.append(actions);
    }
    track.append(item);
  });
  host.replaceChildren(track);
}

// Keep the table's visible Word cells authoritative when a document was edited outside the web editor.
export function exportTimelineTable(model) {
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const label of ['标题','详情','时间']) {
    const cell = document.createElement('th');cell.textContent = label;head.append(cell);
  }
  const marker = document.createElement('span');
  marker.dataset.docxTimeline = '1';
  marker.textContent = JSON.stringify({version:1,title:model.title});
  head.cells[0].append(marker);
  const body = table.createTBody();
  for (const node of model.nodes) {
    const row = body.insertRow();
    for (const [key] of fields) row.insertCell().textContent = node[key];
  }
  return table;
}

export function restoreTimelineTables(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  function cellText(cell) {
    const copy = cell.cloneNode(true);
    for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
    return [...copy.childNodes].map(node => node.textContent).join('\n');
  }
  for (const marker of template.content.querySelectorAll('.pm-timeline-source')) {
    const table = marker.closest('table');
    const rows = Array.from(table?.rows || []);
    let info;
    try { info = JSON.parse(marker.textContent); } catch { /* Leave the visible Word table intact. */ }
    const header = rows.shift();
    const valid = header?.cells[0] === marker.closest('th,td') && info?.version === 1 && typeof info.title === 'string';
    marker.remove();
    if (!valid || !rows.length || rows.some(row => row.cells.length !== fields.length)) continue;
    const nodes = rows.map(row => Object.fromEntries(fields.map(([key],i) => [key,cellText(row.cells[i])])));
    const model = timelineModel({title:info.title,value:'',nodes});
    const source = JSON.stringify(model);
    if (source.length > 100000) continue;
    const widget = document.createElement('div');
    widget.dataset.wordWidget = source;widget.contentEditable = 'false';widget.textContent = timelineText(model);
    widget.prepend(...table.querySelectorAll('[data-docx-comment=start]'));
    widget.append(...table.querySelectorAll('[data-docx-comment=end]'));
    table.replaceWith(widget);
  }
  return template.innerHTML;
}
