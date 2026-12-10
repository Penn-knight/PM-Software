const componentKinds = [
  {key:'metric', name:'指标卡', icon:'<rect x="2.5" y="4.5" width="27" height="23" rx="5" fill="none" stroke="currentColor" stroke-opacity=".38"/><path d="M8 11h9" stroke="currentColor" stroke-opacity=".35" stroke-width="2" stroke-linecap="round"/><text x="7" y="22" font-family="system-ui,sans-serif" font-size="10" font-weight="700" fill="currentColor">123</text>'},
  {key:'column', name:'柱状图', icon:'<rect x="3" y="4" width="6" height="24" rx="2"/><rect x="13" y="15" width="6" height="13" rx="2" opacity=".45"/><rect x="23" y="9" width="6" height="19" rx="2" opacity=".7"/>'},
  {key:'line', name:'折线图', icon:'<path d="m2 19 5-4 6 6 7-15 5 10 5-3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="m2 24 6-4 6 6 7-10 5 5 4-1" fill="none" stroke="currentColor" stroke-width="2" opacity=".3"/>'},
  {key:'bar', name:'条形图', icon:'<rect x="3" y="5" width="17" height="5" rx="2" opacity=".45"/><rect x="3" y="14" width="26" height="5" rx="2"/><rect x="3" y="23" width="12" height="5" rx="2" opacity=".65"/>'},
  {key:'area', name:'面积图', icon:'<path d="M2 21 8 15l6 2 8-11 8 5v16H2Z" opacity=".23"/><path d="m2 21 6-6 6 2 8-11 8 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'},
  {key:'pie', name:'饼图', icon:'<circle cx="16" cy="16" r="13" opacity=".23"/><path d="M16 3a13 13 0 0 1 13 13H16Z"/>'},
  {key:'donut', name:'环形图', icon:'<circle cx="16" cy="16" r="10" fill="none" stroke="currentColor" stroke-width="5" opacity=".23"/><path d="M16 6a10 10 0 0 1 10 10" fill="none" stroke="currentColor" stroke-width="5"/>'},
  {key:'table', name:'表格', icon:'<rect x="3" y="5" width="26" height="23" rx="3" fill="none" stroke="currentColor" stroke-opacity=".45"/><path d="M3 8a3 3 0 0 1 3-3h20a3 3 0 0 1 3 3v3H3Z"/><path d="M3 17h26M3 22h26M13 11v17" fill="none" stroke="currentColor" stroke-opacity=".3"/>'},
];

const searchIcon = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4" stroke-linecap="round"/></svg>';
const closeIcon = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m5 5 10 10m0-10L5 15" stroke-linecap="round"/></svg>';
const backIcon = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m12 4-6 6 6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function openInstrumentCardPicker({anchor, entries, isFull, add, onClose}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'instrument-card-picker';
  dialog.setAttribute('aria-label', '添加卡片');
  dialog.innerHTML = `<div class="instrument-picker-header">
    <label class="instrument-picker-search">${searchIcon}<input type="search" placeholder="搜索组件或项目指标" aria-label="搜索组件或项目指标" autocomplete="off"></label>
    <button type="button" data-picker-close aria-label="关闭">${closeIcon}</button></div>
    <div class="instrument-picker-body"></div><p class="instrument-picker-status" role="status"></p>`;
  const input = dialog.querySelector('input');
  const body = dialog.querySelector('.instrument-picker-body');
  const status = dialog.querySelector('[role="status"]');
  const kinds = componentKinds.filter(kind => entries.some(entry => entry.kind === kind.key));
  const byKind = new Map(kinds.map(kind => [kind.key, kind]));
  const byType = new Map(entries.map(entry => [entry.type, entry]));
  let selectedKind;

  function section(title, className) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    const choices = document.createElement('div');
    choices.className = className;
    section.append(heading, choices);
    body.append(section);
    return choices;
  }
  function choice(label, kind) {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = `<svg class="instrument-picker-icon" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">${kind.icon}</svg>`;
    const name = document.createElement('span');
    name.textContent = label;
    button.append(name);
    return button;
  }
  function render() {
    const query = input.value.trim().toLowerCase();
    const full = isFull();
    body.replaceChildren();
    if (full) status.textContent = '已达到 64 张卡片上限';
    if (query || selectedKind) {
      const matches = entries.filter(({kind, name}) => query
        ? `${name} ${byKind.get(kind).name}`.toLowerCase().includes(query)
        : kind === selectedKind);
      if (!query) {
        const back = document.createElement('button');
        back.type = 'button';
        back.dataset.pickerBack = '';
        back.innerHTML = backIcon + '组件类型';
        body.append(back);
      }
      if (!matches.length) {
        const empty = document.createElement('p');
        empty.className = 'instrument-picker-empty';
        empty.textContent = '没有找到匹配的组件或项目指标';
        body.append(empty);
        return;
      }
      const choices = section(query ? '搜索结果' : byKind.get(selectedKind).name, 'instrument-picker-results');
      for (const entry of matches) {
        const button = choice(entry.name, byKind.get(entry.kind));
        button.dataset.addCardType = entry.type;
        button.disabled = full;
        choices.append(button);
      }
    } else {
      for (const [label, group] of [['图表', kinds.filter(kind => kind.key !== 'table')], ['视图', kinds.filter(kind => kind.key === 'table')]]) {
        if (!group.length) continue;
        const choices = section(label, 'instrument-picker-kinds');
        for (const kind of group) {
          const button = choice(kind.name, kind);
          button.dataset.pickerKind = kind.key;
          choices.append(button);
        }
      }
    }
  }

  function position() {
    const rect = anchor.getBoundingClientRect();
    const gutter = 8;
    const below = window.innerHeight - rect.bottom - gutter * 2;
    const above = rect.top - gutter * 2;
    const opensAbove = below < 230 && above > below;
    dialog.style.maxHeight = Math.max(0, opensAbove ? above : below) + 'px';
    dialog.style.top = (opensAbove ? rect.top - gutter - dialog.offsetHeight : rect.bottom + gutter) + 'px';
    dialog.style.left = Math.max(gutter, Math.min(rect.right - dialog.offsetWidth,
      document.documentElement.clientWidth - dialog.offsetWidth - gutter)) + 'px';
  }
  function dismiss(restoreFocus = true) {
    dialog.close();
    if (restoreFocus && anchor.isConnected) anchor.focus({preventScroll:true});
  }
  dialog.addEventListener('click', event => {
    if (event.target.closest('[data-picker-close]')) return dismiss();
    if (event.target.closest('[data-picker-back]')) {
      const previous = selectedKind;
      selectedKind = undefined;
      status.textContent = '';
      render();
      body.querySelector(`[data-picker-kind="${previous}"]`)?.focus();
    } else if (event.target.closest('[data-picker-kind]')) {
      selectedKind = event.target.closest('[data-picker-kind]').dataset.pickerKind;
      status.textContent = '';
      render();
      (body.querySelector('[data-add-card-type]:enabled') || body.querySelector('[data-picker-back]')).focus();
    } else {
      const item = event.target.closest('[data-add-card-type]');
      if (!item) return;
      const entry = byType.get(item.dataset.addCardType);
      if (!entry) return;
      const error = add(entry.type);
      status.textContent = error || `已添加「${entry.name}」`;
      if (isFull()) {
        render();
        (body.querySelector(`[data-add-card-type="${entry.type}"]:enabled`) || input).focus();
      }
    }
    position();
  });
  input.addEventListener('input', () => {
    selectedKind = undefined;
    status.textContent = '';
    render();
    position();
  });
  dialog.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.target === input && event.key === 'ArrowDown') {
      event.preventDefault();
      body.querySelector('button:enabled')?.focus();
    } else if (event.target === input && event.key === 'Enter' && input.value.trim()) {
      event.preventDefault();
      body.querySelector('[data-add-card-type]:enabled')?.click();
    }
  });
  const events = new AbortController();
  const listen = (element, name, listener, capture = false) =>
    element.addEventListener(name, listener, {capture, signal:events.signal});
  function outside(event) {
    if (dialog.open && !dialog.contains(event.target) && !anchor.contains(event.target)) dismiss(false);
  }
  listen(document, 'pointerdown', outside, true);
  listen(document, 'focusin', outside);
  listen(window, 'resize', position);
  listen(document, 'scroll', event => { if (!dialog.contains(event.target)) position(); }, true);
  dialog.addEventListener('close', () => {
    events.abort();
    dialog.remove();
    onClose(dialog);
  }, {once:true});
  render();
  document.body.append(dialog);
  dialog.show();
  position();
  input.focus({preventScroll:true});
  return dialog;
}
