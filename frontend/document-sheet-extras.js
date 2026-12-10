import { address, position } from './document-sheet-address.js?v=1';
import { openMacPrompt } from './mac-dialog.js?v=2';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SPARKLINE_COLORS = [
  ['飞书蓝', '#3370ff'],
  ['清翠绿', '#2ea121'],
  ['活力橙', '#de7802'],
  ['珊瑚红', '#d83931'],
  ['薰衣紫', '#7954ec'],
  ['石墨灰', '#475569'],
];

function parseRange(ref) {
  if (typeof ref !== 'string') return null;
  const cleaned = ref.trim().replaceAll('$', '').toUpperCase();
  if (!cleaned) return null;
  const [rawStart, rawEnd] = cleaned.split(':');
  const start = position(rawStart);
  const end = rawEnd ? position(rawEnd) : start;
  if (!start || !end) return null;
  return {
    top: Math.min(start.row, end.row),
    bottom: Math.max(start.row, end.row),
    left: Math.min(start.column, end.column),
    right: Math.max(start.column, end.column),
  };
}

export function sparklineSeries(sheet, rangeRef, computedSheet) {
  const area = parseRange(rangeRef);
  if (!area) return { values: [], min: 0, max: 0 };
  const cellsCount = (area.bottom - area.top + 1) * (area.right - area.left + 1);
  if (cellsCount > 2000) return { values: [], min: 0, max: 0 };
  const values = [];
  for (let r = area.top; r <= area.bottom; r++) {
    for (let c = area.left; c <= area.right; c++) {
      const k = address(r, c);
      const raw = computedSheet?.[k]?.v ?? sheet?.cells?.[k]?.v;
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        values.push(raw);
      } else if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
        values.push(Number(raw));
      }
    }
  }
  if (!values.length) return { values: [], min: 0, max: 0 };
  return {
    values,
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export function renderCellSparkline(cell, spec, sheet, computedSheet) {
  if (!spec?.range) return;
  const { values, min, max } = sparklineSeries(sheet, spec.range, computedSheet);
  const svg = svgEl('svg', {
    class: 'sheet-sparkline',
    viewBox: '0 0 100 24',
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': `迷你图 (${spec.range})`,
  });
  const color = /^#[\da-f]{6}$/i.test(spec.color) ? spec.color : '#3370ff';
  const negColor = '#d83931';
  if (!values.length) {
    svg.append(svgEl('line', { x1: 4, y1: 12, x2: 96, y2: 12, stroke: '#cbd5e1', 'stroke-width': 1, 'stroke-dasharray': '2 2' }));
    cell.replaceChildren(svg);
    cell.classList.add('sheet-has-sparkline');
    return;
  }
  const type = spec.type || 'line';
  if (type === 'line') {
    const span = max - min || 1;
    const step = values.length > 1 ? 92 / (values.length - 1) : 0;
    const pts = values.map((v, i) => {
      const x = values.length === 1 ? 50 : 4 + i * step;
      const y = max === min ? 12 : 20 - ((v - min) / span) * 16;
      return [Number(x.toFixed(2)), Number(y.toFixed(2))];
    });
    const d = pts.map(([x, y], i) => (i === 0 ? `M${x} ${y}` : `L${x} ${y}`)).join(' ');
    if (pts.length > 1) {
      const areaD = `${d} L${pts.at(-1)[0]} 22 L${pts[0][0]} 22 Z`;
      svg.append(svgEl('path', { d: areaD, fill: color, 'fill-opacity': '0.14' }));
      svg.append(svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    const last = pts.at(-1);
    svg.append(svgEl('circle', { cx: last[0], cy: last[1], r: '2.1', fill: color }));
  } else if (type === 'column') {
    const hi = Math.max(max, 0);
    const lo = Math.min(min, 0);
    const span = hi - lo || 1;
    const zeroY = 2 + (hi / span) * 20;
    const slot = 92 / values.length;
    const barW = Math.max(1.5, slot * 0.68);
    if (lo < 0 && hi > 0) {
      svg.append(svgEl('line', { x1: 3, y1: zeroY.toFixed(2), x2: 97, y2: zeroY.toFixed(2), stroke: '#cbd5e1', 'stroke-width': '0.6' }));
    }
    values.forEach((v, i) => {
      const x = 4 + i * slot + (slot - barW) / 2;
      const h = Math.max(1.2, (Math.abs(v) / span) * 20);
      const y = v >= 0 ? zeroY - h : zeroY;
      svg.append(svgEl('rect', {
        x: x.toFixed(2),
        y: Math.max(1.5, Math.min(22.5 - h, y)).toFixed(2),
        width: barW.toFixed(2),
        height: h.toFixed(2),
        rx: '0.8',
        fill: v >= 0 ? color : negColor,
      }));
    });
  } else if (type === 'winloss') {
    svg.append(svgEl('line', { x1: 3, y1: '12', x2: 97, y2: '12', stroke: '#cbd5e1', 'stroke-width': '0.6' }));
    const slot = 92 / values.length;
    const barW = Math.max(1.5, slot * 0.68);
    values.forEach((v, i) => {
      if (v === 0) return;
      const x = 4 + i * slot + (slot - barW) / 2;
      svg.append(svgEl('rect', {
        x: x.toFixed(2),
        y: v > 0 ? '3' : '12.8',
        width: barW.toFixed(2),
        height: '8.2',
        rx: '0.8',
        fill: v > 0 ? color : negColor,
      }));
    });
  }
  cell.replaceChildren(svg);
  cell.classList.add('sheet-has-sparkline');
  cell.title = `迷你图 · ${spec.range}（${values.length} 个数值）`;
}

export function openSparklineDialog({ editor, sheet, key, selection, change, notify }) {
  const existing = sheet.cells[key]?.sparkline;
  const defaultRange = existing?.range || (() => {
    if (selection && (selection.right > selection.left || selection.bottom > selection.top)) {
      return address(selection.top, selection.left) + ':' + address(selection.bottom, selection.right);
    }
    const pt = position(key);
    if (pt && pt.column >= 2) return address(pt.row, 0) + ':' + address(pt.row, pt.column - 1);
    return 'A1:E1';
  })();

  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-view-dialog sheet-extras-dialog';
  dialog.setAttribute('aria-label', '插入迷你图');
  dialog.innerHTML = `<form method="dialog">
    <header><strong>${existing ? '编辑迷你图' : '插入迷你图'}</strong><button type="button" data-close aria-label="关闭">×</button></header>
    <label>图表类型
      <select name="type" aria-label="迷你图类型">
        <option value="line">折线图</option>
        <option value="column">柱形图</option>
        <option value="winloss">盈亏图</option>
      </select>
    </label>
    <label>数据范围
      <input name="range" aria-label="迷你图数据范围" placeholder="例如 B2:F2" required autocomplete="off">
    </label>
    <div class="sheet-extras-swatches" role="radiogroup" aria-label="迷你图颜色"></div>
    <footer>
      <button type="button" data-remove class="sheet-danger-link" ${existing ? '' : 'hidden'}>移除迷你图</button>
      <span class="sheet-extras-spacer"></span>
      <button type="button" data-cancel>取消</button>
      <button type="submit">确定</button>
    </footer>
  </form>`;

  const form = dialog.firstElementChild;
  const typeSelect = form.querySelector('[name=type]');
  const rangeInput = form.querySelector('[name=range]');
  const swatches = form.querySelector('.sheet-extras-swatches');
  typeSelect.value = existing?.type || 'line';
  rangeInput.value = defaultRange;
  let pickedColor = existing?.color || '#3370ff';

  for (const [label, hex] of SPARKLINE_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sheet-extras-swatch';
    btn.style.setProperty('--swatch', hex);
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-checked', String(hex.toLowerCase() === pickedColor.toLowerCase()));
    btn.onclick = () => {
      pickedColor = hex;
      for (const s of swatches.children) s.setAttribute('aria-checked', String(s === btn));
    };
    swatches.append(btn);
  }

  form.querySelector('[data-close]').onclick = () => dialog.close();
  form.querySelector('[data-cancel]').onclick = () => dialog.close();
  form.querySelector('[data-remove]').onclick = () => {
    dialog.close();
    change(() => {
      if (sheet.cells[key]) delete sheet.cells[key].sparkline;
    });
  };
  dialog.addEventListener('close', () => dialog.remove(), { once: true });

  form.onsubmit = e => {
    e.preventDefault();
    const cleaned = rangeInput.value.trim().toUpperCase();
    if (!parseRange(cleaned)) {
      notify?.('请输入有效的单元格区域，例如 B2:F2');
      rangeInput.focus();
      return;
    }
    dialog.close();
    change(() => {
      const c = sheet.cells[key] ||= { t: 'z' };
      c.sparkline = { type: typeSelect.value, range: cleaned, color: pickedColor };
    });
  };
  editor.append(dialog);
  dialog.showModal();
  rangeInput.focus();
  rangeInput.select();
}

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(2) + ' MB';
}

export function pickCellAttachment({ sheet, key, change, notify }) {
  const input = document.createElement('input');
  input.type = 'file';
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify?.('单个单元格附件最大支持 5 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const data = typeof reader.result === 'string' ? reader.result : '';
      if (!data) return;
      change(() => {
        const c = sheet.cells[key] ||= { t: 'z' };
        c.attachment = {
          name: file.name,
          size: file.size,
          type: file.type || 'application/octet-stream',
          data,
          addedAt: new Date().toISOString(),
        };
      });
      notify?.('已插入附件：' + file.name);
    };
    reader.readAsDataURL(file);
  };
  input.click();
}

export function renderCellAttachment(cell, attachment, { readOnly, onRemove }) {
  if (!attachment?.name) return;
  const chip = document.createElement('div');
  chip.className = 'sheet-attachment-chip';
  chip.title = `${attachment.name} (${formatFileSize(attachment.size)}) · 点击下载`;
  const link = document.createElement('a');
  link.className = 'sheet-attachment-link';
  link.href = attachment.data || '#';
  link.download = attachment.name;
  link.tabIndex = -1;
  link.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.8 4.2 5.7 9.3a1.6 1.6 0 0 0 2.3 2.3l5.3-5.3a3 3 0 0 0-4.2-4.2L3.5 7.7a4.4 4.4 0 0 0 6.2 6.2l4.8-4.8"/></svg>';
  const name = document.createElement('span');
  name.textContent = attachment.name;
  link.append(name);
  link.onpointerdown = e => e.stopPropagation();
  link.onclick = e => {
    if (!attachment.data) e.preventDefault();
  };
  chip.append(link);
  if (!readOnly && onRemove) {
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'sheet-attachment-del';
    del.textContent = '×';
    del.title = '移除附件';
    del.setAttribute('aria-label', '移除附件');
    del.onpointerdown = e => e.stopPropagation();
    del.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      onRemove();
    };
    chip.append(del);
  }
  cell.replaceChildren(chip);
  cell.classList.add('sheet-has-attachment');
}

export function reminderStatus(reminder, todayIso) {
  if (!reminder?.date) return 'upcoming';
  if (reminder.done) return 'done';
  const today = todayIso || (() => {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  })();
  if (reminder.date < today) return 'overdue';
  if (reminder.date === today) return 'today';
  return 'upcoming';
}

export function openCellReminderDialog({ editor, sheet, key, change }) {
  const existing = sheet.cells[key]?.reminder;
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-view-dialog sheet-extras-dialog';
  dialog.setAttribute('aria-label', '日期提醒');
  dialog.innerHTML = `<form method="dialog">
    <header><strong>${existing ? '编辑日期提醒' : '添加日期提醒'}</strong><button type="button" data-close aria-label="关闭">×</button></header>
    <div class="sheet-extras-row">
      <label>提醒日期<input type="date" name="date" required></label>
      <label>时间<input type="time" name="time"></label>
    </div>
    <label>提醒内容<input type="text" name="title" placeholder="例如：版本提测截止" autocomplete="off"></label>
    <label class="sheet-extras-check"><input type="checkbox" name="done"> 标记为已完成</label>
    <footer>
      <button type="button" data-remove class="sheet-danger-link" ${existing ? '' : 'hidden'}>移除提醒</button>
      <span class="sheet-extras-spacer"></span>
      <button type="button" data-cancel>取消</button>
      <button type="submit">保存</button>
    </footer>
  </form>`;

  const form = dialog.firstElementChild;
  const dateInput = form.querySelector('[name=date]');
  const timeInput = form.querySelector('[name=time]');
  const titleInput = form.querySelector('[name=title]');
  const doneInput = form.querySelector('[name=done]');
  dateInput.value = existing?.date || todayIso;
  timeInput.value = existing?.time || '09:00';
  titleInput.value = existing?.title || '';
  doneInput.checked = Boolean(existing?.done);

  form.querySelector('[data-close]').onclick = () => dialog.close();
  form.querySelector('[data-cancel]').onclick = () => dialog.close();
  form.querySelector('[data-remove]').onclick = () => {
    dialog.close();
    change(() => {
      if (sheet.cells[key]) delete sheet.cells[key].reminder;
    });
  };
  dialog.addEventListener('close', () => dialog.remove(), { once: true });

  form.onsubmit = e => {
    e.preventDefault();
    if (!dateInput.value) return;
    dialog.close();
    change(() => {
      const c = sheet.cells[key] ||= { t: 'z' };
      c.reminder = {
        date: dateInput.value,
        time: timeInput.value || '',
        title: titleInput.value.trim(),
        done: doneInput.checked,
      };
    });
  };
  editor.append(dialog);
  dialog.showModal();
  dateInput.focus();
}

export function renderCellReminder(cell, reminder, { readOnly, onToggle, onEdit }) {
  if (!reminder?.date) return;
  const status = reminderStatus(reminder);
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.tabIndex = -1;
  pill.className = `sheet-reminder-pill is-${status}`;
  const shortDate = reminder.date.slice(5) + (reminder.time ? ' ' + reminder.time : '');
  const labelText = reminder.title ? `${shortDate} ${reminder.title}` : shortDate;
  pill.title = `提醒：${reminder.date}${reminder.time ? ' ' + reminder.time : ''}${reminder.title ? ' · ' + reminder.title : ''}${readOnly ? '' : '（点击切换完成状态，双击编辑）'}`;
  pill.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2a3.6 3.6 0 0 0-3.6 3.6v2.1L3.2 10v1h9.6v-1l-1.2-2.1V5.8A3.6 3.6 0 0 0 8 2.2zm-1.4 10a1.4 1.4 0 0 0 2.8 0"/></svg>';
  const text = document.createElement('span');
  text.textContent = labelText;
  pill.append(text);
  pill.onpointerdown = e => e.stopPropagation();
  pill.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    if (!readOnly && onToggle) onToggle();
  };
  pill.ondblclick = e => {
    e.preventDefault();
    e.stopPropagation();
    if (!readOnly && onEdit) onEdit();
  };
  cell.replaceChildren(pill);
  cell.classList.add('sheet-has-reminder');
}

export function getCellMemo(cell) {
  if (!cell) return '';
  if (typeof cell.memo === 'string' && cell.memo.trim()) return cell.memo;
  const legacy = cell.c?.find(entry => entry.a === '备注' && !entry.resolvedAt);
  return legacy?.t || '';
}

export async function openCellMemoDialog({ editor, sheet, key, change, grid }) {
  const existing = getCellMemo(sheet.cells[key]);
  const value = await openMacPrompt({
    title: existing ? '编辑备注' : '添加备注',
    label: `${key} 备注（悬停单元格显示）`,
    defaultValue: existing,
    placeholder: '输入说明文字，清空可删除备注',
    confirmText: '保存备注',
  });
  if (value === null || !editor.isConnected) return;
  const trimmed = value.trim();
  change(() => {
    const c = sheet.cells[key] ||= { t: 'z' };
    if (trimmed) c.memo = trimmed;
    else delete c.memo;
    if (c.c?.some(n => n.a === '备注')) {
      const rest = c.c.filter(n => n.a !== '备注');
      if (rest.length) c.c = rest;
      else delete c.c;
    }
  });
  grid?.focus({ preventScroll: true });
}

export function mountCellMemoTooltip({ editor, grid, getSheet }) {
  const tip = document.createElement('div');
  tip.className = 'sheet-memo-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  editor.append(tip);
  let activeKey = null;

  function hide() {
    activeKey = null;
    tip.hidden = true;
  }

  function onPointerOver(e) {
    const cell = e.target?.closest?.('.sheet-cell.has-memo[data-address]');
    if (!cell) {
      if (activeKey) hide();
      return;
    }
    const key = cell.dataset.address;
    if (key === activeKey && !tip.hidden) return;
    const text = getCellMemo(getSheet()?.cells?.[key]);
    if (!text) { hide(); return; }
    activeKey = key;
    tip.replaceChildren();
    const head = document.createElement('strong');
    head.textContent = `备注 · ${key}`;
    const body = document.createElement('p');
    body.textContent = text;
    tip.append(head, body);
    tip.hidden = false;
    const hostRect = editor.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    const tipW = tip.offsetWidth || 200;
    const tipH = tip.offsetHeight || 64;
    let left = cellRect.right - hostRect.left + 8;
    if (left + tipW > editor.clientWidth - 8) {
      left = Math.max(8, cellRect.left - hostRect.left - tipW - 8);
    }
    let top = cellRect.top - hostRect.top;
    if (top + tipH > editor.clientHeight - 8) {
      top = Math.max(8, editor.clientHeight - tipH - 8);
    }
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function onPointerLeave() { hide(); }
  function onScroll() { if (!tip.hidden) hide(); }

  grid.addEventListener('pointerover', onPointerOver);
  grid.addEventListener('pointerleave', onPointerLeave);
  grid.addEventListener('scroll', onScroll, { passive: true });

  return {
    hide,
    destroy() {
      grid.removeEventListener('pointerover', onPointerOver);
      grid.removeEventListener('pointerleave', onPointerLeave);
      grid.removeEventListener('scroll', onScroll);
      tip.remove();
    },
  };
}

export function pickFloatingImage({ sheet, activePos, dimensions, gutter, headerHeight, change, notify }) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      notify?.('浮动图片大小请控制在 6 MB 以内');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const rawData = typeof reader.result === 'string' ? reader.result : '';
      if (!rawData.startsWith('data:image/')) return;
      const img = new Image();
      img.onload = () => {
        const natW = img.naturalWidth || 320;
        const natH = img.naturalHeight || 200;
        let data = rawData;
        const maxDim = 760;
        if ((natW > maxDim || natH > maxDim) && !rawData.startsWith('data:image/svg')) {
          const ratio = Math.min(maxDim / natW, maxDim / natH);
          const cw = Math.max(1, Math.round(natW * ratio));
          const ch = Math.max(1, Math.round(natH * ratio));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, cw, ch);
          data = canvas.toDataURL('image/png');
        }
        const scale = Math.min(1, 280 / Math.max(natW, 1), 220 / Math.max(natH, 1));
        const width = Math.max(80, Math.round(natW * scale));
        const height = Math.max(60, Math.round(natH * scale));
        const x = Math.round((gutter || 48) + (dimensions?.cols?.start(activePos?.column || 0) || 0) + 12);
        const y = Math.round((headerHeight || 28) + (dimensions?.rows?.start(activePos?.row || 0) || 0) + 12);
        const id = 'fimg-' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2));
        change(() => {
          sheet.floatingImages = [...(sheet.floatingImages || []), { id, name: file.name, data, x, y, width, height }];
        });
        notify?.('已插入浮动图片');
      };
      img.src = rawData;
    };
    reader.readAsDataURL(file);
  };
  input.click();
}

export function mountFloatingImages({ plane, getSheet, readOnly, change }) {
  const layer = document.createElement('div');
  layer.className = 'sheet-floating-layer';
  plane.append(layer);
  let activeDrag = null;

  function draw() {
    if (activeDrag) return;
    const sheet = getSheet();
    const list = sheet?.floatingImages || [];
    layer.replaceChildren();
    for (const item of list) {
      if (!item?.data?.startsWith('data:image/')) continue;
      const box = document.createElement('figure');
      box.className = 'sheet-floating-image';
      box.dataset.floatingId = item.id;
      box.style.left = (item.x || 60) + 'px';
      box.style.top = (item.y || 40) + 'px';
      box.style.width = (item.width || 240) + 'px';
      box.style.height = (item.height || 160) + 'px';
      const img = document.createElement('img');
      img.src = item.data;
      img.alt = item.name || '浮动图片';
      img.draggable = false;
      box.append(img);

      if (!readOnly) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'sheet-floating-del';
        del.textContent = '×';
        del.title = '删除浮动图片';
        del.setAttribute('aria-label', '删除浮动图片');
        del.onpointerdown = e => e.stopPropagation();
        del.onclick = e => {
          e.preventDefault();
          e.stopPropagation();
          change(() => {
            const cur = getSheet();
            cur.floatingImages = (cur.floatingImages || []).filter(entry => entry.id !== item.id);
            if (!cur.floatingImages.length) delete cur.floatingImages;
          });
        };
        const handle = document.createElement('span');
        handle.className = 'sheet-floating-resize';
        handle.title = '拖动缩放图片';
        box.append(del, handle);

        box.onpointerdown = e => {
          if (e.button !== 0 || e.target === del) return;
          e.preventDefault();
          e.stopPropagation();
          const resizing = e.target === handle;
          const startX = e.clientX, startY = e.clientY;
          const origX = item.x || 60, origY = item.y || 40;
          const origW = item.width || 240, origH = item.height || 160;
          let curX = origX, curY = origY, curW = origW, curH = origH;
          activeDrag = item.id;
          box.classList.add('is-dragging');
          const onMove = ev => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (resizing) {
              curW = Math.max(60, Math.round(origW + dx));
              curH = Math.max(40, Math.round(origH + dy));
              box.style.width = curW + 'px';
              box.style.height = curH + 'px';
            } else {
              curX = Math.max(0, Math.round(origX + dx));
              curY = Math.max(0, Math.round(origY + dy));
              box.style.left = curX + 'px';
              box.style.top = curY + 'px';
            }
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            activeDrag = null;
            box.classList.remove('is-dragging');
            if (curX !== origX || curY !== origY || curW !== origW || curH !== origH) {
              change(() => {
                const target = (getSheet().floatingImages || []).find(entry => entry.id === item.id);
                if (target) Object.assign(target, { x: curX, y: curY, width: curW, height: curH });
              });
            }
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
      }
      layer.append(box);
    }
  }

  return {
    draw,
    destroy() {
      activeDrag = null;
      layer.remove();
    },
  };
}
