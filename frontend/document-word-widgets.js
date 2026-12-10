import {maxHTMLBlockBytes, renderHTMLBlock} from './document-word-html-block.js?v=2';

import {timelineModel,timelineText,renderTimeline} from './document-word-timeline.js?v=1';
import {textDrawingModel,renderTextDrawing} from './document-word-text-drawing.js?v=1';


export const widgetGroups = [
  ['项目管理', ['Jira', '飞书项目']],
  ['进阶', ['网页卡片', '订阅号文章', '倒计时']],
  ['文档小组件', ['HTML 块', '目录导航', '时间轴', '文本绘图', '更多小组件']],
  ['应用连接', ['内嵌网页']],
];

export const widgetSubmenus = {
  Jira: [['', ['Jira 问题']]],
  飞书项目: [['', ['视图表格', '详情卡片']]],
  内嵌网页: [
    ['视频', ['抖音','哔哩哔哩','优酷视频','爱奇艺']],
    ['设计', ['即梦AI','Figma','墨刀','Canva']],
    ['开发', ['码上掘金','CodePen']],
    ['表单', ['飞书问卷','金数据']],
    ['项目管理', ['Airtable']],
    ['地图', ['百度地图','高德地图']],
  ],
};

const contentWidgets = new Set(widgetGroups.flatMap(([, items]) => items).filter(name => name !== '更多小组件'));
const links = new Set(['Jira', '飞书项目', '网页卡片', '订阅号文章', '内嵌网页']);
const providerHosts = {
  '抖音':['douyin.com'], '哔哩哔哩':['bilibili.com'], '优酷视频':['youku.com'], '爱奇艺':['iqiyi.com'],
  '即梦AI':['jimeng.jianying.com'], Figma:['figma.com'], '墨刀':['modao.cc'], Canva:['canva.com','canva.cn'],
  '码上掘金':['code.juejin.cn','juejin.cn'], CodePen:['codepen.io'], '飞书问卷':['feishu.cn','wjs.fenx.com'],
  '金数据':['jinshuju.net','jinshuju.com'], Airtable:['airtable.com'], '百度地图':['map.baidu.com'], '高德地图':['amap.com'],
};

function embeddingAddress(provider, input) {
  const value = webAddress(input);
  if (!value) return '';
  const url = new URL(value);
  const hosts = Object.hasOwn(providerHosts, provider) && providerHosts[provider];
  if (!hosts || !hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return '';
  url.protocol = 'https:';
  if (url.origin === location.origin) return '';
  if (provider === '哔哩哔哩' && url.hostname !== 'player.bilibili.com') {
    const id = /\/video\/(BV[\da-z]+|av\d+)/i.exec(url.pathname)?.[1];
    if (!id) return '';
    return 'https://player.bilibili.com/player.html?' + (id.startsWith('av') ? 'aid='+id.slice(2) : 'bvid='+id) + '&autoplay=0';
  }
  if (provider === 'CodePen') {
    const match = /^\/([\w-]+)\/(?:pen|full|embed)\/([\w-]+)\/?$/.exec(url.pathname);
    return match ? 'https://codepen.io/' + match[1] + '/embed/' + match[2] + '?default-tab=result' : '';
  }
  if (provider === 'Figma' && !url.pathname.startsWith('/embed') && url.hostname !== 'embed.figma.com') {
    return 'https://www.figma.com/embed?embed_host=share&url=' + encodeURIComponent(value);
  }
  if (provider === '优酷视频' && url.hostname !== 'player.youku.com') {
    const id = /id_([\w=-]+)/.exec(url.pathname)?.[1];
    return id ? 'https://player.youku.com/embed/' + id : '';
  }
  if (provider === '抖音' && !url.pathname.startsWith('/player/')) {
    const id = /^\/video\/(\d+)/.exec(url.pathname)?.[1];
    return id ? 'https://open.douyin.com/player/video?vid=' + id : '';
  }
  if (provider === 'Airtable' && !url.pathname.startsWith('/embed/')) url.pathname = '/embed' + url.pathname;
  if (provider === 'Canva') url.searchParams.set('embed', '');
  return url.href;
}

function webAddress(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

export function parseWidget(raw) {
  if (!raw || raw.length > maxHTMLBlockBytes) return null;
  try {
    const data = JSON.parse(raw);
    const {type, title, value} = data;
    if (type !== 'HTML 块' && raw.length > 100000) return null;
    if (!contentWidgets.has(type) || typeof value !== 'string' || typeof title !== 'string') return null;
    if (type === '时间轴') return timelineModel(data);
    if (type === '文本绘图') return textDrawingModel(data);
    if (links.has(type) && !webAddress(value)) return null;
    if (type === '倒计时' && value && !Number.isFinite(Date.parse(value))) return null;
    return {type, title: title.slice(0, 255), value};
  } catch {
    return null;
  }
}

function describe(model) {
  const {type,title,value} = model;
  if (type === '时间轴') return timelineText(model);
  if (type === 'HTML 块') return title || type;
  return [title || type, value].filter(Boolean).join('\n');
}

function writeWidget(host, model) {
  host.dataset.wordWidget = JSON.stringify(model);
  host.contentEditable = 'false';
  host.textContent = describe(model);
}

export async function createWordWidget(name, context) {
  if (context.signal?.aborted) return null;
  if (name === '更多小组件') {
    const choice = await chooseFromCatalog(context);
    return choice && createWordWidget(choice, context);
  }
  if (!contentWidgets.has(name)) return null;
  if (name === '订阅号文章') {
    await showArticlePicker(context);
    return null;
  }
  if (name === 'Jira' || name === '飞书项目') {
    await showConnectionState(name, context);
    return null;
  }
  const initial = {type: name, title: context.variant || '', value: ''};
  if (name === '文本绘图') {
    const host=document.createElement('div');
    writeWidget(host,initial);
    return host;
  }
  if (name === '时间轴') {
    const host = document.createElement('div');
    writeWidget(host,timelineModel(initial));
    return host;
  }
  if (name === 'HTML 块') {
    const host = document.createElement('div');
    writeWidget(host, initial);
    return host;
  }
  const model = name === '目录导航' || name === '倒计时' ? initial : await editModel(initial, context);
  if (!model || context.signal?.aborted) return null;
  const host = document.createElement('div');
  writeWidget(host, model);
  return host;
}

function showConnectionState(name, {workspace, variant, signal}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'word-widget-dialog';
  dialog.setAttribute('aria-label', variant || name);
  const section = document.createElement('form');
  section.append(labelText('h2', variant || name), labelText('p', '当前项目尚未连接 ' + name + '，无法读取工作项。'), button('关闭', () => dialog.close()));
  dialog.append(section);
  workspace.append(dialog);
  return new Promise(resolve => {
    const abort = () => dialog.close();
    dialog.onclose = () => { signal?.removeEventListener('abort', abort); dialog.remove(); resolve(); };
    signal?.addEventListener('abort', abort, {once: true});
    dialog.showModal();
  });
}

function showArticlePicker({workspace, signal}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'word-widget-dialog';
  dialog.setAttribute('aria-label', '插入订阅号文章');
  const panel = document.createElement('form');
  panel.append(labelText('h2', '插入订阅号文章'));
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = '搜索文章';
  search.setAttribute('aria-label', search.placeholder);
  const empty = labelText('p', '暂无内容');
  empty.className = 'word-widget-empty';
  const insert = button('插入', null);
  insert.disabled = true;
  const footer = document.createElement('footer');
  footer.append(button('关闭', () => dialog.close()), insert);
  panel.append(search, empty, footer);
  panel.onsubmit = event => event.preventDefault();
  dialog.append(panel);
  workspace.append(dialog);
  return new Promise(resolve => {
    const abort = () => dialog.close();
    dialog.onclose = () => { signal?.removeEventListener('abort', abort); dialog.remove(); resolve(); };
    signal?.addEventListener('abort', abort, {once: true});
    dialog.showModal();
    search.focus();
  });
}

function chooseFromCatalog({workspace, signal}) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'word-widget-dialog';
    dialog.setAttribute('aria-label', '更多小组件');
    const list = document.createElement('form');
    list.append(labelText('h2', '文档小组件'));
    let choice = null;
    for (const name of widgetGroups.find(([group]) => group === '文档小组件')[1]) {
      if (name !== '更多小组件') list.append(button(name, () => { choice = name; dialog.close(); }));
    }
    list.append(button('关闭', () => dialog.close()));
    dialog.append(list);
    workspace.append(dialog);
    const abort = () => dialog.close();
    dialog.onclose = () => {
      signal?.removeEventListener('abort', abort);
      dialog.remove();
      resolve(choice);
    };
    signal?.addEventListener('abort', abort, {once: true});
    dialog.showModal();
  });
}

export function sanitizeWordWidget(source, out) {
  const model = source.tagName === 'DIV' && parseWidget(source.dataset.wordWidget);
  if (!model) return false;
  writeWidget(out, model);
  return true;
}

function button(label, click) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.onclick = click;
  return node;
}

function editModel(model, {workspace, signal, anchor}) {
  if (!workspace || signal?.aborted) return Promise.resolve(null);
  const dialog = document.createElement('dialog');
  const form = document.createElement('form');
  dialog.className = 'word-widget-dialog';
  dialog.setAttribute('aria-label', model.type);
  const card = model.type === '网页卡片';
  form.append(labelText('h2', card ? '粘贴网页链接' : model.type));
  const fields = {};
  function field(key, label, kind, placeholder = '') {
    const wrapper = labelText('label', label);
    const input = document.createElement(kind === 'textarea' ? kind : 'input');
    if (kind !== 'textarea') input.type = kind;
    input.placeholder = placeholder;
    input.value = model[key];
    input.maxLength = key === 'title' ? 255 : 20000;
    input.required = key === 'value';
    wrapper.append(input);
    form.append(wrapper);
    fields[key] = input;
    return input;
  }
  const type = model.type;
  if (links.has(type)) {
    field('value', '链接', 'url', card ? 'https://...' : '粘贴链接');
    if (type !== '内嵌网页' && type !== '网页卡片' && type !== '订阅号文章') field('title', '显示名称', 'text');
  } else if (type === '倒计时') {
    field('title', '标题', 'text');
    const dateField = field('value', '目标时间', 'datetime-local');
    if (model.value) {
      const date = new Date(model.value);
      dateField.value = new Date(date.getTime() - date.getTimezoneOffset()*60000).toISOString().slice(0, 16);
    }
  } else if (type === 'HTML 块') {
    field('value', 'HTML 代码', 'textarea').maxLength = maxHTMLBlockBytes;
  }
  const actions = document.createElement('footer');
  const cancel = button('取消', () => dialog.close());
  const save = button(card ? '确认' : '确定', null);
  save.type = 'submit';
  actions.append(cancel, save);
  if (card) {
    dialog.classList.add('word-widget-link');
    const close = button('×', () => dialog.close());
    close.className = 'word-widget-close';
    close.setAttribute('aria-label','关闭');
    form.append(close);
    cancel.remove();
    const sample = labelText('p','https://www.feishu.cn/');
    sample.hidden = true;
    form.append(sample);
    const example = button('查看示例', () => { sample.hidden = !sample.hidden; });
    actions.prepend(example);
  }
  form.append(actions);
  dialog.append(form);
  workspace.append(dialog);
  return new Promise(resolve => {
    let result = null;
    const abort = () => dialog.close();
    dialog.onclose = () => {
      signal?.removeEventListener('abort', abort);
      dialog.remove();
      resolve(result);
    };
    form.onsubmit = event => {
      event.preventDefault();
      const value = fields.value?.value.trim() || '';
      const normalized = links.has(type) ? webAddress(value) : value;
      if (type === '内嵌网页' && !embeddingAddress(model.title, value)) {
        fields.value?.setCustomValidity('请输入有效的' + model.title + '分享链接或嵌入链接');
        fields.value?.reportValidity();
        return;
      }
      if (!normalized) {
        fields.value?.setCustomValidity(links.has(type) ? '请输入有效的 HTTP 或 HTTPS 链接' : '请输入内容');
        fields.value?.reportValidity();
        return;
      }
      const nextValue = type === '倒计时' ? new Date(normalized).toISOString() : normalized;
      result = {type, value: type === 'HTML 块' ? fields.value.value : nextValue,
        title: fields.title ? fields.title.value.trim() : model.title};
      if (type === 'HTML 块' && new TextEncoder().encode(JSON.stringify(result)).length > maxHTMLBlockBytes) {
        result = null;
        fields.value.setCustomValidity('HTML 文件超过文档大小上限');
        fields.value.reportValidity();
        return;
      }
      dialog.close();
    };
    form.oninput = () => fields.value?.setCustomValidity('');
    signal?.addEventListener('abort', abort, {once: true});
    dialog.showModal();
    if (card && anchor?.isConnected) {
      const box = anchor.getBoundingClientRect();
      dialog.style.margin = '0';
      dialog.style.left = Math.max(8, Math.min(box.left, innerWidth - dialog.offsetWidth - 8)) + 'px';
      dialog.style.top = Math.max(8, Math.min(box.bottom + 3, innerHeight - dialog.offsetHeight - 8)) + 'px';
    }
    (fields.value || fields.title)?.focus();
  });
}

function labelText(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

// DOCX receives only the formatting it can represent as Word content.
export function widgetHTMLContent(value) {
  const source = document.createElement('template');
  source.innerHTML = value;
  const root = document.createElement('div');
  const allowed = new Set('P DIV SPAN STRONG EM B I U H1 H2 H3 H4 H5 H6 OL UL LI TABLE THEAD TBODY TR TD TH PRE CODE BLOCKQUOTE HR BR'.split(' '));
  const containers = new Set('ARTICLE SECTION MAIN HEADER FOOTER NAV ASIDE FIGURE FIGCAPTION DETAILS SUMMARY'.split(' '));
  function copy(parent, node) {
    if (node.nodeType === 3) { parent.append(node.data); return; }
    if (node.nodeType !== 1 || (!allowed.has(node.tagName) && !containers.has(node.tagName))) return;
    const element = document.createElement(containers.has(node.tagName) ? 'div' : node.localName);
    for (const key of ['color','backgroundColor','fontSize','fontWeight','textAlign','padding','border','borderRadius']) {
      if (node.style[key]) element.style[key] = node.style[key];
    }
    for (const child of node.childNodes) copy(element, child);
    parent.append(element);
  }
  for (const child of source.content.childNodes) copy(root, child);
  return root;
}

function renderContents(host, page, model) {
  const {type, title, value} = model;
  if (type === '目录导航') {
    const nav = document.createElement('nav');
    nav.className = 'word-widget-toc';
    nav.setAttribute('aria-label', type);
    for (const heading of page.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      if (!heading.textContent.trim() || heading.closest('[data-word-widget]')) continue;
      const item = button(heading.textContent, () => heading.scrollIntoView({block: 'center'}));
      item.style.marginInlineStart = (Number(heading.localName.slice(1)) - 1) * 14 + 'px';
      nav.append(item);
    }
    if (!nav.childElementCount) nav.append('添加标题后将在这里显示目录');
    host.replaceChildren(nav);
  } else if (type === '倒计时') {
    const count = document.createElement('div');
    count.className = 'word-widget-count';
    for (const unit of ['天', '时', '分', '秒']) {
      if (count.childElementCount) count.append(labelText('span', ':'));
      const group = document.createElement('span');
      group.className = 'word-widget-count-unit';
      group.append(labelText('b', '00'), labelText('small', unit));
      count.append(group);
    }
    const date = labelText('time', value ? new Date(value).toLocaleString('zh-CN') : '');
    date.dateTime = value;
    host.replaceChildren(count, date);
    if (title) host.prepend(labelText('span', title));
    updateCountdown(count, value);
  } else if (links.has(type)) {
    const link = labelText('a', title || new URL(value).hostname);
    link.href = value;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    host.replaceChildren(link);
    if (type === '内嵌网页') {
      const frame = document.createElement('iframe');
      frame.title = title || type;
      frame.className = 'word-widget-frame';
      frame.loading = 'lazy';
      frame.referrerPolicy = 'no-referrer';
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
      const url = embeddingAddress(title, value);
      if (url) host.append(' ', button('加载网页', event => { frame.src = url; event.currentTarget.replaceWith(frame); }));
    }
  }
}

function updateCountdown(count, value) {
  const seconds = value ? Math.max(0, Math.ceil((Date.parse(value) - Date.now()) / 1000)) : 0;
  const parts = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
  count.querySelectorAll('b').forEach((digit, index) => {
    const text = String(parts[index]).padStart(2, '0');
    if (digit.textContent !== text) digit.textContent = text;
  });
}

export function mountWordWidgets({page, workspace, changed, signal}) {
  const mounted = new WeakMap();
  let lastSuggesting = workspace.classList.contains('word-suggesting');
  let timer;
  function tick() {
    for (const el of page.querySelectorAll('.word-widget-count')) {
      const value = el.parentElement.querySelector('time')?.dateTime;
      if (value) updateCountdown(el, value);
    }
  }
  function update(host, refreshOutline) {
    const model = parseWidget(host.dataset.wordWidget);
    if (!model || (mounted.get(host) === host.dataset.wordWidget && !(refreshOutline && model.type === '目录导航'))) return;
    mounted.set(host, host.dataset.wordWidget);
    if (model.type==='文本绘图') {
      const writable=()=>!signal.aborted && page.contains(host) && page.isContentEditable && !workspace.classList.contains('word-suggesting');
      renderTextDrawing(host,model,{writable,save(next,event){
        if(!writable() || mounted.get(host)!==host.dataset.wordWidget)return false;
        host.dataset.wordWidget=JSON.stringify(next);mounted.set(host,host.dataset.wordWidget);
        changed(event || {target:host});return true;
      }});
      return;
    }
    if (model.type === '时间轴') {
      const writable = () => !signal.aborted && page.contains(host) && page.isContentEditable && !workspace.classList.contains('word-suggesting');
      renderTimeline(host, model, {writable,save(next,event) {
        if (!writable() || mounted.get(host) !== host.dataset.wordWidget) return false;
        const serialized = JSON.stringify(next);
        if (serialized.length > 100000) {
          event?.target.setCustomValidity('时间轴内容过长');
          event?.target.reportValidity();
          return false;
        }
        event?.target.setCustomValidity('');
        host.dataset.wordWidget = serialized;
        mounted.set(host,serialized);
        changed(event || {target:host});
        return true;
      }});
      return;
    }
    if (model.type === 'HTML 块') {
      const original = host.dataset.wordWidget;
      const save = next => {
        if (!next || signal.aborted || !page.isContentEditable || !page.contains(host) || host.dataset.wordWidget !== original) return;
        writeWidget(host, next);
        update(host, false);
        changed();
      };
      renderHTMLBlock(host, model, {page, save, edit: async () => save(await editModel(model, {workspace, signal}))});
      return;
    }
    renderContents(host, page, model);
    if (page.isContentEditable && model.type !== '目录导航') {
      const edit = button('编辑', async () => {
        const original = host.dataset.wordWidget;
        const next = await editModel(model, {workspace, signal});
        if (!next || !page.isContentEditable || !page.contains(host) || host.dataset.wordWidget !== original) return;
        writeWidget(host, next);
        update(host, false);
        changed();
      });
      edit.className = 'word-widget-edit';
      edit.setAttribute('aria-label', '编辑' + model.type);
      host.append(edit);
    }
  }
  function refresh(force) {
    for (const host of page.querySelectorAll('div[data-word-widget]')) update(host, force);
    if (page.querySelector('.word-widget-count')) timer ??= setInterval(tick, 1000);
    else if (timer) { clearInterval(timer); timer = undefined; }
  }
  const observer = new MutationObserver(records => {
    let hasHeadings = false, newBlocks = false;
    for (const record of records) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (record.type === 'attributes' && target === workspace) {
        for (const block of page.querySelectorAll('.word-text-drawing')) mounted.delete(block.parentElement);
        const suggesting = workspace.classList.contains('word-suggesting');
        if (suggesting === lastSuggesting) continue;
        lastSuggesting = suggesting;
        for (const track of page.querySelectorAll('.word-widget-timeline')) mounted.delete(track.parentElement);
        newBlocks = true;
      }
      if (record.type === 'attributes' && target === page) {
        for (const host of page.querySelectorAll('[data-word-widget]')) mounted.delete(host);
        newBlocks = true;
      }
      if (target?.closest('[data-word-widget]')) continue;
      if (target?.closest('h1,h2,h3,h4,h5,h6')) hasHeadings = true;
      if (record.type !== 'childList') continue;
      for (const el of [...record.addedNodes, ...record.removedNodes]) {
        if (el.nodeType !== 1) continue;
        if (el.matches('[data-word-widget]') || el.querySelector('[data-word-widget]')) newBlocks = true;
        if (el.matches('h1,h2,h3,h4,h5,h6') || el.querySelector('h1,h2,h3,h4,h5,h6')) hasHeadings = true;
      }
    }
    if (newBlocks || hasHeadings) refresh(hasHeadings);
  });
  observer.observe(page, {childList: true, subtree: true, characterData: true, attributeFilter: ['contenteditable']});
  observer.observe(workspace, {attributes:true,attributeFilter:['class']});
  signal.addEventListener('abort', () => { observer.disconnect(); clearInterval(timer); }, {once: true});
  refresh(false);
}
