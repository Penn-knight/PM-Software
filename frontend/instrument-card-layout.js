const metrics = [
  'risk', 'open-tasks', 'open-bugs', 'pending-cases',
  'critical-bugs', 'bug-close-rate', 'task-completion', 'case-pass-rate',
];
const charts = ['task-progress', 'bug-trend', 'bug-distribution', 'case-summary'];
// Older project layouts may include charts outside the default dashboard.
const savedCharts = ['task-status-pie', 'bug-trend-area', 'task-priority-bars', 'case-execution-columns'];
const maxRows = 1024;
const columns = 12;
const minHeight = 2;
const rowHeight = 58;
const makeCard = (type, x, y, w, h) => ({id:type, type, x, y, w, h});
export const DEFAULT_INSTRUMENT_CARDS = [
  ...metrics.map((type, i) => makeCard(type, i % 4 * 3, Math.floor(i / 4) * 2, 3, 2)),
  ...charts.map((type, i) => makeCard(type, i % 2 * 6, i < 2 ? 4 : 9, 6, i < 2 ? 5 : 6)),
  makeCard('risk-table', 0, 15, 12, 3),
];

export function desiredDetailsRows(baseH, rowCount) {
  if (rowCount <= 1) return baseH;
  const needed = Math.min(11, Math.ceil((102 + Math.min(rowCount, 10) * 50) / rowHeight));
  return Math.max(baseH, needed);
}
const styleByType = new Map([
  ...metrics.map((type, i) => [type, i < 4 ? 'instrument-metrics' : 'release-health-grid']),
  ...[...charts, ...savedCharts].map(type => [type, 'instrument-grid']),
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
    styleByType.has(type) && /^[a-zA-Z0-9_-]+$/.test(id) && [x,y,w,h].every(Number.isSafeInteger)
    && x >= 0 && w > 0 && x + w <= columns && y >= 0 && h > 0);
  const slots = normalizeInstrumentCards(valid).map(card => {
    const {id, type, x, y, w, h} = card;
    const body = renderCard(type, id, card);
    return `<div class="grid-stack-item instrument-card-slot" data-card-type="${type}" data-card-id="${id}"
      gs-id="${id}" gs-x="${x}" gs-y="${y}" gs-w="${w}" gs-h="${h}" gs-min-h="${Math.min(minHeight,h)}" gs-max-h="120"
      gs-no-move="true" gs-no-resize="true" style="--card-x:${x};--card-y:${y};--card-w:${w};--card-h:${h}">
      <div class="grid-stack-item-content instrument-card-body ${styleByType.get(type)}">${body}</div></div>`;
  }).join('');
  return `<div class="grid-stack instrument-card-canvas">${slots}</div>`;
}

export function createInstrumentCardLayout(root, {getCards:readCards}) {
  let grid, canvas, resizeObserver, disposed = false;
  let lastAutoRowCount = 0;
  const getCards = () => normalizeInstrumentCards(readCards());

  function destroyGrid() {
    resizeObserver?.disconnect();
    grid?.destroy(false);
    grid = undefined;
    canvas = undefined;
  }

  function syncAutoHeight(rowCount = lastAutoRowCount) {
    lastAutoRowCount = Math.max(0, Number(rowCount) || 0);
    if (disposed || !canvas) return;
    const cards = getCards();
    const byID = new Map(cards.map(card => [card.id, card]));
    for (const slot of canvas.querySelectorAll('.instrument-card-slot[data-card-type="risk-table"]')) {
      const id = slot.dataset.cardId;
      const card = byID.get(id);
      if (!card) continue;
      const hasBelow = cards.some(other =>
        other.id !== card.id
        && other.y >= card.y + card.h
        && other.x < card.x + card.w
        && other.x + other.w > card.x
      );
      const targetH = hasBelow ? card.h : desiredDetailsRows(card.h, lastAutoRowCount);
      const currentH = grid ? (slot.gridstackNode?.h ?? card.h) : Number(slot.getAttribute('gs-h') || card.h);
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

  function bindGrid() {
    if (!globalThis.GridStack) return;
    grid = globalThis.GridStack.init({
      column:columns, cellHeight:rowHeight, margin:6, float:true, animate:false, maxRow:maxRows,
      staticGrid:true,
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
  }

  function sync() {
    if (disposed) return;
    const nextCanvas = root.querySelector(':scope > .instrument-card-canvas');
    if (nextCanvas === canvas) return;
    destroyGrid();
    canvas = nextCanvas;
    if (!canvas) return;
    bindGrid();
    syncAutoHeight();
  }

  return {sync, syncAutoHeight, dispose() {
    disposed = true;
    destroyGrid();
  }};
}
