import {openMacConfirm, openMacPrompt} from './mac-dialog.js?v=2';
import {address, position, rowLimit, columnLimit} from './document-sheet-address.js?v=1';
import {dropdownAt, dropdownMetaAt, setDropdown, tagPaletteEntry} from './document-sheet-dropdowns.js?v=4';
import {openFunctionLibrary} from './document-sheet-functions.js?v=4';
import {editDropdownOptions} from './document-sheet-options.js?v=3';

const functions = [['SUM', '求和'], ['AVERAGE', '平均值'], ['COUNT', '计数'], ['MAX', '最大值'], ['MIN', '最小值']];

function menu(label, placeholder, entries) {
  const select = document.createElement('select');
  select.setAttribute('aria-label', label);
  select.title = label;
  select.add(new Option(placeholder, ''));
  for (const [value, name] of entries) select.add(new Option(name, value));
  return select;
}

function parseRange(value) {
  const sides = value.trim().toUpperCase().split(':');
  const first = position(sides[0]), last = position(sides[1] ?? sides[0]);
  if (sides.length > 2 || !first || !last) return null;
  return {top: Math.min(first.row, last.row), bottom: Math.max(first.row, last.row), left: Math.min(first.column, last.column), right: Math.max(first.column, last.column)};
}

function rangeText(rect) {
  const a = address(rect.top, rect.left), b = address(rect.bottom, rect.right);
  return a === b ? a : a + ':' + b;
}

function defaultInput(sheet, active, rect) {
  if (rect.top !== rect.bottom || rect.left !== rect.right) return rangeText(rect);
  let row = active.row - 1, col = active.column - 1;
  const populated = (r, c) => { const cell = sheet.cells[address(r, c)]; return Boolean(cell?.f || cell?.v != null && cell.v !== ''); };
  if (row >= 0 && populated(row, active.column)) {
    while (row > 0 && populated(row - 1, active.column)) row--;
    return rangeText({...rect, top: row, bottom: active.row - 1});
  }
  if (col >= 0 && populated(active.row, col)) {
    while (col > 0 && populated(active.row, col - 1)) col--;
    return rangeText({...rect, left: col, right: active.column - 1});
  }
  return '';
}

export function selectedAreas(rect, visible) {
  if (!visible) return [rect];
  const ranges = [];
  for (const row of visible) {
    if (row < rect.top || row > rect.bottom) continue;
    if (ranges.at(-1)?.bottom === row - 1) ranges.at(-1).bottom = row;
    else ranges.push({...rect, top: row, bottom: row});
  }
  return ranges;
}

export function mountSheetDataTools({editor, container, current, allSheets, selection, change, write, select, notify}) {
  const formulas = menu('插入公式', 'Σ 公式', functions.map(([fn, label]) => [fn, label + ' · ' + fn]));
  formulas.add(new Option('更多函数…', 'library'));
  const lists = menu('下拉列表', '下拉列表', [['edit', '设置选区下拉列表'], ['clear', '移除选区下拉列表']]);
  container.append(formulas, lists);

  formulas.onchange = async () => {
    const fn = formulas.value;
    formulas.value = '';
    if (!fn) return;
    const sheet = current(), {active, rect, visible} = selection();
    if (fn === 'library') {
      openFunctionLibrary({editor, sheet, key: address(active.row, active.column), current, change, write, select, point: active});
      return;
    }
    const multi = rect.top !== rect.bottom || rect.left !== rect.right;
    let target = multi ? {row: rect.bottom + 1, column: rect.left} : active;
    if (target.row >= rowLimit) target = {row: rect.top, column: rect.right + 1};
    if (target.column >= columnLimit) { notify('选区后方没有可写入公式的单元格'); return; }
    const key = address(target.row, target.column);
    const initialCell = JSON.stringify(sheet.cells[key]);
    const defaultRange = defaultInput(sheet, active, rect);
    const validate = input => {
      const r = parseRange(input);
      if (!r) return '请输入本表的数据范围，例如 B2:B8';
      if (target.row >= r.top && target.row <= r.bottom && target.column >= r.left && target.column <= r.right) return '数据范围不能包含结果单元格 ' + key;
      if ((r.bottom - r.top + 1) * (r.right - r.left + 1) > 100000) return '请选择不超过 100000 个单元格';
      return '';
    };
    const input = await openMacPrompt({
      title: '插入' + functions.find(([name]) => name === fn)[1] + '公式',
      label: '数据范围',
      message: '结果写入 ' + key + (visible ? '。计算包含范围内筛选隐藏的行。' : '。'),
      defaultValue: defaultRange,
      placeholder: 'B2:B8',
      confirmText: '插入公式',
      validate
    });
    if (input == null || !editor.isConnected || sheet !== current()) return;
    if (sheet.cells[key]?.v != null || sheet.cells[key]?.f) {
      const confirmed = await openMacConfirm({title: '替换 ' + key + ' 的内容？', message: '该单元格已有内容，继续会写入新的公式。', confirmText: '写入公式'});
      if (!confirmed || !editor.isConnected || sheet !== current()) return;
    }
    if (JSON.stringify(sheet.cells[key]) !== initialCell) { notify('结果单元格已有新修改，请重新选择'); return; }
    change(() => write(key, '=' + fn + '(' + rangeText(parseRange(input)) + ')'));
    select(target);
  };

  lists.onchange = async () => {
    const command = lists.value;
    lists.value = '';
    if (!command) return;
    const sheet = current(), {active, rect, visible} = selection();
    const areas = selectedAreas(rect, visible);
    if (!areas.length) return;
    const sheetsList = allSheets?.() || null;
    const existingMeta = dropdownMetaAt(sheet, active, sheetsList) || {};
    const choices = existingMeta.options || [];
    let values = [];
    let renamed;
    let extra = {};
    if (command === 'edit') {
      const initialRules = JSON.stringify(sheet.validations);
      const result = await editDropdownOptions(editor, choices, '应用到 ' + rangeText(rect) + (visible ? ' 中可见的行。' : '。'), {...existingMeta, sheet, allSheets: sheetsList});
      if (!result || !editor.isConnected || current() !== sheet) return;
      if (JSON.stringify(sheet.validations) !== initialRules) { notify('下拉选项已有修改，请重新打开'); return; }
      ({values, renamed, ...extra} = result);
    }
    change(() => {
      if (renamed?.size) for (const [key, cell] of Object.entries(sheet.cells)) {
        if (cell.t !== 's' || cell.f || cell.F) continue;
        const p = position(key);
        if (!p || !areas.some(r => p.row >= r.top && p.row <= r.bottom && p.column >= r.left && p.column <= r.right)) continue;
        const original = dropdownAt(sheet, p, sheetsList);
        if (original.length !== choices.length || !original.every((value, i) => value === choices[i])) continue;
        if (extra.multiSelect) {
          const parts = String(cell.v || '').split(/\s*,\s*/).filter(Boolean).map(v => renamed.get(v) || v);
          write(key, "'" + parts.join(', '));
        } else if (renamed.has(cell.v)) {
          write(key, "'" + renamed.get(cell.v));
        }
      }
      setDropdown(sheet, areas, values, extra);
    });
    editor.querySelector('[role=grid]').focus({preventScroll: true});
  };
}

let activePillPopover = null;
function closePillPopover() {
  activePillPopover?.remove();
  activePillPopover = null;
}

export function renderCellDropdownPills(cell, meta, currentText) {
  if (!meta || (!meta.optionColors && !meta.multiSelect)) return false;
  const tokens = String(currentText || '').split(/\s*,\s*/).map(v => v.trim()).filter(Boolean);
  if (!tokens.length) return false;
  const wrap = document.createElement('span');
  wrap.className = 'sheet-pill-tags';
  tokens.forEach((tok, idx) => {
    const pill = document.createElement('span');
    pill.className = 'sheet-pill-tag';
    pill.textContent = tok;
    if (meta.optionColors) {
      const optIdx = Math.max(0, meta.options.indexOf(tok));
      const color = tagPaletteEntry(meta.optionColors[tok], optIdx >= 0 ? optIdx : idx);
      pill.style.backgroundColor = color.bg;
      pill.style.color = color.fg;
    }
    wrap.append(pill);
  });
  cell.replaceChildren(wrap);
  return true;
}

export function cellChoices(cell, metaOrOptions, currentText, onPick, {readOnly = false} = {}) {
  const meta = Array.isArray(metaOrOptions) ? {options: metaOrOptions, multiSelect: false, optionColors: null} : metaOrOptions;
  if (!meta?.options?.length) return;
  if (meta.optionColors || meta.multiSelect) renderCellDropdownPills(cell, meta, currentText);
  if (readOnly) return;

  if (meta.multiSelect || meta.optionColors) {
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'sheet-cell-choice sheet-cell-choice-pill';
    trigger.textContent = '▾';
    trigger.title = meta.multiSelect ? '多选下拉列表' : '选择选项';
    trigger.setAttribute('aria-label', '选择 ' + cell.dataset.address + ' 的值');
    trigger.onpointerdown = e => e.stopPropagation();
    trigger.ondblclick = e => e.stopPropagation();
    trigger.onclick = e => {
      e.stopPropagation();
      if (activePillPopover?.dataset.anchor === cell.dataset.address) { closePillPopover(); return; }
      closePillPopover();
      const editor = cell.closest('.document-spreadsheet');
      const pop = document.createElement('div');
      pop.className = 'sheet-pill-picker';
      pop.dataset.anchor = cell.dataset.address;
      pop.setAttribute('role', 'listbox');
      if (meta.multiSelect) pop.setAttribute('aria-multiselectable', 'true');
      const picked = new Set(String(currentText || '').split(/\s*,\s*/).map(v => v.trim()).filter(Boolean));
      meta.options.forEach((opt, i) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(picked.has(opt)));
        const tag = document.createElement('span');
        tag.className = 'sheet-pill-tag';
        tag.textContent = opt;
        if (meta.optionColors) {
          const color = tagPaletteEntry(meta.optionColors[opt], i);
          tag.style.backgroundColor = color.bg;
          tag.style.color = color.fg;
        }
        const check = document.createElement('i');
        check.className = 'sheet-pill-check';
        check.textContent = picked.has(opt) ? '✓' : '';
        item.append(tag, check);
        item.onpointerdown = ev => ev.stopPropagation();
        item.onclick = ev => {
          ev.stopPropagation();
          if (meta.multiSelect) {
            if (picked.has(opt)) picked.delete(opt); else picked.add(opt);
            item.setAttribute('aria-selected', String(picked.has(opt)));
            check.textContent = picked.has(opt) ? '✓' : '';
            onPick([...picked].join(', '));
          } else {
            closePillPopover();
            onPick(opt);
          }
        };
        pop.append(item);
      });
      if (picked.size) {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'sheet-pill-clear';
        clearBtn.textContent = '清空已选';
        clearBtn.onclick = ev => { ev.stopPropagation(); closePillPopover(); onPick(''); };
        pop.append(clearBtn);
      }
      (editor || document.body).append(pop);
      activePillPopover = pop;
      const r = cell.getBoundingClientRect();
      pop.style.left = Math.max(6, Math.min(r.left, innerWidth - pop.offsetWidth - 6)) + 'px';
      pop.style.top = (r.bottom + pop.offsetHeight + 8 <= innerHeight ? r.bottom + 3 : Math.max(6, r.top - pop.offsetHeight - 3)) + 'px';
      const dismiss = ev => {
        if (!pop.contains(ev.target) && ev.target !== trigger) {
          closePillPopover();
          document.removeEventListener('pointerdown', dismiss, true);
        }
      };
      document.addEventListener('pointerdown', dismiss, true);
    };
    cell.append(trigger);
    return;
  }

  const select = menu('选择 ' + cell.dataset.address + ' 的值', '▾', meta.options.map(v => [v, v]));
  select.className = 'sheet-cell-choice';
  // The cell already displays the value. The compact control shows its arrow.
  select.value = meta.options.includes(currentText) ? currentText : '';
  select.onpointerdown = e => e.stopPropagation();
  select.ondblclick = e => e.stopPropagation();
  select.onchange = () => { if (select.selectedIndex > 0) onPick(select.value); };
  cell.append(select);
}
