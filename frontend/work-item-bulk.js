// Non-invasive multi-select checkboxes (with Shift+Click range select) & macOS contextual Bulk Action menu
import { rollElementText } from './d3motion.js?v=2';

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
  move: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13H2.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4l1.5 1.7h5.5a1 1 0 0 1 1 1V7"/><path d="M8 10.5h6.5M12 8l2.5 2.5L12 13"/></svg>',
  export: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.5M5.2 7.2 8 10l2.8-2.8"/><path d="M2.5 11.2v1.3a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.3"/></svg>',
  trash: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.4h10.4M6 4.4V3a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.4M4.3 4.4l.6 8.4a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.6-8.4"/></svg>',
};

export function createWorkItemBulkController({
  kind,
  getSelectableIDs = () => null,
  getOptions,
  onApply,
  onExport,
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

  function resolveOptions(action) {
    const opts = typeof getOptions === 'function' ? (getOptions([...selected], action) || {}) : {};
    const canEdit = opts.canEdit !== false;
    const canAssign = opts.canAssign !== undefined ? Boolean(opts.canAssign) : canEdit;
    const canDelete = opts.canDelete !== false;
    return {
      statuses: opts.statuses || [],
      priorities: opts.priorities || [],
      severities: opts.severities || [],
      members: opts.members || [],
      canMove: kind === 'task' && opts.canMove === true,
      moveLists: opts.moveLists || [],
      canExport: opts.canExport === true,
      canEdit,
      canAssign,
      canDelete,
    };
  }

  function hasAnyAction(opts) {
    return (
      (opts.canEdit && (opts.statuses.length > 0 || opts.priorities.length > 0 || (kind === 'bug' && opts.severities.length > 0)))
      || (opts.canAssign && opts.members.length > 0)
      || opts.canMove
      || opts.canExport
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
        if (activeBtn) positionSubmenu(activeBtn);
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

  function syncCheckedRows(table) {
    table?.querySelectorAll(`tbody input.mac-bulk-check[data-bulk-kind="${kind}"]`).forEach(cb => {
      cb.checked = selected.has(Number(cb.dataset.bulkId));
      cb.closest('tr')?.classList.toggle('is-bulk-selected', cb.checked);
    });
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
    const openBelow = rect.bottom + mh + 10 <= vh;
    const top = openBelow ? rect.bottom + 6 : Math.max(8, rect.top - mh - 6);
    menu.dataset.anchorEdge = openBelow ? 'top' : 'bottom';
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function renderSubmenuOption(action, item) {
    if (action === 'move') {
      const group = item.group ? `<span class="mac-bulk-list-group">${escText(item.group)} / </span>` : '';
      const current = item.disabled ? '<span class="mac-bulk-list-group">（已在此清单）</span>' : '';
      return `<button type="button" class="mac-bulk-sub-item" role="menuitem" data-sub-action="move" data-sub-value="${escAttr(item.value)}"${item.disabled ? ' disabled' : ''}><span>${group}${escText(item.label)}${current}</span></button>`;
    }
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

  function positionSubmenu(anchorItem) {
    const itemRect = anchorItem.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const vw = doc.defaultView?.innerWidth || doc.documentElement?.clientWidth || 1280;
    const vh = doc.defaultView?.innerHeight || doc.documentElement?.clientHeight || 800;
    const rightSpace = vw - menuRect.right - 12;
    const leftSpace = menuRect.left - 12;
    const sideSpace = Math.max(rightSpace, leftSpace);
    submenu.style.maxWidth = '';
    submenu.style.maxHeight = '';
    if (submenu.dataset.subKind === 'move' && sideSpace >= 120) submenu.style.maxWidth = `${sideSpace}px`;
    const sw = submenu.offsetWidth || 140;
    let left, top;
    if (sw <= sideSpace) {
      const openRight = rightSpace >= sw;
      left = openRight ? menuRect.right + 4 : menuRect.left - sw - 4;
      top = Math.min(itemRect.top - 4, vh - submenu.offsetHeight - 8);
      submenu.dataset.anchorSide = openRight ? 'right' : 'left';
    } else {
      // On narrow screens leave the active row reachable for both touch and mouse.
      const below = vh - itemRect.bottom - 12;
      const above = itemRect.top - 12;
      submenu.style.maxHeight = `${Math.min(submenu.offsetHeight, Math.max(above, below))}px`;
      left = Math.min(menuRect.left, vw - sw - 8);
      top = below >= above ? itemRect.bottom : itemRect.top - submenu.offsetHeight;
      submenu.dataset.anchorSide = below >= above ? 'bottom' : 'top';
    }
    submenu.style.left = `${Math.max(8, left)}px`;
    submenu.style.top = `${Math.max(8, top)}px`;
  }

  function actionItems(action, options) {
    if (action === 'move') return options.canMove ? options.moveLists : null;
    if (action === 'assignee') return options.canAssign ? options.members : null;
    if (!options.canEdit) return null;
    return { status: options.statuses, priority: options.priorities, severity: options.severities }[action];
  }

  function openSubmenu(action, anchorItem) {
    if (!submenu || !menuOpen || menu.hidden || anchorItem.isConnected === false) return;
    const items = actionItems(action, resolveOptions(action));
    if (!items) {
      closeMenus();
      syncBar();
      return;
    }
    if (action !== 'move' && !items?.length) {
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
    submenu.innerHTML = items.length
      ? items.map(item => renderSubmenuOption(action, item)).join('')
      : '<button type="button" class="mac-bulk-sub-item" role="menuitem" disabled>暂无可移动到的任务清单</button>';
    if (action === 'move' && items.length && items.every(item => item.disabled)) {
      submenu.innerHTML += '<span class="mac-bulk-list-hint">暂无其他清单，请先在左侧「任务清单」中添加目标清单。</span>';
    }
    submenu.scrollTop = 0;
    submenu.hidden = false;
    positionSubmenu(anchorItem);

    submenu.querySelectorAll('button[data-sub-action]').forEach(btn => {
      btn.onclick = async () => {
        if (btn.disabled || busy || btn.isConnected === false || !menuOpen || submenu.hidden || activeSubAction !== action) return;
        const targetAction = btn.dataset.subAction;
        const targetValue = btn.dataset.subValue;
        const latest = actionItems(action, resolveOptions(action));
        if (!selected.size || targetAction !== action || !latest?.some(item => String(item.value) === targetValue && !item.disabled)) {
          closeMenus();
          syncBar();
          return;
        }
        closeMenus();
        if (!targetValue) return;
        const submitted = [...selected];
        busy = true;
        syncBar();
        try {
          const done = await onApply?.(targetAction, targetValue, submitted);
          if (done && targetAction === 'move') {
            for (const id of submitted) selected.delete(id);
            if (submitted.includes(lastClickedID)) lastClickedID = 0;
            syncCheckedRows(anchorTable);
            syncHeaderCheckbox(anchorTable);
          } else if (done) clear();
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
    if (opts.canMove) {
      rows.push(`<button type="button" class="mac-bulk-menu-item" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-bulk-sub="move">${ICONS.move}<span>批量移动</span>${ICONS.chevronRight}</button>`);
    }
    if (opts.canExport) {
      rows.push(`<button type="button" class="mac-bulk-menu-item" role="menuitem" data-bulk-export>${ICONS.export}<span>批量导出</span></button>`);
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

    const dismissActiveSubmenu = () => {
      activeSubAction = '';
      if (submenu) submenu.hidden = true;
      menu.querySelectorAll('.mac-bulk-menu-item[data-bulk-sub]').forEach(el => {
        el.classList.remove('is-active');
        el.setAttribute('aria-expanded', 'false');
      });
    };

    menu.querySelector('[data-bulk-clear]')?.addEventListener('click', clear);
    menu.querySelectorAll('.mac-bulk-menu-item[data-bulk-sub]').forEach(btn => {
      const action = btn.dataset.bulkSub;
      btn.addEventListener('mouseenter', () => openSubmenu(action, btn));
      btn.addEventListener('click', event => {
        event.stopPropagation();
        openSubmenu(action, btn);
        if (event.detail === 0) submenu.querySelector('button:not(:disabled)')?.focus();
      });
    });
    menu.querySelector('[data-bulk-export]')?.addEventListener('mouseenter', dismissActiveSubmenu);
    menu.querySelector('[data-bulk-export]')?.addEventListener('click', async event => {
      if (!menuOpen || busy || event.currentTarget?.isConnected === false) return;
      closeMenus();
      if (!selected.size || !resolveOptions('export').canExport) {
        syncBar();
        return;
      }
      const submitted = [...selected];
      busy = true;
      syncBar();
      try {
        await onExport?.(submitted);
      } finally {
        busy = false;
        syncBar();
      }
    });
    menu.querySelector('[data-bulk-delete]')?.addEventListener('mouseenter', dismissActiveSubmenu);
    menu.querySelector('[data-bulk-delete]')?.addEventListener('click', async event => {
      if (!menuOpen || busy || event.currentTarget?.isConnected === false) return;
      closeMenus();
      if (!selected.size || !resolveOptions().canDelete) {
        syncBar();
        return;
      }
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
    const wasHidden = el.hidden;
    el.hidden = !canShow;
    if (!canShow) {
      closeMenus();
      el.replaceChildren();
      return;
    }

    const existingTrigger = el.querySelector(':scope > .mac-bulk-trigger');
    if (existingTrigger) {
      existingTrigger.setAttribute('aria-expanded', menuOpen ? 'true' : 'false');
      existingTrigger.disabled = busy;
      const labelSpan = existingTrigger.querySelector('[data-bulk-trigger-label]');
      if (labelSpan) labelSpan.textContent = busy ? '处理中…' : '批量操作';
      const countStrong = existingTrigger.querySelector('.mac-bulk-count > strong');
      if (countStrong) {
        const prev = countStrong.dataset?.d3mTargetText ?? countStrong.textContent ?? '';
        const next = String(ids.length);
        if (prev !== next) rollElementText(countStrong, prev, next, { duration: 210 });
      }
    } else {
      el.innerHTML = `
        <button type="button" class="mac-bulk-trigger" aria-haspopup="menu" aria-expanded="${menuOpen ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>
          ${ICONS.bulk}
          <span data-bulk-trigger-label>${busy ? '处理中…' : '批量操作'}</span>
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
    }

    if (wasHidden) {
      el.classList.remove('is-d3m-bulk-enter');
      void el.offsetWidth;
      el.classList.add('is-d3m-bulk-enter');
      setTimeout(() => el.classList.remove('is-d3m-bulk-enter'), 240);
    }

    if (menuOpen) {
      renderMenuContent(ids.length);
      positionMenu();
    }
  }

  function syncPermissions() {
    if (!anchorTable) return;
    closeMenus();
    syncTable(anchorTable);
  }

  function syncTable(
    table,
    rowSelector = kind === 'task' ? 'tbody tr[data-task-id]' : 'tbody tr[data-bug-id]',
    idExtractor = tr => tr.dataset?.[kind === 'task' ? 'taskId' : 'bugId'],
  ) {
    if (!table || !doc) return;
    anchorTable = table;
    const selectable = getSelectableIDs();
    const idAttr = kind === 'task' ? 'data-task-field-key="task-id"' : 'data-bug-column-key="number"';
    const headCell = table.querySelector(`thead th[${idAttr}]`);
    const rows = [...table.querySelectorAll(rowSelector)];
    visibleIDs = [];

    for (const tr of rows) {
      const id = Number(idExtractor(tr));
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      const enabled = !selectable || selectable.has(id);
      if (enabled) visibleIDs.push(id);
      else selected.delete(id);
      tr.dataset.bulkRowKind = kind;
      tr.classList.toggle('is-bulk-selected', selected.has(id));
      const cell = tr.querySelector(`td[${idAttr}]`);
      if (!cell) continue;
      const existing = cell.querySelector(`input.mac-bulk-check[data-bulk-kind="${kind}"]`);
      if (existing) {
        existing.disabled = !enabled;
        existing.checked = selected.has(id);
        continue;
      }
      cell.classList.add('mac-bulk-id-cell');
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.className = 'mac-bulk-check';
      box.dataset.bulkKind = kind;
      box.dataset.bulkId = String(id);
      box.checked = selected.has(id);
      box.disabled = !enabled;
      box.setAttribute('aria-label', `选择 #${id}`);
      box.addEventListener('click', event => {
        event.stopPropagation();
        if (box.disabled) {
          box.checked = false;
          return;
        }
        if (event.shiftKey && lastClickedID) {
          const next = computeRangeSelection(visibleIDs, lastClickedID, id, box.checked, selected);
          selected.clear();
          next.forEach(v => selected.add(v));
          syncCheckedRows(table);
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
    if (!valid.has(lastClickedID)) lastClickedID = 0;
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
          if (allBox.disabled) {
            allBox.checked = false;
            return;
          }
          for (const id of visibleIDs) {
            if (allBox.checked) selected.add(id);
            else selected.delete(id);
          }
          syncCheckedRows(table);
          syncHeaderCheckbox(table);
          syncBar();
        });
        headCell.prepend(allBox);
      }
      allBox.disabled = !visibleIDs.length;
      syncHeaderCheckbox(table);
    }

    syncBar();
  }

  return {
    syncTable,
    syncPermissions,
    clear,
    selectedIDs: () => [...selected],
  };
}
