import {FEISHU_TEXT_BG_FILLS, FEISHU_TEXT_INKS} from './document-word-table.js?v=6';

const ICONS = {
  textT: '<path d="M3.2 3.3h9.6M3.2 3.3v1.6M12.8 3.3v1.6M8 3.3v9.4M5.8 12.7h4.4"/>',
  alignLeftBar: '<path d="M2.2 3.2h11.6M2.2 6.4h8.2M2.2 9.6h11.6M2.2 12.8h8.2"/>',
  alignCenterBar: '<path d="M2.2 3.2h11.6M3.9 6.4h8.2M2.2 9.6h11.6M3.9 12.8h8.2"/>',
  alignRightBar: '<path d="M2.2 3.2h11.6M5.6 6.4h8.2M2.2 9.6h11.6M5.6 12.8h8.2"/>',
  alignJustifyBar: '<path d="M2.2 3.2h11.6M2.2 6.4h11.6M2.2 9.6h11.6M2.2 12.8h11.6"/>',
  alignLeft: '<path d="M2.5 3.8h11M2.5 8h7.4M2.5 12.2h11"/>',
  alignCenter: '<path d="M2.5 3.8h11M4.3 8h7.4M2.5 12.2h11"/>',
  alignRight: '<path d="M2.5 3.8h11M6.1 8h7.4M2.5 12.2h11"/>',
  alignJustify: '<path d="M2.5 3.8h11M2.5 8h11M2.5 12.2h11"/>',
  indentMore: '<path d="M6.5 3.8h7M6.5 8h7M2.5 12.2h11M2.5 5.4 5 7.9 2.5 10.4"/>',
  indentLess: '<path d="M6.5 3.8h7M6.5 8h7M2.5 12.2h11M5 5.4 2.5 7.9 5 10.4"/>',
  vAlignTop: '<path d="M2.8 3.1h10.4M8 13.1V5.6M5.2 8.2 8 5.4l2.8 2.8"/>',
  vAlignMiddle: '<path d="M2.8 8h10.4M8 2.2v3.7M6 4.1 8 6.1l2-2M8 13.8v-3.7M6 11.9 8 9.9l2 2"/>',
  vAlignBottom: '<path d="M2.8 12.9h10.4M8 2.9v7.5M5.2 7.8 8 10.6l2.8-2.8"/>',
  bold: '<path d="M4.6 3.1h4.1a2.4 2.4 0 0 1 0 4.8H4.6zM4.6 7.9h4.6a2.5 2.5 0 0 1 0 5H4.6z"/>',
  strike: '<path d="M3.4 8h9.2M11.1 5.1c-.3-1.2-1.4-2-3.1-2-1.8 0-3 .9-3 2.2 0 1 .6 1.6 1.8 2M4.8 10.7c.4 1.3 1.6 2.2 3.3 2.2 1.9 0 3.2-1 3.2-2.4 0-.7-.3-1.2-.8-1.6"/>',
  italic: '<path d="M6.4 3.2h5.2M4.4 12.8h5.2M9.2 3.2 6.8 12.8"/>',
  underline: '<path d="M4.3 3v4.8a3.7 3.7 0 0 0 7.4 0V3M3.2 13.3h9.6"/>',
  link: '<path d="M6.6 9.4 9.4 6.6M5.8 10.6 4.7 11.7a2.3 2.3 0 0 1-3.2-3.2l2.1-2.1a2.3 2.3 0 0 1 3.2 0M10.2 5.4l1.1-1.1a2.3 2.3 0 0 1 3.2 3.2l-2.1 2.1a2.3 2.3 0 0 1-3.2 0"/>',
  code: '<path d="m4.8 4.8-3.2 3.2 3.2 3.2M11.2 4.8 14.4 8l-3.2 3.2M9.2 2.8 6.8 13.2"/>',
  apps: '<rect x="2.2" y="2.4" width="4.4" height="4.4" rx="1"/><rect x="2.2" y="9.2" width="4.4" height="4.4" rx="1"/><rect x="9.1" y="9.2" width="4.4" height="4.4" rx="1"/><path d="m11.3 2 2.5 2.5-2.5 2.5-2.5-2.5z"/>',
  share: '<path d="M2.2 3.5h11.2M2.2 7.2h7.6M2.2 10.9h4.4M8.2 13.1c.5-2.1 2-3.4 4.8-3.4M11 7.8l2.4 1.9-2.4 2"/>',
  comment: '<path d="M2.5 3.1h11a1.1 1.1 0 0 1 1.1 1.1v6.8a1.1 1.1 0 0 1-1.1 1.1H9.7L8 13.8l-1.7-1.7H2.5a1.1 1.1 0 0 1-1.1-1.1V4.2a1.1 1.1 0 0 1 1.1-1.1zM5.6 7.5h4.8"/>',
  chevronDown: '<path d="M4.2 6.2 8 10l3.8-3.8"/>',
  chevronRight: '<path d="M6.2 4.2 10 8l-3.8 3.8"/>',
  check: '<path d="M3.2 8.2 6.5 11.5 12.8 4.8"/>',
  ol: '<path d="M6.4 4h7.2M6.4 8h7.2M6.4 12h7.2M2.6 3.5h1v2.2M2.4 7.3c.3-.4 1.5-.4 1.5.4 0 .5-.8.9-1.5 1.5h1.6M2.4 11.1c.5-.3 1.5-.2 1.5.5 0 .4-.4.6-.8.6.5 0 .9.3.9.7 0 .6-1 .8-1.6.4"/>',
  ul: '<path d="M6.4 4h7.2M6.4 8h7.2M6.4 12h7.2"/><circle cx="3.2" cy="4" r="0.9" fill="currentColor" stroke="none"/><circle cx="3.2" cy="8" r="0.9" fill="currentColor" stroke="none"/><circle cx="3.2" cy="12" r="0.9" fill="currentColor" stroke="none"/>',
  task: '<rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2"/><path d="m5.5 8.1 1.8 1.9 3.4-3.7"/>',
  codeBlock: '<path d="M6 3.2c-1 0-1.5.6-1.5 1.5v1.9c0 .7-.4 1.4-1.2 1.4.8 0 1.2.7 1.2 1.4v1.9c0 .9.5 1.5 1.5 1.5M10 3.2c1 0 1.5.6 1.5 1.5v1.9c0 .7.4 1.4 1.2 1.4-.8 0-1.2.7-1.2 1.4v1.9c0 .9-.5 1.5-1.5 1.5"/>',
  quote: '<path d="M3.2 3.8v8.4M6.4 5.5h6.4M6.4 8.5h6.4M6.4 11.5h4.2"/>',
  docSearch: '<circle cx="7.2" cy="7.2" r="4.5"/><path d="m10.6 10.6 3.1 3.1"/>',
  webSearch: '<circle cx="8" cy="8" r="5.6"/><ellipse cx="8" cy="8" rx="2.5" ry="5.6"/><path d="M2.6 8h10.8"/>',
  template: '<path d="M11.6 12.8H5a2.6 2.6 0 0 1-.4-5.2A3.6 3.6 0 0 1 11.4 6a2.8 2.8 0 0 1 2.3 2.7 2.8 2.8 0 0 1-2.1 4.1z"/><path d="M8.5 7.4v3.4M6.8 9.1h3.4"/>',
  translate: '<path d="M2.5 4.2h6.8M5.9 2.6v1.6M4.2 4.2c.4 2.1 1.6 3.8 3.6 4.8M7.6 4.2c-.6 2.1-2.1 3.8-4.4 4.8M8.8 13.4l2.4-6.4 2.4 6.4M9.6 11.4h3.2"/>',
  clear: '<path d="M3.2 3.4h9.6M8.2 3.4 5.8 12.6M10.4 9.8l3 3M13.4 9.8l-3 3"/>',
  sup: '<path d="M2.6 5.2 7.4 11.6M7.4 5.2 2.6 11.6M10.2 4.2c.4-.6 1.8-.6 1.8.4 0 .6-.9 1.1-1.8 1.8h2"/>',
  sub: '<path d="M2.6 4.4 7.4 10.8M7.4 4.4 2.6 10.8M10.2 10.4c.4-.6 1.8-.6 1.8.4 0 .6-.9 1.1-1.8 1.8h2"/>'
};

function makeSvg(key, className = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  svg.innerHTML = ICONS[key] || '';
  return svg;
}

function makeHeadingGlyph(suffix) {
  const wrap = document.createElement('span');
  wrap.className = 'word-tsel-h-glyph';
  wrap.setAttribute('aria-hidden', 'true');
  const h = document.createElement('span');
  h.textContent = 'H';
  const sub = document.createElement('sub');
  sub.textContent = String(suffix);
  wrap.append(h, sub);
  return wrap;
}

function makeStyleIcon(val) {
  if (val === 'p') return makeSvg('textT');
  if (val === 'hn') return makeHeadingGlyph('n');
  if (/^h[1-6]$/.test(val)) return makeHeadingGlyph(val.slice(1));
  if (val === 'blockquote') return makeSvg('quote');
  if (val === 'ol') return makeSvg('ol');
  if (val === 'ul') return makeSvg('ul');
  if (val === 'task') return makeSvg('task');
  if (val === 'pre') return makeSvg('codeBlock');
  return makeSvg('textT');
}

function normalizeHex(val) {
  const raw = String(val || '').trim().toLowerCase();
  if (!raw || raw === 'transparent' || raw === 'rgba(0, 0, 0, 0)') return '';
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-f]{3}$/.test(raw)) return '#' + raw[1] + raw[1] + raw[2] + raw[2] + raw[3] + raw[3];
  const m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/.exec(raw);
  if (!m) return '';
  return '#' + [m[1], m[2], m[3]].map(n => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')).join('');
}

function toggleCode(page, range) {
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root.nodeType === Node.TEXT_NODE ? root.parentElement : root, NodeFilter.SHOW_TEXT);
  const parts = [];
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.length || !range.intersectsNode(text) || text.parentElement.closest('pre,[contenteditable=false]')) continue;
    const start = text === range.startContainer ? range.startOffset : 0;
    const end = text === range.endContainer ? range.endOffset : text.length;
    if (end > start) parts.push({text, start, end});
  }
  if (!parts.length) return false;
  const remove = parts.every(part => part.text.parentElement.closest('code'));
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.end < part.text.length) part.text.splitText(part.end);
    if (part.start) part.text = part.text.splitText(part.start);
    const code = part.text.parentElement.closest('code');
    if (!remove && !code) {
      const wrapper = document.createElement('code');
      part.text.before(wrapper);
      wrapper.append(part.text);
    } else if (remove && code) {
      const after = document.createRange();
      after.selectNodeContents(code);
      after.setStartAfter(part.text);
      const tail = after.extractContents(), parents = [];
      for (let el = part.text.parentElement; el !== code; el = el.parentElement) parents.push(el.cloneNode(false));
      let selected = part.text;
      for (const clone of parents) { clone.append(selected); selected = clone; }
      code.after(selected);
      if (tail.textContent || tail.querySelector('br,img,input')) {
        const right = code.cloneNode(false);
        right.append(tail);
        selected.after(right);
      }
      if (!code.textContent && !code.querySelector('br,img,input')) code.remove();
    }
  }
  if (!page.contains(parts[0].text)) return false;
  const selection = getSelection();
  selection.setBaseAndExtent(parts[0].text, 0, parts.at(-1).text, parts.at(-1).text.length);
  return true;
}

export function mountSelectionTools({floating, page, tools, restore, selection, command, changed, signal, onBlockAction, onFind}) {
  let saved = null, opener = null, popup = null, subPopup = null, subCloseTimer = 0;
  const cmdToggle = new Map();
  let quickColor = {type: 'bg', color: '#ffa53d', ink: '#1f2329', badgeBg: '#ffa940'};

  const tooltip = document.createElement('div');
  tooltip.className = 'word-tsel-tooltip';
  tooltip.hidden = true;
  tooltip.setAttribute('role', 'tooltip');
  (floating.parentElement || document.body).append(tooltip);

  function hideTooltip() {
    tooltip.hidden = true;
  }

  function showTooltip(btn) {
    if (!btn || popup || btn.disabled) { hideTooltip(); return; }
    const tip = btn.dataset.tip;
    if (!tip) { hideTooltip(); return; }
    const shortcut = btn.dataset.shortcut || '';
    tooltip.replaceChildren();
    const labelSpan = document.createElement('span');
    labelSpan.textContent = tip;
    tooltip.append(labelSpan);
    if (shortcut) {
      const kbd = document.createElement('span');
      kbd.className = 'word-tsel-tip-kbd';
      kbd.textContent = shortcut;
      tooltip.append(kbd);
    }
    tooltip.hidden = false;
    const br = btn.getBoundingClientRect();
    const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
    const left = Math.max(8, Math.min(br.left + br.width / 2 - tw / 2, innerWidth - tw - 8));
    const above = br.top - th - 8 >= 6;
    tooltip.style.left = left + 'px';
    tooltip.style.top = (above ? br.top - th - 8 : br.bottom + 8) + 'px';
    tooltip.dataset.placement = above ? 'top' : 'bottom';
  }

  function closeSub() {
    clearTimeout(subCloseTimer);
    subPopup?.remove();
    subPopup = null;
    popup?.querySelector('.is-sub-open')?.classList.remove('is-sub-open');
  }

  function close() {
    closeSub();
    hideTooltip();
    popup?.remove();
    popup = null;
    opener?.setAttribute('aria-expanded', 'false');
    opener = null;
  }

  function topBlockOf(range) {
    let el = range?.startContainer;
    if (el?.nodeType === 3) el = el.parentElement;
    while (el && el !== page && el.parentElement !== page) el = el.parentElement;
    return el?.parentElement === page ? el : null;
  }

  function cellOf(range) {
    const el = range?.startContainer?.nodeType === 1 ? range.startContainer : range?.startContainer?.parentElement;
    const td = el?.closest?.('td,th');
    return td && page.contains(td) ? td : null;
  }

  function useRange(run) {
    if (!saved || !page.isContentEditable || !page.contains(saved.commonAncestorContainer)) return;
    const range = saved.cloneRange();
    close();
    restore(range);
    run(range);
    const current = selection();
    if (current && !current.collapsed) saved = current;
  }

  function addSep(full = false) {
    const sep = document.createElement('span');
    sep.className = full ? 'word-tbar-sep is-full' : 'word-tbar-sep';
    sep.setAttribute('aria-hidden', 'true');
    floating.append(sep);
    return sep;
  }

  function addBtn({format, tip, shortcut = '', className = '', isMenu = false, parent = floating, onClick}) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'word-selection-action' + (className ? ' ' + className : '');
    if (format) button.dataset.format = format;
    button.dataset.tip = tip;
    if (shortcut) button.dataset.shortcut = shortcut;
    button.setAttribute('aria-label', '选区' + (format || tip));
    button.onmousedown = e => e.preventDefault();
    button.onpointerenter = () => showTooltip(button);
    button.onpointerleave = () => hideTooltip();
    button.onblur = () => hideTooltip();
    if (isMenu) {
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
    }
    button.onclick = () => { hideTooltip(); onClick(button); };
    parent.append(button);
    return button;
  }

  function placePopup(anchorEl, align = 'start') {
    const bounds = floating.getBoundingClientRect(), anchor = anchorEl.getBoundingClientRect();
    const w = popup.offsetWidth || 186, h = popup.offsetHeight || 200;
    const idealLeft = align === 'center' ? anchor.left + anchor.width / 2 - w / 2 : anchor.left;
    const clampedLeft = Math.max(8, Math.min(idealLeft, innerWidth - w - 8));
    popup.style.left = (clampedLeft - bounds.left) + 'px';
    if (bounds.bottom + h + 10 > innerHeight && bounds.top > h + 10) {
      popup.style.top = '';
      popup.style.bottom = 'calc(100% + 8px)';
    } else {
      popup.style.bottom = '';
      popup.style.top = 'calc(100% + 8px)';
    }
  }

  function openMenu(button, extraClass, build, {align = 'start', anchorEl = button} = {}) {
    if (!saved) return;
    const same = opener === button && Boolean(popup);
    close();
    if (same) return;
    popup = document.createElement('div');
    popup.className = 'word-selection-menu' + (extraClass ? ' ' + extraClass : '');
    popup.setAttribute('role', 'menu');
    popup.setAttribute('aria-label', button.dataset.tip || button.getAttribute('aria-label') || '');
    opener = button;
    button.setAttribute('aria-expanded', 'true');
    build(popup);
    floating.append(popup);
    placePopup(anchorEl, align);
  }

  function popItem(parent, label, run, {icon = null, active = false, disabled = false, hasSub = false} = {}) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'word-tsel-menu-item' + (active ? ' is-active' : '');
    item.setAttribute('role', active ? 'menuitemradio' : 'menuitem');
    if (active) {
      item.setAttribute('aria-current', 'true');
      item.setAttribute('aria-checked', 'true');
    }
    if (disabled) item.disabled = true;
    if (icon) {
      const wrap = document.createElement('span');
      wrap.className = 'word-tsel-item-icon';
      wrap.append(typeof icon === 'string' ? makeSvg(icon) : icon);
      item.append(wrap);
    }
    const textSpan = document.createElement('span');
    textSpan.className = 'word-tsel-item-label';
    textSpan.textContent = label;
    item.append(textSpan);
    if (hasSub) {
      const tail = document.createElement('span');
      tail.className = 'word-tsel-item-tail';
      tail.append(makeSvg('chevronRight'));
      item.append(tail);
    } else if (active) {
      const check = document.createElement('span');
      check.className = 'word-tsel-item-check';
      check.append(makeSvg('check'));
      item.append(check);
    }
    item.onmousedown = e => e.preventDefault();
    if (run) item.onclick = () => useRange(run);
    parent.append(item);
    return item;
  }

  function popSep(parent) {
    const sep = document.createElement('div');
    sep.className = 'word-tsel-pop-sep';
    sep.setAttribute('role', 'separator');
    parent.append(sep);
  }

  const native = label => tools.querySelector('[aria-label="' + label + '"]');

  function applyBlockSelect(value) {
    const select = native('段落样式');
    if (!select) return;
    select.value = value;
    select.dispatchEvent(new Event('change'));
  }

  function applyAlignSelect(value) {
    const select = native('段落对齐');
    if (!select) return;
    select.value = value;
    select.dispatchEvent(new Event('change'));
  }

  function adjustIndent(range, delta) {
    const block = topBlockOf(range);
    if (!block) return;
    const cur = parseFloat(block.style.marginLeft) || 0;
    const next = Math.min(288, Math.max(0, cur + delta * 24));
    block.style.marginLeft = next ? next + 'pt' : '';
    changed();
  }

  // 1. T ▾ (文字样式 — 飞书原版图标菜单 + 其他标题 > 侧滑子菜单)
  const styleIconSlot = document.createElement('span');
  styleIconSlot.className = 'word-tsel-icon-slot';
  styleIconSlot.append(makeSvg('textT'));
  const styleBtn = addBtn({
    format: '文字样式', tip: '文字样式', className: 'word-tsel-dropdown', isMenu: true,
    onClick: btn => openMenu(btn, 'word-tsel-list word-tsel-style-menu', pop => {
      const curVal = native('段落样式')?.value || 'p';
      const mainEntries = [
        ['p', '正文', () => applyBlockSelect('p')],
        ['h1', '一级标题', () => applyBlockSelect('h1')],
        ['h2', '二级标题', () => applyBlockSelect('h2')],
        ['h3', '三级标题', () => applyBlockSelect('h3')],
        ['hn', '其他标题', null],
        ['ol', '有序列表', () => command('insertOrderedList')],
        ['ul', '无序列表', () => command('insertUnorderedList')],
        ['task', '任务', () => command('insertHTML', '<input type="checkbox" aria-label="完成待办"> &nbsp;')],
        ['pre', '代码块', () => command('formatBlock', 'pre')]
      ];
      const otherEntries = [
        ['h4', '四级标题', () => applyBlockSelect('h4')],
        ['h5', '五级标题', () => applyBlockSelect('h5')],
        ['h6', '六级标题', () => applyBlockSelect('h6')],
        ['blockquote', '引用', () => applyBlockSelect('blockquote')]
      ];
      const openSub = anchorItem => {
        clearTimeout(subCloseTimer);
        closeSub();
        anchorItem.classList.add('is-sub-open');
        subPopup = document.createElement('div');
        subPopup.className = 'word-selection-menu word-tsel-list word-tsel-submenu';
        subPopup.setAttribute('role', 'menu');
        for (const [val, label, fn] of otherEntries) {
          popItem(subPopup, label, fn, {icon: makeStyleIcon(val), active: curVal === val});
        }
        subPopup.onpointerenter = () => clearTimeout(subCloseTimer);
        subPopup.onpointerleave = () => { subCloseTimer = setTimeout(closeSub, 140); };
        floating.append(subPopup);
        const fr = floating.getBoundingClientRect();
        const pr = popup.getBoundingClientRect();
        const ir = anchorItem.getBoundingClientRect();
        const sw = subPopup.offsetWidth || 186, sh = subPopup.offsetHeight || 160;
        const absLeft = pr.right + sw + 10 <= innerWidth ? pr.right + 4 : Math.max(8, pr.left - sw - 4);
        const absTop = Math.max(8, Math.min(ir.top - 6, innerHeight - sh - 8));
        subPopup.style.left = (absLeft - fr.left) + 'px';
        subPopup.style.top = (absTop - fr.top) + 'px';
      };
      for (const [val, label, fn] of mainEntries) {
        if (val === 'hn') {
          const item = popItem(pop, label, null, {
            icon: makeStyleIcon('hn'),
            active: ['h4', 'h5', 'h6', 'blockquote'].includes(curVal),
            hasSub: true
          });
          item.onpointerenter = () => openSub(item);
          item.onpointerleave = () => { subCloseTimer = setTimeout(closeSub, 140); };
          item.onclick = e => { e.stopPropagation(); openSub(item); };
        } else {
          const item = popItem(pop, label, fn, {icon: makeStyleIcon(val), active: curVal === val});
          item.onpointerenter = () => closeSub();
        }
      }
    }, {align: 'start'})
  });
  styleBtn.append(styleIconSlot, makeSvg('chevronDown', 'word-tsel-chevron'));

  addSep();

  // 2. ≡ ▾ (段落对齐 — 飞书原版对齐图标 + 缩进 + 单元格垂直对齐)
  const alignIconSlot = document.createElement('span');
  alignIconSlot.className = 'word-tsel-icon-slot';
  alignIconSlot.append(makeSvg('alignLeftBar'));
  const alignBtn = addBtn({
    format: '段落对齐', tip: '对齐方式', className: 'word-tsel-dropdown', isMenu: true,
    onClick: btn => openMenu(btn, 'word-tsel-list word-tsel-align-menu', pop => {
      const curH = native('段落对齐')?.value || 'left';
      for (const [val, iconKey, label] of [
        ['left', 'alignLeft', '左对齐'],
        ['center', 'alignCenter', '居中对齐'],
        ['right', 'alignRight', '右对齐'],
        ['justify', 'alignJustify', '两端对齐']
      ]) {
        popItem(pop, label, () => applyAlignSelect(val), {icon: iconKey, active: curH === val});
      }
      popSep(pop);
      popItem(pop, '增加缩进', range => adjustIndent(range, 1), {icon: 'indentMore'});
      popItem(pop, '减少缩进', range => adjustIndent(range, -1), {icon: 'indentLess'});
      const td = cellOf(saved);
      if (td) {
        const curV = td.style.verticalAlign || 'top';
        popSep(pop);
        for (const [val, iconKey, label] of [
          ['top', 'vAlignTop', '顶部对齐'],
          ['middle', 'vAlignMiddle', '垂直居中'],
          ['bottom', 'vAlignBottom', '底部对齐']
        ]) {
          popItem(pop, label, () => { td.style.verticalAlign = val; changed(); }, {icon: iconKey, active: curV === val});
        }
      }
    }, {align: 'start'})
  });
  alignBtn.append(alignIconSlot, makeSvg('chevronDown', 'word-tsel-chevron'));

  addSep();

  // 3-6. B / S / I / U (飞书原版矢量图标)
  for (const [format, tip, shortcut, key, iconKey] of [
    ['粗体', '粗体', 'Ctrl + B', 'bold', 'bold'],
    ['删除线', '删除线', 'Ctrl + Shift + X', 'strikeThrough', 'strike'],
    ['斜体', '斜体', 'Ctrl + I', 'italic', 'italic'],
    ['下划线', '下划线', 'Ctrl + U', 'underline', 'underline']
  ]) {
    const b = addBtn({format, tip, shortcut, onClick: () => useRange(() => native(format).click())});
    b.append(makeSvg(iconKey));
    cmdToggle.set(key, b);
  }

  // 7. 🔗 链接
  const linkBtn = addBtn({
    format: '链接', tip: '链接', shortcut: 'Ctrl + K',
    onClick: () => useRange(() => native('链接').click())
  });
  linkBtn.append(makeSvg('link'));

  // 8. </> 行内代码
  const code = addBtn({
    format: '行内代码', tip: '代码', shortcut: 'Ctrl + Shift + C',
    onClick: () => useRange(range => { if (toggleCode(page, range)) changed(); })
  });
  code.append(makeSvg('code'));

  // 9. A | ▾ (飞书分体式字体颜色与背景控件：左侧橙黄色 A 方块一键应用，右侧 ▾ 展开双区色板)
  const colorSplit = document.createElement('div');
  colorSplit.className = 'word-tsel-color-split';
  const colorBadge = document.createElement('span');
  colorBadge.className = 'word-tsel-a-badge word-sel-a-badge';
  colorBadge.textContent = 'A';
  function syncQuickBadge() {
    colorBadge.style.backgroundColor = quickColor.badgeBg || '#ffa940';
    colorBadge.style.color = quickColor.ink || '#1f2329';
    colorBadge.style.borderColor = quickColor.badgeBg === '#ffffff' ? '#dee0e3' : 'transparent';
  }
  syncQuickBadge();

  const colorApplyBtn = addBtn({
    format: '文字颜色快捷应用', tip: '字体颜色与背景', className: 'word-tsel-color-apply', parent: colorSplit,
    onClick: () => useRange(() => {
      if (quickColor.type === 'ink') command('foreColor', quickColor.color);
      else command('hiliteColor', quickColor.color || 'transparent');
    })
  });
  colorApplyBtn.append(colorBadge);

  const colorArrowBtn = addBtn({
    format: '文字颜色', tip: '更多颜色', className: 'word-tsel-color-arrow', isMenu: true, parent: colorSplit,
    onClick: btn => openMenu(btn, 'word-tsel-palette word-selection-color-menu', pop => {
      const parentEl = saved?.startContainer?.nodeType === 1 ? saved.startContainer : saved?.startContainer?.parentElement;
      const computed = parentEl ? getComputedStyle(parentEl) : null;
      const activeInk = normalizeHex(computed?.color) || '#1f2329';
      const activeBg = normalizeHex(parentEl?.closest?.('span[style*="background"]')?.style.backgroundColor) || '';

      const inkCap = document.createElement('div');
      inkCap.className = 'word-tsel-pop-title';
      inkCap.textContent = '字体颜色';
      const inkGrid = document.createElement('div');
      inkGrid.className = 'word-tsel-swatches';
      for (const [label, hex] of FEISHU_TEXT_INKS) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'word-tsel-ink-swatch' + (activeInk === hex.toLowerCase() ? ' is-active' : '');
        sw.setAttribute('role', 'menuitem');
        sw.title = '字体颜色 · ' + label;
        sw.setAttribute('aria-label', '字体颜色 · ' + label);
        sw.textContent = 'A';
        sw.style.color = hex;
        sw.onmousedown = e => e.preventDefault();
        sw.onclick = () => {
          quickColor = {type: 'ink', color: hex, ink: hex, badgeBg: '#ffffff'};
          syncQuickBadge();
          useRange(() => command('foreColor', hex));
        };
        inkGrid.append(sw);
      }
      const bgCap = document.createElement('div');
      bgCap.className = 'word-tsel-pop-title word-tsel-pop-title-gap';
      bgCap.textContent = '背景颜色';
      const bgGrid = document.createElement('div');
      bgGrid.className = 'word-tsel-swatches';
      for (const [label, hex] of FEISHU_TEXT_BG_FILLS) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'word-tsel-swatch' + (activeBg === hex.toLowerCase() ? ' is-active' : '');
        sw.setAttribute('role', 'menuitem');
        sw.title = '背景颜色 · ' + label;
        sw.setAttribute('aria-label', '背景颜色 · ' + label);
        sw.style.backgroundColor = hex || '#ffffff';
        if (!hex) sw.dataset.empty = 'true';
        sw.onmousedown = e => e.preventDefault();
        sw.onclick = () => {
          quickColor = {type: 'bg', color: hex, ink: '#1f2329', badgeBg: hex || '#ffa940'};
          syncQuickBadge();
          useRange(() => command('hiliteColor', hex || 'transparent'));
        };
        bgGrid.append(sw);
      }
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'word-tsel-reset';
      reset.setAttribute('role', 'menuitem');
      reset.textContent = '恢复默认';
      reset.onmousedown = e => e.preventDefault();
      reset.onclick = () => {
        quickColor = {type: 'bg', color: '#ffa53d', ink: '#1f2329', badgeBg: '#ffa940'};
        syncQuickBadge();
        useRange(() => command('removeFormat'));
      };
      pop.append(inkCap, inkGrid, bgCap, bgGrid, reset);
    }, {align: 'center', anchorEl: colorSplit})
  });
  colorArrowBtn.append(makeSvg('chevronDown', 'word-tsel-chevron'));
  floating.append(colorSplit);

  // Full-height 42px Feishu vertical divider separating formatting section from actions section
  addSep(true);

  // 10. ⊞◇ (更多操作 — 飞书原版四方格+菱形图标)
  const moreBtn = addBtn({
    format: '更多', tip: '更多操作', isMenu: true,
    onClick: btn => openMenu(btn, 'word-tsel-list word-tsel-more-menu', pop => {
      const selectedText = (saved?.toString() || '').trim().slice(0, 120);
      popItem(pop, '复制选区链接', range => { const b = topBlockOf(range); if (b) onBlockAction?.('link', b); }, {icon: 'link', disabled: !onBlockAction});
      popItem(pop, '文档内搜索', () => { onFind?.(moreBtn, selectedText); }, {icon: 'docSearch', disabled: !onFind});
      popItem(pop, '网页搜索', () => {
        const url = selectedText ? 'https://www.bing.com/search?q=' + encodeURIComponent(selectedText) : 'https://www.bing.com/';
        window.open(url, '_blank', 'noopener,noreferrer');
      }, {icon: 'webSearch'});
      popItem(pop, '保存为模板', range => { const b = topBlockOf(range); if (b) onBlockAction?.('template', b); }, {icon: 'template', disabled: !onBlockAction});
      popSep(pop);
      popItem(pop, '翻译', range => { const b = topBlockOf(range); if (b) onBlockAction?.('translate', b); }, {icon: 'translate', disabled: !onBlockAction});
      popItem(pop, '上标', () => command('superscript'), {icon: 'sup'});
      popItem(pop, '下标', () => command('subscript'), {icon: 'sub'});
      popItem(pop, '清除格式', () => command('removeFormat'), {icon: 'clear'});
    }, {align: 'start'})
  });
  moreBtn.append(makeSvg('apps'));

  // 11. ≡↘ (分享 — 飞书原版三横线+右弯箭头)
  const shareBtn = addBtn({
    format: '分享', tip: '分享',
    onClick: () => useRange(range => {
      const b = topBlockOf(range);
      if (b) onBlockAction?.('share', b);
    })
  });
  shareBtn.append(makeSvg('share'));

  // 12. 💬 (评论 — 飞书原版评论气泡图标)
  const commentBtn = addBtn({
    format: '批注', tip: '评论', shortcut: 'Ctrl + Alt + M',
    onClick: () => useRange(() => native('批注').click())
  });
  commentBtn.append(makeSvg('comment'));

  floating.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      const previous = opener;
      close();
      previous?.focus({preventScroll: true});
    }
    if (popup && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const items = [...popup.querySelectorAll('button:enabled')], i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus({preventScroll: true});
    }
  }, {signal});

  signal.addEventListener('abort', () => {
    close();
    tooltip.remove();
  }, {once: true});

  return {
    setRange(range) {
      saved = range;
      for (const [key, button] of cmdToggle) button.setAttribute('aria-pressed', String(document.queryCommandState(key)));
      const parent = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      code.setAttribute('aria-pressed', String(Boolean(parent.closest('code'))));
      const curStyle = native('段落样式')?.value || 'p';
      styleIconSlot.replaceChildren(makeStyleIcon(curStyle));
      const curAlign = native('段落对齐')?.value || 'left';
      alignIconSlot.replaceChildren(makeSvg(
        curAlign === 'center' ? 'alignCenterBar' : curAlign === 'right' ? 'alignRightBar' : curAlign === 'justify' ? 'alignJustifyBar' : 'alignLeftBar'
      ));
      shareBtn.disabled = !onBlockAction;
    },
    close,
  };
}
