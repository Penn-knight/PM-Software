import {openInstrumentCardPicker} from './instrument-card-picker.js?v=3';
import {openMacPrompt} from './mac-dialog.js?v=2';

const metrics = [
  ['risk', '风险事项'], ['open-tasks', '未完成任务'], ['open-bugs', '未关闭缺陷'], ['pending-cases', '待评审用例'],
  ['bug-close-rate', '缺陷关闭率'], ['critical-bugs', '致命 / 严重缺陷'], ['task-completion', '任务完成率'], ['case-pass-rate', '用例通过率'],
];
const charts = [
  ['task-progress', '任务进展', 'column'], ['bug-trend', '缺陷趋势', 'line'],
  ['bug-distribution', '缺陷分布', 'donut'], ['case-summary', '用例情况', 'bar'],
];
const optionalCharts = [
  ['task-status-pie', '任务状态占比', 'pie'], ['bug-trend-area', '缺陷趋势面积图', 'area'],
  ['task-priority-bars', '任务优先级分布', 'bar'], ['case-execution-columns', '用例执行结果', 'column'],
];
const allCharts = [...charts, ...optionalCharts];
const catalog = new Map([...metrics, ...allCharts, ['risk-table', '风险事项表']]);
const chartKinds = new Map(allCharts.map(([type, , kind]) => [type, kind]));
function cardPickerKind(type) {
  return type === 'risk-table' ? 'table' : chartKinds.get(type) || 'metric';
}
const maxCards = 64;
const maxRows = 1024;
const columns = 12;
const minHeight = 2;
const rowHeight = 58;
const makeCard = (type, x, y, w, h) => ({id:type, type, x, y, w, h});
export const DEFAULT_INSTRUMENT_CARDS = [
  ...metrics.map(([type], i) => makeCard(type, i % 4 * 3, Math.floor(i / 4) * 2, 3, 2)),
  ...charts.map(([type], i) => makeCard(type, i % 2 * 6, i < 2 ? 4 : 9, 6, i < 2 ? 5 : 6)),
  makeCard('risk-table', 0, 15, 12, 3),
];

export function desiredDetailsRows(baseH, rowCount) {
  if (rowCount <= 1) return baseH;
  const needed = Math.min(11, Math.ceil((102 + Math.min(rowCount, 10) * 50) / rowHeight));
  return Math.max(baseH, needed);
}
const styleByType = new Map([
  ...metrics.map(([type], i) => [type, i < 4 ? 'instrument-metrics' : 'release-health-grid']),
  ...allCharts.map(([type]) => [type, 'instrument-grid']),
  ['risk-table', 'instrument-details'],
]);

export function normalizeInstrumentCards(cards) {
  // Legacy one-row cards need room for the two-row minimum. Only push a
  // colliding card down; a saved gap is part of the user's layout.
  const bottoms = Array(columns).fill(0);
  const adjusted = new Map();
  for (const card of [...cards].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const end = card.x + card.w;
    const y = Math.max(card.y, ...bottoms.slice(card.x, end));
    const h = Math.max(minHeight, card.h);
    if (y + h > maxRows) return cards;
    bottoms.fill(y + h, card.x, end);
    if (y !== card.y || h !== card.h) adjusted.set(card, {...card, y, h});
  }
  return adjusted.size ? cards.map(card => adjusted.get(card) ?? card) : cards;
}

export function gridMarkup(cards, renderCard) {
  const valid = cards.filter(({id, type, x, y, w, h}) =>
    catalog.has(type) && /^[a-zA-Z0-9_-]+$/.test(id) && [x,y,w,h].every(Number.isSafeInteger)
    && x >= 0 && w > 0 && x + w <= columns && y >= 0 && h > 0);
  const slots = normalizeInstrumentCards(valid).map(card => {
    const {id, type, x, y, w, h} = card;
    const body = renderCard(type, id, card);
    return `<div class="grid-stack-item instrument-card-slot" data-card-type="${type}" data-card-id="${id}" data-card-kind="${cardPickerKind(type)}"
      gs-id="${id}" gs-x="${x}" gs-y="${y}" gs-w="${w}" gs-h="${h}" gs-min-h="${Math.min(minHeight,h)}" gs-max-h="120"
      gs-no-move="true" gs-no-resize="true" style="--card-x:${x};--card-y:${y};--card-w:${w};--card-h:${h}">
      <div class="grid-stack-item-content instrument-card-body ${styleByType.get(type)}">${body}</div></div>`;
  }).join('');
  return `<div class="grid-stack instrument-card-canvas">${slots}</div>${cards.length ? '' : '<p class="instrument-empty" data-layout-empty>暂未添加卡片</p>'}`;
}

const gripIcon = '<svg viewBox="0 0 20 12" aria-hidden="true" fill="currentColor"><path d="M5 3a1.25 1.25 0 1 1 0 2.5A1.25 1.25 0 0 1 5 3Zm5 0a1.25 1.25 0 1 1 0 2.5A1.25 1.25 0 0 1 10 3Zm5 0a1.25 1.25 0 1 1 0 2.5A1.25 1.25 0 0 1 15 3ZM5 7a1.25 1.25 0 1 1 0 2.5A1.25 1.25 0 0 1 5 7Zm5 0a1.25 1.25 0 1 1 0 2.5A1.25 1.25 0 0 1 10 7Zm5 0a1.25 1.25 0 1 1 0 2.5A1.25 1.25 0 0 1 15 7Z"/></svg>';
const minusIcon = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 8h8"/></svg>';
const moreIcon = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><circle cx="8" cy="3.5" r="1.1"/><circle cx="8" cy="8" r="1.1"/><circle cx="8" cy="12.5" r="1.1"/></svg>';
const slotSelector = '.instrument-card-slot[data-card-id]';

function intersects(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function placement(cards, type) {
  const standard = DEFAULT_INSTRUMENT_CARDS.find(card => card.type === type)
    ?? (chartKinds.has(type) ? makeCard(type, 0, 0, 6, 5) : null);
  if (!standard || cards.length >= maxCards) return null;
  const id = Array.from(crypto.getRandomValues(new Uint32Array(3)), value => value.toString(36)).join('-');
  const card = {...standard, id:'card-' + id};
  // An addition uses the next available area without moving existing cards.
  for (const y of [...new Set([0, ...cards.map(item => item.y + item.h)])].sort((a,b) => a-b)) {
    for (let x = 0; x + card.w <= columns; x++) {
      Object.assign(card, {x, y});
      if (y + card.h <= maxRows && !cards.some(item => intersects(item, card))) return card;
    }
  }
  return null;
}

export function createInstrumentCardLayout(root, {addButton, getCards:readCards, canEdit, onChange, onAdjustmentEnd = () => {}}) {
  let grid, canvas, resizeObserver, selectedID, dialog, disposed = false;
  let openMetricMenu;
  let editable = false;
  let lastAutoRowCount = 0;
  const transientHeights = new Map();
  const events = new AbortController();
  const listen = (element, event, listener, options) => element?.addEventListener(event, listener, {...options, signal:events.signal});
  const selectedSlot = () => Array.from(canvas?.querySelectorAll(slotSelector) || []).find(slot => slot.dataset.cardId === selectedID);
  const getCards = () => normalizeInstrumentCards(readCards());

  function enableSelection(slot, enabled) {
    slot.classList.toggle('is-selected', enabled);
    slot.querySelector('[data-card-move]')?.setAttribute('aria-pressed', String(enabled));
    if (grid) {
      grid.movable(slot, enabled);
      grid.resizable(slot, enabled);
    }
  }

  function select(slot) {
    if (!canEdit()) slot = null;
    const previous = selectedSlot();
    if (previous && previous !== slot) enableSelection(previous, false);
    selectedID = slot?.dataset.cardId;
    if (slot && !slot.classList.contains('is-selected')) enableSelection(slot, true);
  }

  function controls(slot) {
    const name = slot.querySelector('.instrument-metric-label')?.textContent || catalog.get(slot.dataset.cardType);
    slot.insertAdjacentHTML('beforeend', `<span class="instrument-layout-frame" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
      <span role="button" tabindex="0" class="instrument-layout-grip" data-card-move aria-pressed="false">${gripIcon}</span>`);
    const grip = slot.querySelector('[data-card-move]');
    grip.setAttribute('aria-label', `移动${name}卡片`);
    grip.title = `移动${name}卡片（选中后用方向键移动，Shift 加方向键调整大小）`;
    if (slot.dataset.cardKind === 'metric') {
      const id = 'instrument-metric-menu-' + slot.dataset.cardId;
      slot.querySelector('.instrument-metric-top').insertAdjacentHTML('beforeend',
        `<button type="button" class="instrument-metric-more" data-metric-more popovertarget="${id}" aria-haspopup="menu" aria-controls="${id}" title="更多操作">${moreIcon}</button>`);
      slot.querySelector('[data-metric-more]').setAttribute('aria-label', `${name}：更多操作`);
      slot.insertAdjacentHTML('beforeend', `<div id="${id}" popover="auto" role="menu" class="instrument-metric-menu">
        <button type="button" role="menuitem" data-metric-rename autofocus>重命名</button>
        <button type="button" role="menuitem" data-card-remove>删除</button></div>`);
      slot.querySelector('.instrument-metric-menu').setAttribute('aria-label', `${name}卡片操作`);
    } else {
      slot.insertAdjacentHTML('beforeend', `<button type="button" class="instrument-layout-remove" data-card-remove aria-label="移除${name}卡片" title="移除卡片">${minusIcon}</button>`);
    }
  }

  function positionMetricMenu() {
    if (!openMetricMenu?.matches(':popover-open')) return;
    const anchor = openMetricMenu.parentElement.querySelector('[data-metric-more]').getBoundingClientRect();
    const {offsetWidth:width, offsetHeight:height} = openMetricMenu;
    const x = Math.min(anchor.right - width, document.documentElement.clientWidth - width - 4);
    const y = anchor.bottom + 4 + height <= window.innerHeight ? anchor.bottom + 4 : anchor.top - height - 4;
    openMetricMenu.style.left = Math.max(4, x) + 'px';
    openMetricMenu.style.top = Math.max(4, y) + 'px';
  }

  async function renameMetric(slot) {
    const id = slot.dataset.cardId;
    const defaultName = catalog.get(slot.dataset.cardType);
    const currentName = slot.querySelector('.instrument-metric-label').textContent;
    const more = slot.querySelector('[data-metric-more]');
    more.focus({preventScroll:true});
    const value = await openMacPrompt({
      title:'重命名卡片', label:'卡片名称', defaultValue:currentName, confirmText:'保存',
      validate(raw) {
        const title = raw.trim();
        if (!title) return '请输入卡片名称';
        return [...title].length > 80 ? '卡片名称最多 80 个字符' : '';
      },
    });
    if (value === null || disposed || !canEdit()) return;
    const title = value.trim();
    const cards = getCards();
    const target = cards.find(card => card.id === id);
    if (!target || currentName === title || (target.title || defaultName) === title) return;
    onChange(cards.map(card => card.id === id ? {...card, title} : card));
    canvas?.querySelector(`[data-card-id="${id}"] [data-metric-more]`)?.focus({preventScroll:true});
  }

  function destroyGrid() {
    transientHeights.clear();
    resizeObserver?.disconnect();
    grid?.destroy(false);
    grid = undefined;
    canvas = undefined;
  }

  function syncAutoHeight(rowCount = lastAutoRowCount) {
    lastAutoRowCount = Math.max(0, Number(rowCount) || 0);
    if (disposed || !canvas || canvas.classList.contains('is-adjusting')) return;
    const cards = getCards();
    const byID = new Map(cards.map(card => [card.id, card]));
    for (const slot of canvas.querySelectorAll('.instrument-card-slot[data-card-type="risk-table"]')) {
      const id = slot.dataset.cardId;
      const card = byID.get(id);
      if (!card || slot.classList.contains('is-selected')) continue;
      const hasBelow = cards.some(other =>
        other.id !== card.id
        && other.y >= card.y + card.h
        && other.x < card.x + card.w
        && other.x + other.w > card.x
      );
      const targetH = hasBelow ? card.h : desiredDetailsRows(card.h, lastAutoRowCount);
      const currentH = grid ? (slot.gridstackNode?.h ?? card.h) : Number(slot.getAttribute('gs-h') || card.h);
      if (targetH === card.h) transientHeights.delete(id);
      else transientHeights.set(id, {baseH:card.h, appliedH:targetH});
      if (currentH !== targetH) {
        if (grid) {
          grid.update(slot, {h:targetH});
        } else {
          slot.setAttribute('gs-h', String(targetH));
          slot.style.setProperty('--card-h', String(targetH));
        }
      }
    }
  }

  function commitPositions() {
    if (!grid || !canEdit()) return;
    const current = getCards();
    const count = grid.getColumn();
    const saved = new Map();
    grid.save(false, false, (visible, desktop) => saved.set(visible.id, {visible, desktop}));
    const next = normalizeInstrumentCards(current.map(card => {
      if (!saved.has(card.id) || (count < columns && card.id !== selectedID)) return card;
      const {visible, desktop} = saved.get(card.id);
      // Narrow screens wrap the same card widths (see arrangeCompact). Retain
      // the desktop width unless the user actually resized the visible card.
      const w = count < columns && visible.w === Math.min(card.w, count) ? card.w : visible.w;
      const x = Math.max(0, Math.min(desktop.x ?? 0, columns - w));
      const transient = transientHeights.get(card.id);
      const h = transient && visible.h === transient.appliedH && card.id !== selectedID ? transient.baseH : visible.h;
      if (card.id === selectedID && transient && visible.h !== transient.appliedH) transientHeights.delete(card.id);
      // The serialized widget omits its height when it matches minH.
      return {...card, x, y:Math.max(0,desktop.y ?? 0), w, h};
    }));
    if (next.some((card,index) => card.y + card.h > maxRows || next.slice(0,index).some(other => intersects(card,other)))) {
      grid.load(current.map(card => ({...card})));
      return;
    }
    if (next.some((card,i) => ['x','y','w','h'].some(key => card[key] !== current[i][key]))) onChange(next);
  }

  function bindGrid() {
    if (!globalThis.GridStack) return;
    grid = globalThis.GridStack.init({
      column:columns, cellHeight:rowHeight, margin:6, float:true, animate:false, maxRow:maxRows,
      handle:'[data-card-move]', resizable:{handles:'nw,ne,sw,se'}, alwaysShowResizeHandle:true,
    }, canvas);
    // Establish the canonical desktop layout before creating compact variants.
    function arrangeCompact(count, previousColumns, placed, nodes) {
      const cards = [...getCards()].sort((a,b) => a.y - b.y || a.x - b.x);
      let x = 0, y = 0, rowEnd = 0, sourceY, sourceEnd = 0;
      const byID = new Map(nodes.map(node => [node.id, node]));
      for (const card of cards) {
        const node = byID.get(card.id);
        if (card.y !== sourceY) {
          // Wrap cards for reading, but carry genuinely empty desktop rows
          // into the narrow view, including space above the first card.
          x = 0;
          y = rowEnd + Math.max(0, card.y - sourceEnd);
          sourceY = card.y;
        }
        sourceEnd = Math.max(sourceEnd, card.y + card.h);
        if (!node) continue;
        const w = Math.min(card.w, count);
        if (x + w > count) {
          x = 0;
          y = rowEnd;
        }
        Object.assign(node, {x, y, w});
        placed.push(node);
        rowEnd = Math.max(rowEnd, y + node.h);
        x += w;
      }
    }
    const adapt = () => {
      if (!canvas?.clientWidth || !grid) return;
      const width = canvas.clientWidth;
      const count = width < 600 ? 1 : width < 860 ? 6 : columns;
      if (count !== grid.getColumn()) {
        // A legal 12-column layout can be much taller when stacked on a phone.
        grid.opts.maxRow = grid.engine.maxRow = count === columns ? maxRows : maxRows * columns;
        grid.column(count, count < columns ? arrangeCompact : 'moveScale');
      }
    };
    adapt();
    resizeObserver = new ResizeObserver(adapt);
    resizeObserver.observe(canvas);
    grid.on('dragstart resizestart', () => canvas.classList.add('is-adjusting'));
    grid.on('dragstop resizestop', () => {
      const finished = grid;
      queueMicrotask(() => {
        if (grid !== finished || disposed) return;
        canvas.classList.remove('is-adjusting');
        commitPositions();
        onAdjustmentEnd();
      });
    });
  }

  function sync() {
    if (disposed) return;
    const nextCanvas = root.querySelector(':scope > .instrument-card-canvas');
    const permission = Boolean(canEdit());
    if (addButton) {
      addButton.hidden = !permission;
      addButton.disabled = !nextCanvas;
    }
    if (!permission || !nextCanvas) dialog?.close();
    if (nextCanvas === canvas && permission === editable) return;
    if (openMetricMenu?.matches(':popover-open')) openMetricMenu.hidePopover();
    openMetricMenu = undefined;
    const changedCanvas = canvas !== nextCanvas;
    if (changedCanvas) destroyGrid();
    else select(null);
    canvas = nextCanvas;
    editable = permission;
    if (!canvas) return;
    canvas.classList.toggle('is-editable', permission);
    if (!permission) selectedID = undefined;
    for (const slot of canvas.querySelectorAll(slotSelector)) {
      slot.classList.remove('is-selected');
      slot.querySelectorAll('.instrument-layout-frame,[data-card-move],.instrument-layout-remove,[data-metric-more],.instrument-metric-menu').forEach(control => control.remove());
      if (permission) controls(slot);
    }
    if (changedCanvas) bindGrid();
    syncAutoHeight();
    const slot = selectedSlot();
    if (slot) enableSelection(slot, true);
  }

  function openPicker() {
    if (!canEdit() || !canvas) return;
    if (dialog?.open) return dialog.close();
    addButton.setAttribute('aria-expanded', 'true');
    dialog = openInstrumentCardPicker({
      anchor:addButton,
      entries:[...catalog].map(([type, name]) => ({type, name, kind:cardPickerKind(type)})),
      isFull:() => getCards().length >= maxCards,
      add(type) {
        if (!canEdit() || !canvas) return '你已没有调整此项目卡片的权限。';
        const current = getCards();
        const card = placement(current, type);
        if (!card) return '当前布局空间已满，请先缩小或移除卡片。';
        select(null);
        onChange([...current, card]);
      },
      onClose(closed) {
        if (dialog !== closed) return;
        dialog = undefined;
        addButton.setAttribute('aria-expanded', 'false');
      },
    });
  }

  listen(addButton, 'click', openPicker);
  listen(root, 'beforetoggle', event => {
    const menu = event.target;
    if (!menu.matches('.instrument-metric-menu')) return;
    if (event.newState === 'open') {
      openMetricMenu = menu;
      requestAnimationFrame(positionMetricMenu);
    } else if (openMetricMenu === menu) {
      openMetricMenu = undefined;
    }
  }, {capture:true});
  listen(document, 'scroll', positionMetricMenu, {capture:true, passive:true});
  listen(window, 'resize', positionMetricMenu);
  listen(root, 'focusout', event => {
    const menu = openMetricMenu;
    const next = event.relatedTarget;
    if (!menu?.contains(event.target) || !next || menu.contains(next)) return;
    if (next !== menu.parentElement.querySelector('[data-metric-more]')) menu.hidePopover();
  });
  listen(root, 'click', event => {
    const slot = event.target.closest(slotSelector);
    if (!slot || !canEdit()) return;
    if (event.target.closest('[data-metric-more]')) return;
    const menu = event.target.closest('.instrument-metric-menu');
    if (event.target.closest('[data-metric-rename]')) {
      menu.hidePopover();
      void renameMetric(slot);
    } else if (event.target.closest('[data-card-remove]')) {
      if (menu) menu.hidePopover();
      else if (slot.dataset.cardId !== selectedID) return;
      select(null);
      onChange(getCards().filter(card => card.id !== slot.dataset.cardId));
      addButton?.focus({preventScroll:true});
    } else if (event.target.closest('[data-card-move]')) {
      select(slot);
    }
  });
  // Enable GridStack before it receives the initial press on the drag handle.
  listen(root, 'pointerdown', event => {
    const grip = event.target.closest('[data-card-move]');
    if (grip && event.button === 0 && canEdit()) select(grip.closest(slotSelector));
  }, {capture:true});
  listen(document, 'pointerdown', event => {
    if (!selectedID || event.button !== 0) return;
    if (dialog?.contains(event.target) || addButton?.contains(event.target) ||
        event.target.closest('[data-metric-more], .instrument-metric-menu, [data-mac-sheet-dialog]')) return;
    const slot = event.target.closest(slotSelector);
    if (slot?.dataset.cardId !== selectedID || slot === event.target) select(null);
  });
  listen(root, 'keydown', event => {
    const menu = event.target.closest('.instrument-metric-menu');
    if (menu) {
      const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        menu.hidePopover();
        menu.parentElement.querySelector('[data-metric-more]').focus({preventScroll:true});
      } else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
        event.preventDefault();
        const offsets = {ArrowDown:1, ArrowUp:-1, Home:0, End:0};
        let index = (items.indexOf(event.target) + offsets[event.key] + items.length) % items.length;
        if (event.key === 'Home') index = 0;
        if (event.key === 'End') index = items.length - 1;
        items[index].focus({preventScroll:true});
      }
      return;
    }
    if (event.key === 'Escape') return select(null);
    const grip = event.target.closest('[data-card-move]');
    if (!grip || !canEdit()) return;
    const slot = grip.closest(slotSelector);
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      select(slot);
      return;
    }
    const delta = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]}[event.key];
    if (!delta || slot.dataset.cardId !== selectedID || !grid || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const node = slot.gridstackNode;
    const [dx,dy] = delta;
    const bound = (value,min,max) => Math.max(min, Math.min(max, value));
    const position = event.shiftKey
      ? {w:bound(node.w + dx, 1, grid.getColumn() - node.x), h:bound(node.h + dy, minHeight, Math.min(120,maxRows-node.y))}
      : {x:bound(node.x + dx, 0, grid.getColumn() - node.w), y:bound(node.y + dy, 0, maxRows-node.h)};
    grid.update(slot, position);
    commitPositions();
    selectedSlot()?.querySelector('[data-card-move]')?.focus({preventScroll:true});
  });

  return {sync, syncAutoHeight, dispose() {
    disposed = true;
    if (openMetricMenu?.matches(':popover-open')) openMetricMenu.hidePopover();
    events.abort();
    dialog?.close();
    destroyGrid();
    if (addButton) addButton.hidden = true;
  }};
}
