import {createSheetDialog} from './mac-dialog.js?v=2';
import {DROPDOWN_TAG_PALETTE, resolveDropdownRange} from './document-sheet-dropdowns.js?v=4';

const separators = /[,，\r\n\t]+/;

export function editDropdownOptions(editor, choices, range, meta = {}) {
  const doc = editor.ownerDocument, previous = doc.activeElement;
  const {dialog, form, body, footer, closeBtn} = createSheetDialog(doc, {kind: 'options', title: '设置下拉列表', message: range});
  dialog.classList.add('sheet-options-dialog');

  // Mode controls (单选/多选, 选项颜色, 选项来源)
  const controls = doc.createElement('div');
  controls.className = 'sheet-options-controls';
  controls.innerHTML = `
    <div class="sheet-options-row-group" role="radiogroup" aria-label="选择模式">
      <label><input type="radio" name="ddMode" value="single" ${meta.multiSelect ? '' : 'checked'}>单选</label>
      <label><input type="radio" name="ddMode" value="multi" ${meta.multiSelect ? 'checked' : ''}>多选</label>
    </div>
    <label class="sheet-options-check"><input type="checkbox" data-dd-colors ${meta.optionColors ? 'checked' : ''}>选项颜色</label>
    <div class="sheet-options-row-group" role="radiogroup" aria-label="选项来源">
      <label><input type="radio" name="ddSource" value="custom" ${meta.sourceRange ? '' : 'checked'}>自定义</label>
      <label><input type="radio" name="ddSource" value="range" ${meta.sourceRange ? 'checked' : ''}>引用数据</label>
    </div>`;

  const rangeWrap = doc.createElement('div');
  rangeWrap.className = 'sheet-options-range';
  rangeWrap.hidden = !meta.sourceRange;
  rangeWrap.innerHTML = `<label>引用单元格区域<input type="text" class="mac-sheet-input" data-dd-range placeholder="例如 A1:A8 或 Sheet2!A1:A8" value="${(meta.sourceRange || '').replaceAll('"', '&quot;')}"></label><small data-dd-range-preview></small>`;

  const customWrap = doc.createElement('div');
  customWrap.className = 'sheet-options-custom';
  customWrap.hidden = Boolean(meta.sourceRange);
  const rows = doc.createElement('div');
  rows.className = 'sheet-option-rows';
  const add = doc.createElement('button');
  add.type = 'button'; add.className = 'ghost-button'; add.textContent = '添加选项';
  customWrap.append(rows, add);

  const extraWrap = doc.createElement('details');
  extraWrap.className = 'sheet-options-extra';
  extraWrap.innerHTML = `<summary>更多选项设置</summary>
    <label class="sheet-options-check"><input type="checkbox" data-dd-allow-invalid ${meta.allowInvalid !== false ? 'checked' : ''}>允许输入列表外的值</label>
    <label>输入帮助提示<input type="text" class="mac-sheet-input" data-dd-prompt maxlength="120" placeholder="选中单元格时显示提示" value="${(meta.prompt || '').replaceAll('"', '&quot;')}"></label>`;

  const error = doc.createElement('p');
  error.className = 'mac-sheet-error'; error.setAttribute('role', 'alert'); error.hidden = true;
  const removeList = doc.createElement('button');
  removeList.type = 'button'; removeList.className = 'ghost-button sheet-options-remove'; removeList.textContent = '移除列表';
  const cancel = doc.createElement('button');
  cancel.type = 'button'; cancel.className = 'ghost-button'; cancel.textContent = '取消';
  const save = doc.createElement('button');
  save.type = 'submit'; save.className = 'primary-button'; save.textContent = '应用';
  body.append(controls, rangeWrap, customWrap, extraWrap, error);
  footer.append(removeList, cancel, save);

  const colorsToggle = controls.querySelector('[data-dd-colors]');
  const rangeInput = rangeWrap.querySelector('[data-dd-range]');
  const rangePreview = rangeWrap.querySelector('[data-dd-range-preview]');
  let dragRow = null;

  function syncColorsVisibility() {
    rows.classList.toggle('is-colored', colorsToggle.checked);
  }
  colorsToggle.onchange = syncColorsVisibility;

  function updateRangePreview() {
    if (!meta.sheet) { rangePreview.textContent = ''; return; }
    const resolved = resolveDropdownRange(meta.sheet, rangeInput.value, meta.allSheets);
    rangePreview.textContent = resolved.length
      ? '预览（' + resolved.length + ' 项）：' + resolved.slice(0, 6).join('、') + (resolved.length > 6 ? '…' : '')
      : (rangeInput.value.trim() ? '未在该区域找到非空单元格' : '输入本表或跨表单元格区域');
  }
  rangeInput.oninput = () => { error.hidden = true; updateRangePreview(); };

  controls.addEventListener('change', e => {
    if (e.target.name === 'ddSource') {
      const isRange = e.target.value === 'range';
      rangeWrap.hidden = !isRange;
      customWrap.hidden = isRange;
      error.hidden = true;
      if (isRange) { updateRangePreview(); rangeInput.focus(); }
    }
  });

  function numberRows() {
    [...rows.children].forEach((row, i) => {
      row.querySelector('input[type="text"]').setAttribute('aria-label', '选项 ' + (i + 1));
      row.querySelector('[data-remove-opt]').setAttribute('aria-label', '删除选项 ' + (i + 1));
    });
  }

  function rowFor(value, original = '', colorId = '') {
    const row = doc.createElement('div');
    row.className = 'sheet-option-row';
    row.dataset.original = original;
    row.draggable = true;
    const paletteIndex = colorId
      ? Math.max(0, DROPDOWN_TAG_PALETTE.findIndex(p => p.id === colorId))
      : rows.children.length % DROPDOWN_TAG_PALETTE.length;
    row.dataset.colorId = DROPDOWN_TAG_PALETTE[paletteIndex].id;

    const grip = doc.createElement('span');
    grip.className = 'sheet-option-grip';
    grip.textContent = '⋮⋮';
    grip.title = '拖拽调整顺序';
    grip.setAttribute('aria-hidden', 'true');

    const swatch = doc.createElement('button');
    swatch.type = 'button';
    swatch.className = 'sheet-option-color';
    const paintSwatch = () => {
      const entry = DROPDOWN_TAG_PALETTE.find(p => p.id === row.dataset.colorId) || DROPDOWN_TAG_PALETTE[0];
      swatch.style.background = entry.bg;
      swatch.style.color = entry.fg;
      swatch.title = '选项颜色：' + entry.label + '（点击切换）';
      swatch.setAttribute('aria-label', swatch.title);
    };
    paintSwatch();
    swatch.onclick = () => {
      const cur = DROPDOWN_TAG_PALETTE.findIndex(p => p.id === row.dataset.colorId);
      row.dataset.colorId = DROPDOWN_TAG_PALETTE[(cur + 1) % DROPDOWN_TAG_PALETTE.length].id;
      paintSwatch();
    };

    const input = doc.createElement('input');
    input.type = 'text'; input.className = 'mac-sheet-input'; input.value = value;
    input.placeholder = '输入选项，可粘贴多项'; input.autocomplete = 'off';

    const remove = doc.createElement('button');
    remove.type = 'button'; remove.className = 'ghost-button'; remove.dataset.removeOpt = ''; remove.textContent = '×';
    remove.onclick = () => {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      if (!rows.children.length) rows.append(rowFor(''));
      numberRows();
      (next || rows.firstElementChild).querySelector('input[type="text"]').focus();
      error.hidden = true;
    };

    function expand(text, focusLast) {
      const items = text.split(separators);
      if (items.length === 1) return;
      if (items.map(v => v.trim()).filter(Boolean).join(',').length + 2 > 255) {
        error.textContent = '选项总长度超过 Excel 支持的 255 个字符'; error.hidden = false;
        return;
      }
      input.value = items.shift();
      let last = row;
      for (const [i, item] of items.entries()) {
        if (!item.trim() && i < items.length - 1) continue;
        const inserted = rowFor(item.trim());
        last.after(inserted); last = inserted;
      }
      numberRows();
      if (focusLast) last.querySelector('input[type="text"]').focus();
    }
    input.oninput = e => { error.hidden = true; if (!e.isComposing) expand(input.value, true); };
    input.oncompositionend = () => expand(input.value, true);
    input.onpaste = e => {
      const raw = e.clipboardData?.getData('text/plain');
      if (!raw || !separators.test(raw)) return;
      e.preventDefault(); error.hidden = true;
      expand(input.value.slice(0, input.selectionStart) + raw + input.value.slice(input.selectionEnd), true);
    };

    row.addEventListener('dragstart', e => { dragRow = row; row.classList.add('is-dragging'); e.dataTransfer?.setData('text/plain', ''); });
    row.addEventListener('dragend', () => { row.classList.remove('is-dragging'); dragRow = null; numberRows(); });
    row.addEventListener('dragover', e => {
      if (!dragRow || dragRow === row) return;
      e.preventDefault();
      const box = row.getBoundingClientRect();
      if (e.clientY < box.top + box.height / 2) row.before(dragRow); else row.after(dragRow);
    });

    row.append(grip, swatch, input, remove);
    return row;
  }

  for (const value of choices.length ? choices : ['']) {
    const existingColor = meta.optionColors?.[value];
    const colorId = typeof existingColor === 'string' ? existingColor : existingColor?.id || '';
    rows.append(rowFor(value, value, colorId));
  }
  numberRows();
  syncColorsVisibility();
  if (meta.sourceRange) updateRangePreview();

  add.onclick = () => { const row = rowFor(''); rows.append(row); numberRows(); row.querySelector('input[type="text"]').focus(); };
  cancel.onclick = closeBtn.onclick = () => dialog.close('cancel');
  dialog.onclick = e => { if (e.target === dialog) dialog.close('cancel'); };

  let result = null;
  removeList.onclick = () => {
    result = {values: [], renamed: new Map(), multiSelect: false, optionColors: null, sourceRange: ''};
    dialog.close('remove');
  };

  form.onsubmit = e => {
    e.preventDefault();
    const multiSelect = controls.querySelector('input[name="ddMode"]:checked')?.value === 'multi';
    const isRange = controls.querySelector('input[name="ddSource"]:checked')?.value === 'range';
    const useColors = colorsToggle.checked;
    const allowInvalid = extraWrap.querySelector('[data-dd-allow-invalid]').checked;
    const prompt = extraWrap.querySelector('[data-dd-prompt]').value.trim();

    if (isRange) {
      const ref = rangeInput.value.trim().replace(/^=/, '');
      if (!ref) { error.textContent = '请输入引用的单元格区域，例如 A1:A8'; error.hidden = false; return; }
      const resolved = meta.sheet ? resolveDropdownRange(meta.sheet, ref, meta.allSheets) : [];
      const optionColors = useColors ? Object.fromEntries(resolved.map((v, i) => [v, DROPDOWN_TAG_PALETTE[i % DROPDOWN_TAG_PALETTE.length].id])) : null;
      result = {values: resolved, renamed: new Map(), multiSelect, optionColors, sourceRange: ref, allowInvalid, prompt};
      dialog.close('apply');
      return;
    }

    const values = [], renamed = new Map(), optionColors = {};
    for (const row of rows.children) {
      const name = row.querySelector('input[type="text"]').value.trim(), old = row.dataset.original;
      if (!name) continue;
      if (!values.includes(name)) {
        values.push(name);
        if (useColors) optionColors[name] = row.dataset.colorId || DROPDOWN_TAG_PALETTE[0].id;
      }
      if (old && old !== name) renamed.set(old, name);
    }
    const message = !values.length ? '至少填写一个选项'
      : values.some(v => v.includes('"')) ? '选项不能包含双引号'
        : values.join(',').length + 2 > 255 ? '选项总长度超过 Excel 支持的 255 个字符' : '';
    if (message) { error.textContent = message; error.hidden = false; return; }
    result = {values, renamed, multiSelect, optionColors: useColors ? optionColors : null, sourceRange: '', allowInvalid, prompt};
    dialog.close('apply');
  };

  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (previous?.isConnected) previous.focus({preventScroll: true});
      resolve(result);
    }, {once: true});
    editor.append(dialog);
    dialog.showModal();
    (meta.sourceRange ? rangeInput : rows.firstElementChild.querySelector('input[type="text"]')).focus();
  });
}
