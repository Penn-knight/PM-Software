import { address, position, rowLimit, columnLimit } from './document-sheet-address.js?v=1';

const trailingNumber = /^(.*?)(\d+)([^\d]*)$/;
const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/;

function isDateFormat(z) {
  return typeof z === 'string' && /[ymd]/i.test(z.replace(/"[^"]*"/g, ''));
}

function nextStringSequence(samples, offset) {
  const isoMatches = samples.map(s => (typeof s === 'string' ? isoDate.exec(s.trim()) : null));
  if (isoMatches.every(Boolean)) {
    const times = isoMatches.map(m => Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    const stepDays = times.length >= 2 ? Math.round((times[times.length - 1] - times[0]) / ((times.length - 1) * 86400000)) : 1;
    const base = times[times.length - 1] + stepDays * offset * 86400000;
    const d = new Date(base);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const numMatches = samples.map(s => (typeof s === 'string' ? trailingNumber.exec(s) : null));
  if (numMatches.every(Boolean)) {
    const prefix = numMatches[0][1], suffix = numMatches[0][3];
    if (numMatches.every(m => m[1] === prefix && m[3] === suffix)) {
      const nums = numMatches.map(m => Number(m[2]));
      const step = nums.length >= 2 ? Math.round((nums[nums.length - 1] - nums[0]) / (nums.length - 1)) : 1;
      const padLen = numMatches[0][2].startsWith('0') ? numMatches[0][2].length : 0;
      const value = Math.max(0, nums[nums.length - 1] + step * offset);
      const formatted = padLen ? String(value).padStart(padLen, '0') : String(value);
      return `${prefix}${formatted}${suffix}`;
    }
  }
  return null;
}

function cloneStyleMeta(cell) {
  const out = {};
  if (cell.xf != null) out.xf = cell.xf;
  if (cell.style) out.style = structuredClone(cell.style);
  if (cell.z != null) out.z = cell.z;
  return out;
}

export function planAutofill(sheet, sourceRect, targetRect, { translateFormula, incrementSingleNumber = false } = {}) {
  const updates = [];
  const srcRows = sourceRect.bottom - sourceRect.top + 1;
  const srcCols = sourceRect.right - sourceRect.left + 1;

  const down = targetRect.bottom > sourceRect.bottom;
  const up = targetRect.top < sourceRect.top;
  const right = targetRect.right > sourceRect.right;
  const left = targetRect.left < sourceRect.left;

  const vertical = down || up;
  const horizontal = !vertical && (right || left);
  if (!vertical && !horizontal) return updates;

  function buildLine(srcCells, targetCoords, directionSign) {
    const nonEmpty = srcCells.filter(item => item.cell && (item.cell.f || item.cell.v != null));
    if (!nonEmpty.length) {
      for (const coord of targetCoords) updates.push({ key: address(coord.row, coord.column), cell: null });
      return;
    }

    const allNumbers = srcCells.every(item => item.cell && !item.cell.f && item.cell.t === 'n' && typeof item.cell.v === 'number');
    const allStrings = srcCells.every(item => item.cell && !item.cell.f && item.cell.t === 's' && typeof item.cell.v === 'string');
    const numStep = allNumbers
      ? (srcCells.length >= 2
          ? (srcCells[srcCells.length - 1].cell.v - srcCells[0].cell.v) / (srcCells.length - 1)
          : (isDateFormat(srcCells[0].cell.z) || incrementSingleNumber ? 1 : 0))
      : 0;
    const stringValues = allStrings ? srcCells.map(item => item.cell.v) : null;

    targetCoords.forEach((coord, idx) => {
      const stepOffset = (idx + 1) * directionSign;
      const cycleIndex = directionSign > 0
        ? idx % srcCells.length
        : (srcCells.length - 1 - (idx % srcCells.length));
      const template = srcCells[cycleIndex];
      const targetKey = address(coord.row, coord.column);
      if (!template?.cell) {
        updates.push({ key: targetKey, cell: null });
        return;
      }
      const next = structuredClone(template.cell);
      delete next.c;
      if (next.f && typeof translateFormula === 'function') {
        next.f = translateFormula(next.f, coord.row - template.row, coord.column - template.column);
        delete next.v;
      } else if (allNumbers && (srcCells.length >= 2 || numStep !== 0)) {
        const anchor = directionSign > 0 ? srcCells[srcCells.length - 1].cell.v : srcCells[0].cell.v;
        const val = anchor + numStep * stepOffset;
        next.t = 'n';
        next.v = Math.round(val * 1e10) / 1e10;
      } else if (allStrings) {
        const seq = nextStringSequence(stringValues, stepOffset);
        if (seq !== null) {
          next.t = 's';
          next.v = seq;
        }
      }
      Object.assign(next, cloneStyleMeta(template.cell));
      updates.push({ key: targetKey, cell: next });
    });
  }

  if (vertical) {
    const dir = down ? 1 : -1;
    for (let c = sourceRect.left; c <= sourceRect.right; c++) {
      const srcCells = [];
      for (let r = sourceRect.top; r <= sourceRect.bottom; r++) {
        srcCells.push({ row: r, column: c, cell: sheet.cells[address(r, c)] || null });
      }
      const coords = [];
      if (down) {
        for (let r = sourceRect.bottom + 1; r <= targetRect.bottom; r++) coords.push({ row: r, column: c });
      } else {
        for (let r = sourceRect.top - 1; r >= targetRect.top; r--) coords.push({ row: r, column: c });
      }
      buildLine(srcCells, coords, dir);
    }
  } else {
    const dir = right ? 1 : -1;
    for (let r = sourceRect.top; r <= sourceRect.bottom; r++) {
      const srcCells = [];
      for (let c = sourceRect.left; c <= sourceRect.right; c++) {
        srcCells.push({ row: r, column: c, cell: sheet.cells[address(r, c)] || null });
      }
      const coords = [];
      if (right) {
        for (let c = sourceRect.right + 1; c <= targetRect.right; c++) coords.push({ row: r, column: c });
      } else {
        for (let c = sourceRect.left - 1; c >= targetRect.left; c--) coords.push({ row: r, column: c });
      }
      buildLine(srcCells, coords, dir);
    }
  }
  return updates;
}

export function findDoubleClickFillEnd(sheet, sourceRect) {
  const candidates = [sourceRect.left - 1, sourceRect.right + 1].filter(c => c >= 0 && c < columnLimit);
  let lastFilled = sourceRect.bottom;
  for (const col of candidates) {
    let row = sourceRect.bottom + 1;
    if (!sheet.cells[address(sourceRect.bottom, col)] && !sheet.cells[address(row, col)]) continue;
    while (row < rowLimit) {
      const cell = sheet.cells[address(row, col)];
      if (!cell || (cell.v == null && !cell.f)) break;
      lastFilled = Math.max(lastFilled, row);
      row++;
    }
    if (lastFilled > sourceRect.bottom) break;
  }
  return lastFilled;
}

export function mountSheetAutofill({ grid, plane, readOnly, getSheet, getSelection, getSelectionBox, getDimensions, getVisibleRows, getZoom, isEditing, hasAxisSelection, onFill, gutter, headerHeight }) {
  const handle = document.createElement('div');
  handle.className = 'sheet-fill-handle';
  handle.setAttribute('aria-hidden', 'true');
  handle.title = '拖动自动填充（双击填充至相邻列末尾）';
  handle.hidden = true;

  const preview = document.createElement('div');
  preview.className = 'sheet-fill-preview';
  preview.setAttribute('aria-hidden', 'true');
  preview.hidden = true;

  plane.append(preview, handle);
  let drag = null;

  function rectBoundsPx(rect) {
    const dims = getDimensions();
    if (!dims) return null;
    const rowsVisible = getVisibleRows();
    const visualRow = r => (rowsVisible ? rowsVisible.indexOf(r) : r);
    const r1 = visualRow(rect.top), r2 = visualRow(rect.bottom);
    if (r1 < 0 || r2 < 0) return null;
    const x1 = gutter + dims.cols.start(rect.left);
    const x2 = gutter + dims.cols.start(rect.right + 1);
    const y1 = headerHeight + dims.rows.start(r1);
    const y2 = headerHeight + dims.rows.start(r2 + 1);
    return { left: x1, top: y1, width: x2 - x1, height: y2 - y1, right: x2, bottom: y2 };
  }

  function sync() {
    if (readOnly || isEditing() || hasAxisSelection() || getVisibleRows()) {
      handle.hidden = true;
      if (!drag) preview.hidden = true;
      return;
    }
    const box = getSelectionBox ? getSelectionBox() : rectBoundsPx(getSelection());
    if (!box || box.handleHidden) { handle.hidden = true; return; }
    handle.hidden = false;
    handle.style.left = (box.right - 5) + 'px';
    handle.style.top = (box.bottom - 5) + 'px';
  }

  function computeTargetRect(source, point) {
    if (!point) return source;
    const drDown = Math.max(0, point.row - source.bottom);
    const drUp = Math.max(0, source.top - point.row);
    const dcRight = Math.max(0, point.column - source.right);
    const dcLeft = Math.max(0, source.left - point.column);
    const maxV = Math.max(drDown, drUp);
    const maxH = Math.max(dcRight, dcLeft);
    if (maxV === 0 && maxH === 0) return source;
    if (maxV >= maxH) {
      return drDown >= drUp
        ? { ...source, bottom: Math.min(rowLimit - 1, point.row) }
        : { ...source, top: Math.max(0, point.row) };
    }
    return dcRight >= dcLeft
      ? { ...source, right: Math.min(columnLimit - 1, point.column) }
      : { ...source, left: Math.max(0, point.column) };
  }

  function paintPreview(rect) {
    const box = rectBoundsPx(rect);
    if (!box) { preview.hidden = true; return; }
    preview.hidden = false;
    Object.assign(preview.style, {
      left: box.left + 'px',
      top: box.top + 'px',
      width: box.width + 'px',
      height: box.height + 'px'
    });
  }

  handle.addEventListener('pointerdown', e => {
    if (readOnly || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const source = getSelection();
    drag = { pointerId: e.pointerId, source, target: source, incrementSingle: e.ctrlKey || e.metaKey || e.altKey };
    try { handle.setPointerCapture(e.pointerId); } catch {}
    paintPreview(source);
  });

  handle.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-address]');
    if (!hit) return;
    const pt = position(hit.dataset.address);
    if (!pt) return;
    drag.incrementSingle = e.ctrlKey || e.metaKey || e.altKey;
    drag.target = computeTargetRect(drag.source, pt);
    paintPreview(drag.target);
  });

  function finish(commit, e) {
    if (!drag) return;
    const { source, target, incrementSingle, pointerId } = drag;
    drag = null;
    preview.hidden = true;
    try { if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId); } catch {}
    if (commit && (target.top !== source.top || target.bottom !== source.bottom || target.left !== source.left || target.right !== source.right)) {
      onFill(source, target, incrementSingle);
    }
  }

  handle.addEventListener('pointerup', e => { if (e.pointerId === drag?.pointerId) finish(true, e); });
  handle.addEventListener('pointercancel', e => { if (e.pointerId === drag?.pointerId) finish(false, e); });

  handle.addEventListener('dblclick', e => {
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    const source = getSelection();
    const endRow = findDoubleClickFillEnd(getSheet(), source);
    if (endRow > source.bottom) {
      onFill(source, { ...source, bottom: endRow }, false);
    }
  });

  return {
    sync,
    isDragging: () => Boolean(drag),
    destroy() { drag = null; handle.remove(); preview.remove(); }
  };
}
