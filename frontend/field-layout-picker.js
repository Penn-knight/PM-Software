// A draft-only field selector. Persist only after the user confirms.
export function openFieldLayoutPicker(options) {
  const overlay = document.createElement('div');
  overlay.className = 'field-layout-overlay';
  overlay.id = 'fieldLayoutPicker';
  overlay.innerHTML = `<section class="field-layout-dialog" role="dialog" aria-modal="true" aria-labelledby="fieldLayoutTitle">
    <header class="modal-head"><h3 id="fieldLayoutTitle"></h3><button type="button" class="modal-close" data-close title="关闭" aria-label="关闭字段配置"><svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button></header>
    <div class="field-layout-body"><main><div class="field-layout-toolbar"><input type="search" placeholder="搜索字段" aria-label="搜索字段"><div class="field-layout-toolbar-actions"><button type="button" class="ghost-button" data-manage>字段设置</button><button type="button" class="ghost-button" data-create>＋ 新建字段</button></div></div><div class="field-layout-groups"></div><div class="field-manager-table-wrap" hidden></div></main>
    <aside><h3>当前选定的字段</h3><ol class="field-layout-selected"></ol></aside></div>
    <p class="field-layout-error" role="status" hidden></p><footer class="modal-foot"><button type="button" class="modal-btn-cancel" data-close>取消</button><button type="button" class="modal-btn-save" data-save>保存</button></footer></section>`;
  document.body.append(overlay);
  overlay.querySelector('#fieldLayoutTitle').textContent = options.title;
  let fields = options.fields(), selected = [...options.selected], dragKey = '', dropIndex = null, busy = false, managing = false;
  const search = overlay.querySelector('input');
  const groups = overlay.querySelector('.field-layout-groups');
  const list = overlay.querySelector('ol');
  const error = overlay.querySelector('[role=status]');
  const manager = overlay.querySelector('.field-manager-table-wrap');
  const icons = {
    edit:'<path d="m15 4 5 5M4 20l1-6L16 3l5 5L10 19Z"/>',
    delete:'<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>',
  };
  const icon = action => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">${icons[action]}</svg>`;
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function render() {
    fields = options.fields();
    selected = selected.filter(key => fields.some(f => f.key === key));
    for (const field of fields) if (field.locked && !selected.includes(field.key)) selected.push(field.key);
    const visible = fields.filter(f => f.label.toLowerCase().includes(search.value.trim().toLowerCase()));
    overlay.classList.toggle('is-field-manager', managing);
    overlay.querySelector('#fieldLayoutTitle').textContent = managing ? '字段设置' : options.title;
    overlay.querySelector('[data-manage]').hidden = managing;
    overlay.querySelector('[data-save]').textContent = managing ? '完成' : '保存';
    overlay.querySelector('footer [data-close]').hidden = managing;
    groups.hidden = managing;
    manager.hidden = !managing;
    if (managing) {
      const entries = options.management.fields().filter(f => f.label.toLowerCase().includes(search.value.trim().toLowerCase()));
      manager.innerHTML = `<table class="field-manager-table"><thead><tr><th>字段名（${entries.length}）</th><th>字段类型</th><th>系统字段</th><th>操作</th></tr></thead><tbody>${entries.map(f => `<tr data-field-key="${escape(f.key)}"><td>${escape(f.label)}</td><td>${escape(f.typeLabel)}</td><td>${f.system ? '是' : '否'}</td><td><div class="field-manager-actions"><button type="button" data-field-action="edit" aria-label="编辑${escape(f.label)}" title="编辑字段" ${f.editable ? '' : 'disabled'}>${icon('edit')}</button>${!f.system ? `<button type="button" data-field-action="delete" aria-label="删除${escape(f.label)}" title="删除字段">${icon('delete')}</button>` : ''}</div></td></tr>`).join('') || '<tr><td colspan="4">没有匹配的字段</td></tr>'}</tbody></table>`;
    }
    groups.innerHTML = [...new Set(visible.map(f => f.group))].map(group => `<section><h3>${escape(group)}</h3><div class="field-layout-grid">${visible.filter(f => f.group === group).map(f => `<label title="${escape(f.label)}"><input type="checkbox" data-key="${escape(f.key)}" ${selected.includes(f.key) ? 'checked' : ''} ${f.locked ? 'disabled' : ''}><span>${escape(f.label)}</span></label>`).join('')}</div></section>`).join('') || '<p class="field-layout-empty">没有匹配的字段</p>';
    list.innerHTML = selected.map(key => {
      const f = fields.find(f => f.key === key);
      const reorder = options.reorder !== false && !f.fixed;
      return `<li data-key="${escape(key)}" draggable="${reorder}"><button type="button" class="field-layout-drag" ${reorder ? '' : 'disabled'} aria-label="调整${escape(f.label)}顺序" title="拖动排序；方向键上下移动"><svg class="field-layout-grip" viewBox="0 0 16 16" aria-hidden="true"><circle cx="5" cy="4" r=".75"/><circle cx="10" cy="4" r=".75"/><circle cx="5" cy="8" r=".75"/><circle cx="10" cy="8" r=".75"/><circle cx="5" cy="12" r=".75"/><circle cx="10" cy="12" r=".75"/></svg></button><span>${escape(f.label)}</span>${f.locked ? '' : `<button type="button" data-remove aria-label="移除${escape(f.label)}" title="移除字段"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></svg></button>`}</li>`;
    }).join('');
  }
  function close() {
    if (busy) return;
    if (managing) { managing = false; error.hidden = true; render(); overlay.querySelector('[data-manage]').focus(); return; }
    overlay.remove();
    document.removeEventListener('keydown', keydown, true);
    if (options.restoreFocus) options.restoreFocus();
    else options.trigger?.focus();
  }
  function move(key, index) {
    if (options.reorder === false || fields.find(f => f.key === key)?.fixed) return;
    index = Math.max(fields.filter(f => f.fixed).length, index);
    selected.splice(selected.indexOf(key), 1);
    selected.splice(index, 0, key);
    render();
  }
  function keydown(event) {
    if (overlay.hidden || overlay.inert) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); }
    if (event.key === 'Tab') {
      const controls = [...overlay.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter(el => el.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    if (event.target.matches('.field-layout-drag') && ['ArrowUp','ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const key = event.target.closest('li').dataset.key;
      move(key, Math.max(0, Math.min(selected.length - 1, selected.indexOf(key) + (event.key === 'ArrowUp' ? -1 : 1))));
      [...list.children].find(el => el.dataset.key === key)?.querySelector('button').focus();
    }
  }
  document.addEventListener('keydown', keydown, true);
  search.addEventListener('input', render);
  groups.addEventListener('change', event => {
    const key = event.target.dataset.key;
    selected = selected.filter(k => k !== key);
    if (event.target.checked) selected.push(key);
    render();
  });
  function clearDropIndicator() {
    dropIndex = null;
    list.querySelectorAll('.is-drop-before, .is-drop-after').forEach(row => row.classList.remove('is-drop-before', 'is-drop-after'));
  }
  function finishDrag() {
    clearDropIndicator();
    list.querySelector('.is-dragging')?.classList.remove('is-dragging');
    dragKey = '';
  }
  function updateDropIndicator(event) {
    clearDropIndicator();
    if (!dragKey) return;
    const rows = [...list.children];
    const row = event.target.closest('li');
    if (row && !list.contains(row)) return;
    let boundary = rows.length;
    if (row) {
      const rect = row.getBoundingClientRect();
      boundary = rows.indexOf(row) + (event.clientY >= rect.top + rect.height / 2 ? 1 : 0);
    }
    boundary = Math.max(fields.filter(f => f.fixed).length, boundary);
    const sourceIndex = selected.indexOf(dragKey);
    const destination = boundary - (sourceIndex < boundary ? 1 : 0);
    if (destination === sourceIndex) return;
    dropIndex = destination;
    if (boundary < rows.length) rows[boundary].classList.add('is-drop-before');
    else rows.at(-1)?.classList.add('is-drop-after');
  }
  list.addEventListener('dragstart', event => {
    const row = event.target.closest('li');
    if (!row || row.draggable !== true || options.reorder === false) { event.preventDefault(); return; }
    dragKey = row.dataset.key;
    row.classList.add('is-dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragKey);
  });
  list.addEventListener('dragover', event => {
    if (!dragKey) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    updateDropIndicator(event);
  });
  list.addEventListener('dragleave', event => {
    if (!list.contains(event.relatedTarget)) clearDropIndicator();
  });
  list.addEventListener('dragend', finishDrag);
  list.addEventListener('drop', event => {
    if (!dragKey) return;
    event.preventDefault();
    updateDropIndicator(event);
    const key = dragKey, index = dropIndex;
    finishDrag();
    if (index !== null) move(key, index);
  });
  overlay.addEventListener('click', async event => {
    if (busy) return;
    if (event.target === overlay || event.target.closest('[data-close]')) return close();
    if (event.target.closest('[data-manage]')) { managing = !managing; error.hidden = true; render(); return; }
    const actionButton = event.target.closest('[data-field-action]');
    if (actionButton && !actionButton.disabled) {
      error.hidden = true; error.dataset.tone = 'error';
      const key = actionButton.closest('tr').dataset.fieldKey, action = actionButton.dataset.fieldAction;
      busy = true;
      if (action !== 'delete') overlay.inert = true;
      try { await options.management[action](key, actionButton); }
      catch (e) { error.textContent = e.message || '操作失败，请重试'; error.hidden = false; }
      finally { busy = false; overlay.inert = false; render(); search.focus(); }
      return;
    }
    const remove = event.target.closest('[data-remove]');
    if (remove) { selected = selected.filter(k => k !== remove.closest('li').dataset.key); render(); }
    if (event.target.closest('[data-create]')) {
      error.hidden = true; error.dataset.tone = 'error';
      overlay.inert = true;
      try { await options.create(event.target.closest('[data-create]')); }
      catch (e) { error.textContent = e.message || '无法新建字段，请重试'; error.hidden = false; }
      finally { overlay.inert = false; render(); overlay.querySelector('[data-create]').focus(); }
    }
    if (event.target.closest('[data-save]') && !busy) {
      if (managing) { managing = false; error.hidden = true; render(); return; }
      busy = true; overlay.querySelector('[data-save]').disabled = true; error.hidden = true; error.dataset.tone = 'error';
      try { await options.save([...selected]); busy = false; close(); }
      catch (e) { error.textContent = e.message || '保存失败，请重试'; error.hidden = false; }
      finally { busy = false; overlay.querySelector('[data-save]').disabled = false; }
    }
  });
  render(); search.focus();
}
