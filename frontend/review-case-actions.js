import { caseRemark, renderReviewPriority } from './test-case-review.js?v=21';

function openActionDialog({ id, title, content, submitText, run, onComplete, setup, pendingText = '正在处理，请稍候…', destructive = false, className = '' }) {
  if (document.getElementById(id)) return;
  const dialog = document.createElement('dialog');
  dialog.id = id;
  dialog.className = `bug-transfer-dialog ${className}`;
  dialog.setAttribute('aria-labelledby', `${id}Title`);
  dialog.innerHTML = `<form><header><h3 id="${id}Title">${title}</h3><button type="button" class="modal-close" data-dismiss aria-label="关闭">×</button></header><section>${content}
    <p data-result role="status" aria-live="polite"></p></section><footer>
    <button class="ghost-button" type="button" data-close ${destructive ? 'autofocus' : ''}>取消</button>
    <button class="${destructive ? 'modal-btn-danger' : 'primary-button'}" type="submit">${submitText}</button></footer></form>`;
  const trigger = document.activeElement;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  let busy = false;
  const close = () => {
    if (busy) return;
    dialog.close(); dialog.remove();
    if (trigger?.isConnected) trigger.focus();
  };
  dialog.querySelectorAll('[data-close], [data-dismiss]').forEach(button => button.onclick = close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || !form.reportValidity()) return;
    busy = true;
    const controls = [...form.querySelectorAll('button,input,textarea,select')];
    const disabledBefore = new Set(controls.filter(control => control.disabled));
    controls.forEach(control => control.disabled = true);
    const result = dialog.querySelector('[data-result]');
    result.textContent = pendingText;
    try {
      const value = await run(form);
      busy = false;
      close();
      onComplete(value);
    } catch (error) {
      result.textContent = error.message || '操作失败，请重试';
    } finally {
      busy = false;
      controls.forEach(control => control.disabled = disabledBefore.has(control) || control.dataset.locked === 'true');
    }
  };
  setup?.(form);
  dialog.showModal();
}

export function openCaseExecution({ ids, results, completeBatch, refresh, onComplete }) {
  const completed = new Set();
  const selectedResults = Object.fromEntries(ids.map(id => [id, results[id]]));
  openActionDialog({ id: 'caseExecutionDialog', title: '完成用例', submitText: '完成',
    content: `<p>为选中的 ${ids.length} 条执行用例提交结果，完成后移入“已完成”。</p>
      <p>通过 ${ids.filter(id => selectedResults[id] === 'passed').length} 条，失败 ${ids.filter(id => selectedResults[id] === 'failed').length} 条。</p>
      <label>实际结果<textarea name="actual_result" rows="4" placeholder="可填写执行情况或失败原因"></textarea></label>`,
    run: async form => {
      const actualResult = form.elements.actual_result.value.trim();
      const pending = ids.filter(id => !completed.has(id));
      let reason = '用例状态或负责人已变化，请刷新后核对';
      for (let offset = 0; offset < pending.length; offset += 500) {
        const items = pending.slice(offset, offset + 500).map(id => ({ id, result: selectedResults[id] }));
        try {
          const confirmed = await completeBatch({ items, actual_result: actualResult });
          for (const id of confirmed) completed.add(id);
        } catch (error) {
          reason = error.message || '请求失败';
          break;
        }
      }
      if (completed.size < ids.length) {
        await refresh();
        if (completed.size) form.querySelectorAll('select,textarea').forEach(control => control.dataset.locked = 'true');
        throw new Error(`${completed.size} 条已完成，${ids.length - completed.size} 条失败：${reason}。可重试未完成的用例。`);
      }
    }, onComplete,
  });
}

export function openCaseAssignment({ ids, members, escapeHTML, memberMarkup, assignBatch, onComplete }) {
  openActionDialog({ id: 'caseAssignmentDialog', title: '分配用例', submitText: '确认分配',
    pendingText: `正在分配 ${ids.length} 条用例…`,
    content: `<p>已选择 ${ids.length} 条用例</p><div class="case-assignee-field"><label id="caseAssigneeLabel">负责人</label><input type="hidden" name="assignee_id" value=""><button type="button" class="case-assignee-trigger" aria-labelledby="caseAssigneeLabel" aria-haspopup="listbox" aria-expanded="false"><span data-assignee-value>请选择项目成员</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button><div class="case-assignee-menu" hidden><input type="search" data-assignee-search placeholder="添加负责人" aria-label="搜索项目成员" autocomplete="off"><div class="case-assignee-options" role="listbox" aria-label="项目成员"></div></div></div>`,
    setup: form => {
      const trigger = form.querySelector('.case-assignee-trigger');
      const menu = form.querySelector('.case-assignee-menu');
      const search = form.querySelector('[data-assignee-search]');
      const options = form.querySelector('.case-assignee-options');
      const value = form.elements.assignee_id;
      const identity = member => memberMarkup ? memberMarkup(member) : `<span class="case-assignee-avatar">${escapeHTML(member.name.slice(0, 1))}</span><span>${escapeHTML(member.name)}</span>`;
      const render = () => {
        const query = search.value.trim().toLocaleLowerCase();
        const matches = members.filter(member => `${member.name} ${member.username || ''}`.toLocaleLowerCase().includes(query));
        options.innerHTML = [{ id: '', name: '-空-' }, ...matches].map(member => {
          const selected = String(member.id) === value.value;
          return `<button type="button" role="option" aria-selected="${selected}" data-member-id="${member.id}">${member.id ? identity(member) : '<span>-空-</span>'}${selected ? '<svg class="case-assignee-check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7"/></svg>' : ''}</button>`;
        }).join('') + (!matches.length ? '<p>没有匹配的成员</p>' : '');
      };
      trigger.onclick = () => {
        if (!menu.hidden) { closeMenu(); return; }
        search.value = ''; render();
        const rect = trigger.getBoundingClientRect();
        menu.style.width = `${rect.width}px`;
        menu.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - rect.width - 8))}px`;
        menu.style.top = `${rect.bottom + 4}px`;
        menu.style.maxHeight = `${Math.min(280, innerHeight - rect.bottom - 12)}px`;
        menu.hidden = false; trigger.setAttribute('aria-expanded', 'true'); search.focus();
      };
      const closeMenu = () => { menu.hidden = true; trigger.setAttribute('aria-expanded', 'false'); };
      form.addEventListener('pointerdown', event => { if (!menu.contains(event.target) && !trigger.contains(event.target)) closeMenu(); });
      form.addEventListener('keydown', event => { if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); event.stopPropagation(); closeMenu(); trigger.focus(); } });
      search.oninput = render;
      search.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); options.querySelector('button[data-member-id]:not([data-member-id=""])')?.focus(); } };
      options.onclick = event => {
        const option = event.target.closest('[data-member-id]');
        if (!option) return;
        value.value = option.dataset.memberId;
        const member = members.find(member => String(member.id) === value.value);
        form.querySelector('[data-assignee-value]').innerHTML = member ? identity(member) : '-空-';
        closeMenu(); trigger.focus();
      };
    },
    run: async form => {
      const assigneeID = Number(form.elements.assignee_id.value);
      if (!members.some(member => Number(member.id) === assigneeID)) throw new Error('请选择项目成员');
      if (ids.length > 10000) throw new Error('每次最多分配 10000 条用例，请分批选择');
      return assignBatch(ids, assigneeID);
    }, onComplete,
  });
}

export function openReviewCaseDelete({ item, escapeHTML, remove, onComplete }) {
  openActionDialog({ id: 'reviewCaseDeleteDialog', title: '删除用例', submitText: '删除用例', destructive: true,
    content: `<p>确认删除用例“${escapeHTML(item.title)}”吗？确认后将从用例评审中移除。</p>`,
    run: remove, onComplete,
  });
}

// Preserve existing step pairs when the edited text still identifies their boundaries.
function reviewStepParts(value, originals) {
  const lines = value.split('\n');
  const parts = [...originals];
  let first = 0, last = parts.length - 1;
  let start = 0, end = lines.length;
  while (first < last) {
    const size = parts[first].split('\n').length;
    if (lines.slice(start, start + size).join('\n') !== parts[first]) break;
    start += size;
    first++;
  }
  while (first < last) {
    const size = parts[last].split('\n').length;
    if (end - size < start || lines.slice(end - size, end).join('\n') !== parts[last]) break;
    end -= size;
    last--;
  }
  for (let i = first; i <= last; i++) {
    const size = parts[i].split('\n').length;
    const next = i === last ? end : start + size;
    if (next <= start || next > end) return null;
    // With multiple changed steps, a changed line count makes their boundary ambiguous.
    if (i === last && first < last && next - start !== size) return null;
    parts[i] = lines.slice(start, next).join('\n');
    start = next;
  }
  return parts.every(part => part.trim() && part === part.trim()) ? parts : null;
}

export function openReviewCaseEdit({ item, steps, modules, moduleName, escapeHTML: esc, save, onComplete }) {
  const text = value => esc(String(value ?? ''));
  const priorities = ['P0', 'P1', 'P2'];
  const fieldRow = (label, value, editor) => {
    const current = label === '等级'
      ? renderReviewPriority(value, esc, '—')
      : text(value || '—');
    return `<tr><th scope="row">${label}</th><td class="review-case-original-value">${current}</td><td class="review-case-edit-value">${editor}</td></tr>`;
  };
  const stepValues = field => steps.map(step => String(step[field] ?? '').replace(/\r\n?/g, '\n'));
  const stepsRow = (label, field, attribute) => {
    const content = stepValues(field).join('\n');
    return fieldRow(label, content, `<textarea ${attribute} aria-label="修改${label}" required rows="2">\n${text(content)}</textarea>`);
  };
  const remark = caseRemark(item);
  openActionDialog({ id: 'reviewCaseEditDialog', title: '更新用例', submitText: '保存更新', className: 'review-case-edit-dialog',
    content: `<table class="review-case-edit-table" aria-label="用例逐项修改" data-edit-steps>
      <colgroup><col class="review-case-field-column"><col><col></colgroup>
      <thead><tr><th scope="col">字段</th><th scope="col">当前内容</th><th scope="col">修改内容</th></tr></thead>
      <tbody>
      ${fieldRow('模块', moduleName, `<input name="module_name" aria-label="修改模块" maxlength="255" value="${text(moduleName)}">`)}
      ${fieldRow('测试点', item.title, `<input name="title" aria-label="修改测试点" required value="${text(item.title)}" />`)}
      ${fieldRow('等级', item.priority, `<select name="priority" aria-label="修改等级" required>${priorities.map(p => `<option${p === item.priority ? ' selected' : ''}>${p}</option>`).join('')}</select>`)}
      ${fieldRow('前置条件', item.precondition, `<textarea name="precondition" aria-label="修改前置条件" rows="2">${text(item.precondition)}</textarea>`)}
      ${stepsRow('操作步骤', 'action', 'data-action')}
      ${stepsRow('预期结果', 'expected_result', 'data-expected')}
      ${fieldRow('备注', remark, `<textarea name="remark" aria-label="修改备注" rows="2">${text(remark)}</textarea>`)}
      </tbody></table>`,
    setup: form => {
      if (!priorities.includes(item.priority)) form.elements.priority.selectedIndex = -1;
      const container = form.querySelector('[data-edit-steps]');
      const fittedHeights = new WeakMap();
      const manualHeights = new WeakMap();
      const fitText = control => {
        if (control.tagName !== 'TEXTAREA' || !control.getClientRects().length) return;
        const style = getComputedStyle(control);
        const minimum = Math.max(parseFloat(style.minHeight) || 0, manualHeights.get(control) || 0);
        const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
        const inset = parseFloat(style.getPropertyValue('--review-editor-padding-y')) || 7;
        const previousMinimum = control.style.minHeight;
        // Measure only the text, without the textarea's minimum height or padding.
        control.style.minHeight = '0';
        control.style.height = '0';
        control.style.paddingTop = '0';
        control.style.paddingBottom = '0';
        const textHeight = control.scrollHeight;
        const height = Math.max(minimum, textHeight + border + inset * 2);
        const padding = (height - border - textHeight) / 2;
        control.style.minHeight = previousMinimum;
        control.style.height = `${height}px`;
        control.style.paddingTop = `${padding}px`;
        control.style.paddingBottom = `${padding}px`;
        fittedHeights.set(control, control.offsetHeight);
      };
      let lastWidth = 0;
      const resize = new ResizeObserver(entries => {
        const width = container.getBoundingClientRect().width;
        if (!width) return;
        if (width !== lastWidth) {
          lastWidth = width;
          container.querySelectorAll('textarea').forEach(fitText);
          return;
        }
        for (const { target } of entries) {
          if (fittedHeights.has(target) && target.offsetHeight !== fittedHeights.get(target)) {
            manualHeights.set(target, parseFloat(target.style.height) || target.offsetHeight);
            fitText(target);
          }
        }
      });
      resize.observe(container);
      container.querySelectorAll('textarea').forEach(control => resize.observe(control));
      form.closest('dialog').addEventListener('close', () => resize.disconnect(), { once: true });
      container.querySelectorAll('textarea').forEach(control => {
        control.addEventListener('input', () => fitText(control));
        fitText(control);
      });
    },
    run: form => {
      const value = name => form.elements[name].value.trim();
      const action = form.querySelector('[data-action]').value.trim();
      const expectedResult = form.querySelector('[data-expected]').value.trim();
      if (!value('title') || !action || !expectedResult) throw new Error('请填写测试点、操作步骤和预期结果');
      const actions = reviewStepParts(action, stepValues('action'));
      const results = reviewStepParts(expectedResult, stepValues('expected_result'));
      const updatedSteps = steps.length && actions && results
        ? steps.map((step, i) => ({ step_order: step.step_order || i + 1, action: actions[i], expected_result: results[i] }))
        : [{ step_order: 1, action, expected_result: expectedResult }];
      if (!priorities.includes(value('priority'))) throw new Error('请选择 P0、P1 或 P2');
      const name = value('module_name');
      const moduleFields = name === moduleName ? { module_id: item.module_id || 0 }
        : { import_module: name || '未分类', module_id: modules.find(module => module.name === name)?.id || 0 };
      return save({ title: value('title'), ...moduleFields, priority: value('priority'), precondition: value('precondition'), case_type: item.case_type, remark: value('remark'), version_id: item.version_id || 0, assignee_id: item.assignee_id || 0 }, updatedSteps);
    }, onComplete,
  });
}

export function openReviewCaseMove({ count, sourceStatus, move, onComplete }) {
  const reviewDestination = sourceStatus === 'rejected' ? 'pending_review' : 'rejected';
  const reviewLabel = reviewDestination === 'pending_review' ? '待评审' : '未通过';
  openActionDialog({
    id: 'reviewCaseMoveDialog', title: '移动用例', submitText: '确认移动',
    content: `<p>已选择 ${count} 条用例，请选择移动目标：</p><fieldset><legend>移动至</legend>
      <label class="bug-transfer-option"><input type="radio" name="destination" value="${reviewDestination}" required><span>用例评审 · ${reviewLabel}</span></label>
      <label class="bug-transfer-option"><input type="radio" name="destination" value="in_library" required><span>测试用例</span></label>
      </fieldset><p>移至测试用例时，将确认评审通过并加入用例库。</p>`,
    run: async form => {
      const destination = form.elements.destination.value;
      form.querySelectorAll('input').forEach(input => input.dataset.locked = 'true');
      await move(destination);
      return destination;
    }, onComplete,
  });
}

export function openReviewCaseImport({ upload, onComplete }) {
  openActionDialog({
    id: 'reviewCaseImportDialog', title: '导入用例', submitText: '开始导入',
    content: `<label class="bug-transfer-file">选择 CSV 或 XLSX 文件<input type="file" name="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required></label>
      <p data-import-feature hidden></p>`,
    setup: form => {
      const input = form.elements.file;
      const preview = form.querySelector('[data-import-feature]');
      input.onchange = () => {
        const name = input.files[0]?.name.replace(/\.(csv|xlsx)$/i, '').trim();
        preview.hidden = !name;
        preview.textContent = name ? `功能名：${name}` : '';
      };
    },
    run: form => upload(form.elements.file.files[0], () => { form.elements.file.dataset.locked = 'true'; }),
    onComplete,
  });
}
