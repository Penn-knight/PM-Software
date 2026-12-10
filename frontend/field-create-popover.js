import { fieldTypeLabels, fieldOptionTypes, fieldTypeIcon } from './field-types.js?v=1';
import { renderFieldOptionRows } from './field-option-rows.js?v=1';

const creationTypes = Object.entries(fieldTypeLabels).filter(([key]) => key !== 'checkbox');

export function openFieldCreatePopover({anchor, count, save, optionEditor, initial = null, lockedType = false, lockedTitle = false, fixedOptions = false}) {
  return new Promise(resolve => {
    const trigger = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'field-create-overlay';
    overlay.innerHTML = `<form class="field-create-popover" role="dialog" aria-modal="true" aria-label="新建字段">
      <p class="field-create-limit">最多可以配置50个自定义字段</p>
      <label>字段名<input name="title" maxlength="64" placeholder="请输入字段名" required autocomplete="off"></label>
      <div class="field-create-type"><span id="fieldCreateTypeLabel">字段类型</span><select name="type" hidden data-compact-dropdown-ignore>${creationTypes.map(([key,label]) => `<option value="${key}">${label}</option>`).join('')}</select><button type="button" data-type-toggle aria-labelledby="fieldCreateTypeLabel fieldCreateTypeValue" aria-haspopup="listbox" aria-expanded="false"><span id="fieldCreateTypeValue">单行文本</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button><div class="field-create-type-menu" role="listbox" aria-label="字段类型" hidden>${creationTypes.map(([key,label]) => `<button type="button" role="option" aria-selected="${key === 'text'}" data-field-type="${key}">${fieldTypeIcon(key)}<span>${label}</span></button>`).join('')}</div></div>
      <section class="field-create-options" aria-label="选项内容" hidden><div class="task-custom-field-options"></div><button type="button" class="task-custom-field-add-option" data-add-option>＋ 添加选项</button></section>
      <p class="field-create-status" role="status" hidden></p>
      <footer><button type="button" class="modal-btn-cancel" data-cancel>取消</button><button type="submit" class="modal-btn-save" data-create-only>创建字段</button></footer>
    </form>`;
    document.body.append(overlay);
    const form = overlay.querySelector('form'), status = form.querySelector('[role=status]');
    const optionsLabel = form.querySelector('.field-create-options');
    const optionRows = form.querySelector('.task-custom-field-options');
    const typeMenu = form.querySelector('.field-create-type-menu'), typeToggle = form.querySelector('[data-type-toggle]');
    const values = initial ? [...initial.options] : ['', ''];
    const metadata = values.map((_, index) => ({color:'gray', ...initial?.metadata?.[index]}));
    if (initial) {
      form.classList.add('is-editing'); form.setAttribute('aria-label','编辑字段');
      form.querySelector('.field-create-limit').remove();
      form.elements.title.value = initial.title;
      form.elements.title.readOnly = lockedTitle;
      if (![...form.elements.type.options].some(option => option.value === initial.type)) form.elements.type.add(new Option(fieldTypeLabels[initial.type], initial.type));
      form.elements.type.value = initial.type;
      form.querySelector('#fieldCreateTypeValue').textContent = fieldTypeLabels[initial.type];
      typeMenu.querySelectorAll('button').forEach(button => button.setAttribute('aria-selected',String(button.dataset.fieldType === initial.type)));
      typeToggle.disabled = lockedType;
      optionsLabel.hidden = !fieldOptionTypes.has(initial.type);
      optionsLabel.insertAdjacentHTML('afterbegin','<h4>选项内容</h4>');
      form.querySelector('[data-add-option]').hidden = fixedOptions;
      form.querySelector('footer').classList.add('modal-foot');
      form.querySelector('[data-create-only]').textContent = '保存字段';
    }
    const renderOptions = () => {
      optionEditor.colorPicker.close(false);
      renderFieldOptionRows({container:optionRows, values, metadata, ...optionEditor, canRemove:!fixedOptions, onMove:(from,to) => {
        if (to < 0 || to >= values.length || from === to) return false;
        values.splice(to,0,...values.splice(from,1)); metadata.splice(to,0,...metadata.splice(from,1));
        renderOptions(); return true;
      }});
      form.querySelector('[data-add-option]').disabled = values.length >= 100;
      place();
    };
    let busy = false;
    const place = () => {
      const rect = anchor?.getBoundingClientRect();
      form.style.left = `${Math.max(12, Math.min(rect ? rect.right - form.offsetWidth : (innerWidth - form.offsetWidth) / 2, innerWidth - form.offsetWidth - 12))}px`;
      form.style.top = `${Math.max(12, Math.min(rect ? rect.bottom + 6 : (innerHeight - form.offsetHeight) / 2, innerHeight - form.offsetHeight - 12))}px`;
    };
    const close = value => {
      if (busy) return;
      optionEditor.colorPicker.close(false);
      overlay.remove(); window.removeEventListener('resize', place); document.removeEventListener('keydown', keydown, true);
      if (trigger?.isConnected) trigger.focus();
      resolve(value);
    };
    function keydown(event) {
      if (document.querySelector('.field-color-popover')) return;
      if (event.key === 'Escape' && !typeMenu.hidden) { event.preventDefault(); event.stopImmediatePropagation(); toggleTypes(false); typeToggle.focus(); return; }
      if (!typeMenu.hidden && ['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
        event.preventDefault();
        const choices = [...typeMenu.querySelectorAll('button')], index = choices.indexOf(document.activeElement);
        choices[event.key === 'Home' ? 0 : event.key === 'End' ? choices.length-1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length].focus(); return;
      }
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(null); }
      if (event.key === 'Tab') {
        const controls = [...form.querySelectorAll('input,select,textarea,button')].filter(el => !el.disabled && el.getClientRects().length);
        if (!controls.length) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus(); }
        if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus(); }
      }
    }
    document.addEventListener('keydown', keydown, true); window.addEventListener('resize', place);
    const toggleTypes = open => { typeMenu.hidden = !open; typeToggle.setAttribute('aria-expanded', String(open)); place(); };
    typeToggle.addEventListener('click', () => { toggleTypes(typeMenu.hidden); if (!typeMenu.hidden) typeMenu.querySelector('[aria-selected=true]').focus(); });
    typeMenu.addEventListener('click', event => {
      const choice = event.target.closest('[data-field-type]'); if (!choice) return;
      form.elements.type.value = choice.dataset.fieldType;
      form.querySelector('#fieldCreateTypeValue').textContent = fieldTypeLabels[choice.dataset.fieldType];
      typeMenu.querySelectorAll('button').forEach(button => button.setAttribute('aria-selected',String(button === choice)));
      optionsLabel.hidden = !fieldOptionTypes.has(choice.dataset.fieldType);
      toggleTypes(false); if (!optionsLabel.hidden) renderOptions(); typeToggle.focus();
    });
    optionRows.addEventListener('input', event => {
      const input = event.target.closest('[data-task-custom-field-option-input]');
      if (input) { values[Number(input.dataset.taskCustomFieldOptionInput)] = input.value; status.hidden = true; }
    });
    optionRows.addEventListener('click', event => {
      const button = event.target.closest('[data-task-custom-field-option-remove]'); if (!button || fixedOptions) return;
      const index = Number(button.dataset.taskCustomFieldOptionRemove); values.splice(index,1); metadata.splice(index,1); renderOptions();
    });
    form.querySelector('[data-add-option]').addEventListener('click', () => {
      if (values.length >= 100 || fixedOptions) return;
      values.push(''); metadata.push({color:'gray'}); renderOptions(); optionRows.lastElementChild.querySelector('input').focus();
    });
    overlay.addEventListener('click', event => { if (event.target === overlay || event.target.closest('[data-cancel]')) close(null); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      status.hidden = true;
      const data = new FormData(form), title = String(data.get('title')).trim();
      if (!title) { form.elements.title.focus(); return; }
      const options = optionsLabel.hidden ? [] : values.map(value => value.trim());
      if (!optionsLabel.hidden && (!options.length || options.some(value => !value) || new Set(options).size !== options.length)) {
        status.textContent = '请填写选项内容，选项不能为空或重复。'; status.hidden = false; place(); return;
      }
      busy = true; form.setAttribute('aria-busy','true');
      [...form.elements].forEach(el => el.disabled = true);
      try {
        const key = await save({title, type:String(data.get('type')), options, metadata:optionsLabel.hidden ? [] : metadata});
        busy = false; close({key});
      } catch (error) {
        status.textContent = error.message || '创建失败，请重试'; status.hidden = false;
        busy = false; [...form.elements].forEach(el => el.disabled = false); form.setAttribute('aria-busy','false'); place();
        typeToggle.disabled = lockedType;
        if (fixedOptions) optionRows.querySelectorAll('[data-task-custom-field-option-remove]').forEach(button => button.disabled = true);
      }
    });
    if (!initial && count >= 50) {
      status.textContent = '已达到50个自定义字段上限。'; status.hidden = false;
      form.querySelectorAll('[type=submit]').forEach(button => button.disabled = true);
    }
    if (initial && !optionsLabel.hidden) renderOptions();
    place(); form.elements.title.focus();
  });
}
