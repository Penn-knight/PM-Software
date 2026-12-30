// macOS contextual Bulk Action dropdown for test-case workspaces (#aiView, #caseReviewWorkspace, #caseLibraryWorkspace)
// Mirrors the exact visual grammar of work-item-bulk.js (.mac-bulk-dropdown / .mac-bulk-menu).

const ICONS = {
  bulk: '<svg class="mac-bulk-trigger-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h7M2.5 8h5M2.5 12h4"/><path d="m9.5 9.8 1.7 1.7 3-3.4"/></svg>',
  chevronDown: '<svg class="mac-bulk-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3"/></svg>',
  move: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13H2.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4l1.5 1.7h5.5a1 1 0 0 1 1 1V7"/><path d="M8 10.5h6.5M12 8l2.5 2.5L12 13"/></svg>',
  assign: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.2" r="2.5"/><path d="M3 13.2c.8-2.6 2.7-3.9 5-3.9s4.2 1.3 5 3.9"/></svg>',
  export: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.5M5.2 7.2 8 10l2.8-2.8"/><path d="M2.5 11.2v1.3a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.3"/></svg>',
  complete: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="m5.5 8.1 1.7 1.7 3.3-3.5"/></svg>',
  trash: '<svg class="mac-bulk-item-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.4h10.4M6 4.4V3a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.4M4.3 4.4l.6 8.4a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.6-8.4"/></svg>',
};

export function createCaseBulkController({
  hostEl,
  beforeEl = null,
  idPrefix = 'ai',
  datasetKey = 'ai-cases',
  ariaLabel = '生成用例批量操作',
  moveLabel = '批量移动',
  canDelete = () => true,
  onClear,
  onMove,
  onDelete,
  getItems = null,
  doc = globalThis.document,
}) {
  const clearAttr = `data-${idPrefix}-bulk-clear`;
  const itemAttr = key => `data-${idPrefix}-bulk-${key}`;

  let state = { count: 0, allSelected: false, busy: false };
  let menuOpen = false;
  let dropdown = null;
  let menu = null;
  let globalsBound = false;

  function resolveVisibleItems() {
    if (typeof getItems === 'function') {
      return (getItems() || []).filter(item => item && item.visible !== false);
    }
    const items = [];
    if (onMove) {
      items.push({ key: 'move', label: moveLabel, icon: 'move', onClick: onMove });
    }
    if (onDelete && canDelete()) {
      items.push({ key: 'delete', label: '批量删除', icon: 'trash', danger: true, onClick: onDelete });
    }
    return items;
  }

  function close({ restoreFocus = false } = {}) {
    if (!menuOpen && (!menu || menu.hidden)) return;
    menuOpen = false;
    if (menu) menu.hidden = true;
    const trigger = dropdown?.querySelector('.mac-bulk-trigger');
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
    }
  }

  function positionMenu() {
    const trigger = dropdown?.querySelector('.mac-bulk-trigger');
    if (!trigger || !menu || menu.hidden) return;
    const rect = trigger.getBoundingClientRect();
    const vw = doc.defaultView?.innerWidth || doc.documentElement?.clientWidth || 1280;
    const vh = doc.defaultView?.innerHeight || doc.documentElement?.clientHeight || 800;
    const mw = menu.offsetWidth || 176;
    const mh = menu.offsetHeight || 140;
    const preferredLeft = rect.right - mw;
    const left = Math.max(8, Math.min(preferredLeft, vw - mw - 8));
    const top = rect.bottom + mh + 10 <= vh ? rect.bottom + 6 : Math.max(8, rect.top - mh - 6);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function bindGlobalListeners() {
    if (globalsBound || !doc) return;
    globalsBound = true;
    doc.addEventListener('pointerdown', event => {
      if (!menuOpen) return;
      const target = event.target;
      if (dropdown?.contains(target) || menu?.contains(target)) return;
      close();
    });
    doc.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menuOpen) {
        event.preventDefault();
        close({ restoreFocus: true });
      }
    });
    doc.defaultView?.addEventListener('resize', () => {
      if (menuOpen) positionMenu();
    });
  }

  function ensureElements() {
    if (!doc) return null;
    if (!dropdown) {
      dropdown = doc.createElement('div');
      dropdown.id = `${idPrefix}BulkDropdown`;
      dropdown.className = 'mac-bulk-dropdown';
      dropdown.dataset.bulkBar = datasetKey;
      dropdown.setAttribute('role', 'region');
      dropdown.setAttribute('aria-label', ariaLabel);
      dropdown.hidden = true;
    }
    if (hostEl && dropdown.parentElement !== hostEl) {
      if (beforeEl && beforeEl.parentElement === hostEl && typeof hostEl.insertBefore === 'function') {
        hostEl.insertBefore(dropdown, beforeEl);
      } else {
        hostEl.append(dropdown);
      }
    }
    if (!menu) {
      menu = doc.createElement('div');
      menu.id = `${idPrefix}BulkMenu`;
      menu.className = 'mac-bulk-menu';
      menu.dataset.bulkMenu = datasetKey;
      menu.setAttribute('role', 'menu');
      menu.hidden = true;
      doc.body?.append(menu);
    }
    bindGlobalListeners();
    return dropdown;
  }

  function renderItemButton(item) {
    const iconSvg = ICONS[item.icon] || '';
    const dangerClass = item.danger ? ' is-danger' : '';
    return `<button type="button" class="mac-bulk-menu-item${dangerClass}" role="menuitem" ${itemAttr(item.key)}>${iconSvg}<span>${item.label}</span></button>`;
  }

  function renderMenu() {
    if (!menu) return;
    const visibleItems = resolveVisibleItems();
    const normalItems = visibleItems.filter(item => !item.danger);
    const dangerItems = visibleItems.filter(item => item.danger);
    const sepMarkup = normalItems.length && dangerItems.length
      ? '<div class="mac-bulk-menu-sep" role="separator"></div>'
      : '';
    menu.innerHTML = `
      <div class="mac-bulk-menu-head">
        <span>已选 <strong>${state.count}</strong> 项</span>
        <button type="button" class="mac-bulk-menu-clear" ${clearAttr}>取消选择</button>
      </div>
      <div class="mac-bulk-menu-list">
        ${normalItems.map(renderItemButton).join('')}
        ${sepMarkup}
        ${dangerItems.map(renderItemButton).join('')}
      </div>
    `;

    menu.querySelector(`[${clearAttr}]`)?.addEventListener('click', () => {
      close();
      onClear?.();
    });
    for (const item of visibleItems) {
      menu.querySelector(`[${itemAttr(item.key)}]`)?.addEventListener('click', async () => {
        if (state.busy) return;
        const fresh = resolveVisibleItems().find(entry => entry.key === item.key);
        if (!fresh) {
          close();
          render();
          return;
        }
        close();
        const result = fresh.onClick?.();
        if (result && typeof result.then === 'function') {
          state.busy = true;
          render();
          try {
            await result;
          } finally {
            state.busy = false;
            render();
          }
        }
      });
    }
  }

  function open() {
    if (!state.allSelected || !state.count || state.busy) return;
    if (!resolveVisibleItems().length) return;
    ensureElements();
    renderMenu();
    menuOpen = true;
    menu.hidden = false;
    dropdown.querySelector('.mac-bulk-trigger')?.setAttribute('aria-expanded', 'true');
    positionMenu();
  }

  function render() {
    ensureElements();
    if (!dropdown) return;
    const visible = Boolean(state.allSelected && state.count > 0 && resolveVisibleItems().length > 0);
    dropdown.hidden = !visible;
    if (!visible) {
      close();
      return;
    }
    dropdown.innerHTML = `<button id="${idPrefix}BulkTrigger" type="button" class="mac-bulk-trigger" aria-haspopup="menu" aria-expanded="${menuOpen ? 'true' : 'false'}"${state.busy ? ' disabled' : ''}>${ICONS.bulk}<span>${state.busy ? '处理中…' : '批量操作'}</span><span class="mac-bulk-badge"><strong>${state.count}</strong></span>${ICONS.chevronDown}</button>`;
    const trigger = dropdown.querySelector('.mac-bulk-trigger');
    trigger?.addEventListener('click', event => {
      event.stopPropagation();
      if (state.busy) return;
      if (menuOpen) close();
      else open();
    });
    if (menuOpen) {
      renderMenu();
      positionMenu();
    }
  }

  function sync({ count = 0, allSelected = false } = {}) {
    state.count = Math.max(0, Number(count) || 0);
    state.allSelected = Boolean(allSelected && state.count > 0);
    render();
  }

  function refreshPermissions() {
    if (state.allSelected && state.count > 0) render();
  }

  return {
    sync,
    refreshPermissions,
    close,
    get isOpen() { return menuOpen; },
    get dropdown() { return dropdown; },
    get menu() { return menu; },
  };
}

export function createAICaseBulkController(options) {
  return createCaseBulkController({
    idPrefix: 'ai',
    datasetKey: 'ai-cases',
    ariaLabel: '生成用例批量操作',
    moveLabel: '批量移动',
    ...options,
  });
}
