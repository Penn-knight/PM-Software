// Non-invasive multi-select checkboxes (with Shift+Click range select) & macOS contextual Bulk Action menu

export function computeRangeSelection(orderedIDs, lastID, targetID, checked, currentSet) {
  const next = new Set(currentSet);
  const startIdx = orderedIDs.indexOf(lastID);
  const endIdx = orderedIDs.indexOf(targetID);
  if (startIdx >= 0 && endIdx >= 0) {
    const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
    for (let i = lo; i <= hi; i++) {
      if (checked) next.add(orderedIDs[i]);
      else next.delete(orderedIDs[i]);
    }
  } else if (checked) {
    next.add(targetID);
  } else {
    next.delete(targetID);
  }
  return next;
}

const escAttr = value => String(value ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escText = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');

const ICONS = {
  bulk: '<svg class="mac-bulk-trigger-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h7M2.5 8h5M2.5 12h4"/><path d="m9.5 9.8 1.7 1.7 3-3.4"/></svg>',
  chevronDown: '<svg class="mac-bulk-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3"/></svg>',
  chevronRight: '<svg class="mac-bulk-item-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.75 7.75 6 4.5 9.25"/></svg>',
  status: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2" fill="currentColor" stroke="none"/></svg>',
  priority: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5v11M3.5 3.2h8.2l-1.8 2.6 1.8 2.6H3.5"/></svg>',
  severity: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5 14 13H2L8 2.5Z"/><path d="M8 6.5v3M8 11.2v.2"/></svg>',
  assignee: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.2" r="2.5"/><path d="M3 13.2c.8-2.6 2.7-3.9 5-3.9s4.2 1.3 5 3.9"/></svg>',
  trash: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.4h10.4M6 4.4V3a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.4M4.3 4.4l.6 8.4a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.6-8.4"/></svg>',
};

export function createWorkItemBulkController({
  kind,
  getOptions,
  onApply,
  onDelete,
  doc = globalThis.document,
}) {
  const selected = new Set();
  let lastClickedID = 0;
  let visibleIDs = [];
  let busy = false;
  let bar = null;
  let menu = null;
  let submenu = null;
  let anchorTable = null;
  let menuOpen = false;
  let activeSubAction = '';
  let cachedOptions = {};
  let globalsBound = false;

  function resolveOptions() {
    const opts = typeof getOptions === 'function' ? (getOptions() || {}) : {};
    const canEdit = opts.canEdit !== false;
    const canAssign = opts.canAssign !== undefined ? Boolean(opts.canAssign) : canEdit;
    const canDelete = opts.canDelete !== false;
    return {
      statuses: opts.statuses || [],
      priorities: opts.priorities || [],
      severities: opts.severities || [],
      members: opts.members || [],
      canEdit,
      canAssign,
      canDelete,
    };
  }

  function hasAnyAction(opts) {
    return (
      (opts.canEdit && (opts.statuses.length > 0 || opts.priorities.length > 0 || (kind === 'bug' && opts.severities.length > 0)))
      || (opts.canAssign && opts.members.length > 0)
      || opts.canDelete
    );
  }

  function closeMenus({ restoreFocus = false } = {}) {
    if (!menuOpen && !activeSubAction) return;
    menuOpen = false;
    activeSubAction = '';
    if (menu) menu.hidden = true;
    if (submenu) {
      submenu.hidden = true;
      submenu.replaceChildren();
    }
    const trigger = bar?.querySelector('.mac-bulk-trigger');
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
    }
  }

  function bindGlobalListeners() {
    if (globalsBound || !doc) return;
    globalsBound = true;
    doc.addEventListener('pointerdown', event => {
      if (!menuOpen) return;
      const target = event.target;
      if (bar?.contains(target) || menu?.contains(target) || submenu?.contains(target)) return;
      closeMenus();
    });
    doc.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menuOpen) {
        event.preventDefault();
        closeMenus({ restoreFocus: true });
      }
    });
    doc.defaultView?.addEventListener('resize', () => {
      if (!menuOpen) return;
      positionMenu();
      if (activeSubAction) {
        const activeBtn = menu?.querySelector(`.mac-bulk-menu-item[data-bulk-sub="${activeSubAction}"]`);
        if (activeBtn) openSubmenu(activeSubAction, activeBtn);
      }
    });
  }

  function ensureElements() {
    if (!bar) {
      bar = doc.createElement('div');
      bar.className = 'mac-bulk-dropdown';
      bar.dataset.bulkBar = kind;
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', kind === 'task' ? '任务批量操作' : '缺陷批量操作');
      bar.hidden = true;
    }
    if (!menu) {
      menu = doc.createElement('div');
      menu.className = 'mac-bulk-menu';
      menu.dataset.bulkMenu = kind;
      menu.setAttribute('role', 'menu');
      menu.hidden = true;
      doc.body?.append(menu);
    }
    if (!submenu) {
      submenu = doc.createElement('div');
      submenu.className = 'mac-bulk-submenu';
      submenu.dataset.bulkSubmenu = kind;
      submenu.setAttribute('role', 'menu');
      submenu.hidden = true;
      doc.body?.append(submenu);
    }

    const panel = anchorTable?.closest?.('.data-panel');
    const titleGroup = panel?.querySelector?.('.panel-head .mac-panel-title-group');
    if (titleGroup) {
      if (bar.parentElement !== titleGroup) titleGroup.append(bar);
      bar.dataset.bulkPlacement = 'toolbar';
    } else if (!bar.isConnected && doc?.body) {
      doc.body.append(bar);
      delete bar.dataset.bulkPlacement;
    }
    bindGlobalListeners();
    return bar;
  }

  function clear() {
    lastClickedID = 0;
    if (!selected.size) return;
    selected.clear();
    closeMenus();
    syncBar();
    doc.querySelectorAll(`input.mac-bulk-check[data-bulk-kind="${kind}"]`).forEach(input => {
      input.checked = false;
      input.indeterminate = false;
    });
    doc.querySelectorAll(`tr.is-bulk-selected[data-bulk-row-kind="${kind}"]`).forEach(tr => tr.classList.remove('is-bulk-selected'));
  }

  function syncHeaderCheckbox(table) {
    const allBox = table?.querySelector(`thead input.mac-bulk-check--all[data-bulk-kind="${kind}"]`);
    if (!allBox) return;
    const selectedCount = visibleIDs.filter(id => selected.has(id)).length;
    allBox.checked = visibleIDs.length > 0 && selectedCount === visibleIDs.length;
    allBox.indeterminate = selectedCount > 0 && selectedCount < visibleIDs.length;
  }

  function positionMenu() {
    const trigger = bar?.querySelector('.mac-bulk-trigger');
    if (!trigger || !menu || menu.hidden) return;
    const rect = trigger.getBoundingClientRect();
    const vw = doc.defaultView?.innerWidth || doc.documentElement?.clientWidth || 1280;
    const vh = doc.defaultView?.innerHeight || doc.documentElement?.clientHeight || 800;
    const mw = menu.offsetWidth || 176;
    const mh = menu.offsetHeight || 200;
    const left = Math.max(8, Math.min(rect.left, vw - mw - 8));
    const top = rect.bottom + mh + 10 <= vh ? rect.bottom + 6 : Math.max(8, rect.top - mh - 6);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function renderSubmenuOption(action, item) {
    if (action === 'assignee') {
      const avatar = item.avatarUrl
        ? `<span class="mac-bulk-sub-avatar" aria-hidden="true"><img src="${escAttr(item.avatarUrl)}" alt="" /></span>`
        : `<span class="mac-bulk-sub-avatar" style="background:${escAttr(item.avatarColor || '#2563eb')};color:#fff" aria-hidden="true">${escText(item.avatarInitial || '?')}</span>`;
      return `<button type="button" class="mac-bulk-sub-item is-member" role="menuitem" data-sub-action="assignee" data-sub-value="${escAttr(item.value)}">${avatar}<span class="mac-bulk-sub-name">${escText(item.label)}</span></button>`;
    }
    const pillClass = action === 'status'
      ? 'mac-bulk-pill mac-bulk-pill--status'
      : action === 'priority'
        ? 'mac-bulk-pill mac-bulk-pill--priority'
        : 'mac-bulk-pill mac-bulk-pill--severity';
    return `<button type="button" class="mac-bulk-sub-item" role="menuitem" data-sub-action="${escAttr(action)}" data-sub-value="${escAttr(item.value)}"><span class="${pillClass}" data-value="${escAttr(item.value)}">${escText(item.label)}</span></button>`;
  }

  function openSubmenu(action, anchorItem) {
    if (!submenu || !menu || menu.hidden) return;
    const items = action === 'status'
      ? cachedOptions.statuses
      : action === 'priority'
        ? cachedOptions.priorities
        : action === 'severity'
          ? cachedOptions.severities
          : action === 'assignee'
            ? cachedOptions.members
            : [];
    if (!items.length) {
      activeSubAction = '';
      submenu.hidden = true;
      return;
    }
    activeSubAction = action;
    menu.querySelectorAll('.mac-bulk-menu-item[data-bulk-sub]').forEach(el => {
      el.classList.toggle('is-active', el.dataset.bulkSub === action);
      el.setAttribute('aria-expanded', String(el.dataset.bulkSub === action));
    });
    submenu.dataset.subKind = action;
    submenu.innerHTML = items.map(item => renderSubmenuOption(action, item)).join('');
    submenu.hidden = false;

    const itemRect = anchorItem.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const vw = doc.defaultView?.innerWidth || doc.documentElement?.clientWidth || 1280;
    const vh = doc.defaultView?.innerHeight || doc.documentElement?.clientHeight || 800;
    const sw = submenu.offsetWidth || 140;
    const sh = submenu.offsetHeight || 160;
    const fitsRight = menuRect.right + sw + 10 <= vw;
    const left = fitsRight ? menuRect.right + 4 : Math.max(8, menuRect.left - sw - 4);
    const top = Math.max(8, Math.min(itemRect.top - 4, vh - sh - 8));
    submenu.style.left = `${left}px`;
    submenu.style.top = `${top}px`;

    submenu.querySelectorAll('button[data-sub-action]').forEach(btn => {
      btn.onclick = async () => {
        const targetAction = btn.dataset.subAction;
        const targetValue = btn.dataset.subValue;
        closeMenus();
        if (!targetValue || busy) return;
        busy = true;
        syncBar();
        try {
          const done = await onApply?.(targetAction, targetValue, [...selected]);
          if (done) clear();
        } finally {
          busy = false;
          syncBar();
        }
      };
    });
  }

  function renderMenuContent(count) {
    if (!menu) return;
    const opts = cachedOptions;
    const rows = [];
    if (opts.canEdit && opts.statuses.length) {
      rows.push(`<button type="button" class="mac-bulk-menu-item" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-bulk-sub="status">${ICONS.status}<span>批量改状态</span>${ICONS.chevronRight}</button>`);
    }
    if (opts.canEdit && opts.priorities.length) {
      rows.push(`<button type="button" class="mac-bulk-menu-item" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-bulk-sub="priority">${ICONS.priority}<span>批量改优先级</span>${ICONS.chevronRight}</button>`);
    }
    if (opts.canEdit && kind === 'bug' && opts.severities.length) {
      rows.push(`<button type="button" class="mac-bulk-menu-item" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-bulk-sub="severity">${ICONS.severity}<span>批量改严重程度</span>${ICONS.chevronRight}</button>`);
    }
    if (opts.canAssign && opts.members.length) {
      rows.push(`<button type="button" class="mac-bulk-menu-item" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-bulk-sub="assignee">${ICONS.assignee}<span>批量指派</span>${ICONS.chevronRight}</button>`);
    }
    const deleteRow = opts.canDelete
      ? `${rows.length ? '<div class="mac-bulk-menu-sep" role="separator"></div>' : ''}<button type="button" class="mac-bulk-menu-item is-danger" role="menuitem" data-bulk-delete>${ICONS.trash}<span>批量删除</span></button>`
      : '';

    menu.innerHTML = `
      <div class="mac-bulk-menu-head">
        <span>已选 <strong>${count}</strong> 项</span>
        <button type="button" class="mac-bulk-menu-clear" data-bulk-clear>取消选择</button>
      </div>
      <div class="mac-bulk-menu-list">${rows.join('')}${deleteRow}</div>
    `;

    menu.querySelector('[data-bulk-clear]')?.addEventListener('click', clear);
    menu.querySelectorAll('.mac-bulk-menu-item[data-bulk-sub]').forEach(btn => {
      const action = btn.dataset.bulkSub;
      btn.addEventListener('mouseenter', () => openSubmenu(action, btn));
      btn.addEventListener('click', event => {
        event.stopPropagation();
        openSubmenu(action, btn);
      });
    });
    menu.querySelector('[data-bulk-delete]')?.addEventListener('mouseenter', () => {
      activeSubAction = '';
      if (submenu) submenu.hidden = true;
      menu.querySelectorAll('.mac-bulk-menu-item[data-bulk-sub]').forEach(el => {
        el.classList.remove('is-active');
        el.setAttribute('aria-expanded', 'false');
      });
    });
    menu.querySelector('[data-bulk-delete]')?.addEventListener('click', async () => {
      closeMenus();
      if (busy) return;
      busy = true;
      syncBar();
      try {
        const done = await onDelete?.([...selected]);
        if (done) clear();
      } finally {
        busy = false;
        syncBar();
      }
    });
  }

  function openMenu() {
    if (busy || !selected.size) return;
    cachedOptions = resolveOptions();
    if (!hasAnyAction(cachedOptions)) return;
    ensureElements();
    renderMenuContent(selected.size);
    menuOpen = true;
    activeSubAction = '';
    if (submenu) submenu.hidden = true;
    menu.hidden = false;
    const trigger = bar?.querySelector('.mac-bulk-trigger');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    positionMenu();
  }

  function syncBar() {
    if (!doc?.body) return;
    const el = ensureElements();
    const ids = [...selected];
    if (ids.length) cachedOptions = resolveOptions();
    const canShow = ids.length > 0 && hasAnyAction(cachedOptions);
    el.hidden = !canShow;
    if (!canShow) {
      closeMenus();
      el.replaceChildren();
      return;
    }

    el.innerHTML = `
      <button type="button" class="mac-bulk-trigger" aria-haspopup="menu" aria-expanded="${menuOpen ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>
        ${ICONS.bulk}
        <span>${busy ? '处理中…' : '批量操作'}</span>
        <span class="mac-bulk-count mac-bulk-badge"><strong>${ids.length}</strong></span>
        ${ICONS.chevronDown}
      </button>
    `;

    const trigger = el.querySelector('.mac-bulk-trigger');
    trigger.onclick = event => {
      event.stopPropagation();
      if (menuOpen) closeMenus();
      else openMenu();
    };

    if (menuOpen) {
      renderMenuContent(ids.length);
      positionMenu();
    }
  }

  function syncTable(
    table,
    rowSelector = kind === 'task' ? 'tbody tr[data-task-id]' : 'tbody tr[data-bug-id]',
    idExtractor = tr => tr.dataset?.[kind === 'task' ? 'taskId' : 'bugId'],
  ) {
    if (!table || !doc) return;
    anchorTable = table;
    const idAttr = kind === 'task' ? 'data-task-field-key="task-id"' : 'data-bug-column-key="number"';
    const headCell = table.querySelector(`thead th[${idAttr}]`);
    const rows = [...table.querySelectorAll(rowSelector)];
    visibleIDs = [];

    for (const tr of rows) {
      const id = Number(idExtractor(tr));
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      visibleIDs.push(id);
      tr.dataset.bulkRowKind = kind;
      tr.classList.toggle('is-bulk-selected', selected.has(id));
      const cell = tr.querySelector(`td[${idAttr}]`);
      if (!cell || cell.querySelector(`input.mac-bulk-check[data-bulk-kind="${kind}"]`)) continue;
      cell.classList.add('mac-bulk-id-cell');
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.className = 'mac-bulk-check';
      box.dataset.bulkKind = kind;
      box.dataset.bulkId = String(id);
      box.checked = selected.has(id);
      box.setAttribute('aria-label', `选择 #${id}`);
      box.addEventListener('click', event => {
        event.stopPropagation();
        if (event.shiftKey && lastClickedID) {
          const next = computeRangeSelection(visibleIDs, lastClickedID, id, box.checked, selected);
          selected.clear();
          next.forEach(v => selected.add(v));
          table.querySelectorAll(`tbody input.mac-bulk-check[data-bulk-kind="${kind}"]`).forEach(cb => {
            const cid = Number(cb.dataset.bulkId);
            cb.checked = selected.has(cid);
            cb.closest('tr')?.classList.toggle('is-bulk-selected', cb.checked);
          });
        } else {
          if (box.checked) selected.add(id);
          else selected.delete(id);
          tr.classList.toggle('is-bulk-selected', box.checked);
        }
        lastClickedID = id;
        syncHeaderCheckbox(table);
        syncBar();
      });
      cell.prepend(box);
    }

    const valid = new Set(visibleIDs);
    for (const id of [...selected]) {
      if (!valid.has(id)) selected.delete(id);
    }

    if (headCell) {
      headCell.classList.add('mac-bulk-id-head');
      let allBox = headCell.querySelector(`input.mac-bulk-check--all[data-bulk-kind="${kind}"]`);
      if (!allBox) {
        allBox = doc.createElement('input');
        allBox.type = 'checkbox';
        allBox.className = 'mac-bulk-check mac-bulk-check--all';
        allBox.dataset.bulkKind = kind;
        allBox.setAttribute('aria-label', kind === 'task' ? '全选本页任务' : '全选本页缺陷');
        allBox.addEventListener('click', event => event.stopPropagation());
        allBox.addEventListener('change', () => {
          for (const id of visibleIDs) {
            if (allBox.checked) selected.add(id);
            else selected.delete(id);
          }
          table.querySelectorAll(`tbody input.mac-bulk-check[data-bulk-kind="${kind}"]`).forEach(cb => {
            const cid = Number(cb.dataset.bulkId);
            cb.checked = selected.has(cid);
            cb.closest('tr')?.classList.toggle('is-bulk-selected', cb.checked);
          });
          syncHeaderCheckbox(table);
          syncBar();
        });
        headCell.prepend(allBox);
      }
      syncHeaderCheckbox(table);
    }

    syncBar();
  }

  return {
    syncTable,
    clear,
    selectedIDs: () => [...selected],
  };
}
