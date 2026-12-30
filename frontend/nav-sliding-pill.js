const NAV_INDICATOR_GROUPS = [
  { selector: '.rail-nav', itemSelector: '.rail-item', radius: '12px' },
  { selector: '.project-scope-section', itemSelector: '.menu-item', radius: '12px' },
  { selector: '.dashboard-widget-tabs', itemSelector: '.menu-item', radius: '12px' },
  { selector: '#taskStructureSection .task-tree-group:first-child', itemSelector: '.menu-item', radius: '12px' },
  { selector: '#bugStructureSection .task-tree-group:first-child', itemSelector: '.menu-item', radius: '12px' },
  { selector: '#testCaseStructureSection .task-tree-group:first-child', itemSelector: '.menu-item', radius: '12px' },
  { selector: '.document-navigation', itemSelector: '.menu-item:not(.document-directory)', radius: '12px' },
  { selector: '#settingsStructureSection .settings-structure-tree', itemSelector: '.menu-item', radius: '12px' },
  { selector: '#notificationSettingsSection .settings-structure-tree', itemSelector: '.menu-item', radius: '12px' },
];

const IGNORED_MUTATION_TAGS = new Set([
  'TR', 'TD', 'TH', 'TBODY', 'THEAD', 'TFOOT', 'COL', 'COLGROUP',
  'SPAN', 'P', 'A', 'LI', 'OPTION', 'SVG', 'PATH', 'CIRCLE', 'RECT', 'LINE', 'POLYGON',
  'IMG', 'BR', 'HR', 'TIME', 'STRONG', 'SMALL', 'B', 'I', 'EM', 'CODE', 'PRE',
  'INPUT', 'TEXTAREA', 'LABEL', 'SELECT',
]);

function isEffectivelyHidden(el) {
  if (!el || el.isConnected === false) return true;
  if (el.hidden) return true;
  if (typeof el.closest === 'function') {
    if (el.closest('[hidden], .view:not(.active), .tab-panel:not(.active), .task-detail-drawer:not(.is-open), .bug-detail-drawer:not(.is-open)')) {
      return true;
    }
    const activeView = el.ownerDocument?.body?.dataset?.activeView;
    if (activeView) {
      if (activeView === 'login') return true;
      const sidePanel = el.closest('.side-panel');
      if (sidePanel) {
        if (el.closest('#taskStructureSection') && activeView !== 'tasks') return true;
        if (el.closest('#bugStructureSection') && activeView !== 'bugs') return true;
        if (el.closest('#testCaseStructureSection') && activeView !== 'testcases') return true;
        if (el.closest('#settingsStructureSection, #notificationSettingsSection') && activeView !== 'settings') return true;
        if (el.closest('.project-scope-section') && activeView !== 'projects') return true;
        if (el.closest('.dashboard-widget-tabs') && activeView !== 'dashboard') return true;
        if (el.closest('.document-navigation') && activeView !== 'documents') return true;
      }
    }
  }
  return false;
}

export function computeSlidingPillGeometry(container, activeItem) {
  if (!container || !activeItem) return null;
  const containerRect = container.getBoundingClientRect?.();
  const itemRect = activeItem.getBoundingClientRect?.();
  if (!containerRect || !itemRect) return null;
  if (containerRect.width <= 0 || containerRect.height <= 0 || itemRect.width <= 0 || itemRect.height <= 0) {
    return null;
  }
  const x = itemRect.left - containerRect.left - (container.clientLeft || 0) + (container.scrollLeft || 0);
  const y = itemRect.top - containerRect.top - (container.clientTop || 0) + (container.scrollTop || 0);
  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    width: Math.round(itemRect.width * 100) / 100,
    height: Math.round(itemRect.height * 100) / 100,
  };
}

const SEGMENTED_CONTROL_SELECTOR = '.mac-segmented-control, .detail-activity-tabs, .pcal-view-switch, .pcal-seg-group, .topbar-bell-tabs';
const ACTIVE_SEGMENT_BUTTON_SELECTOR = ':scope > button[aria-pressed="true"], :scope > button[aria-selected="true"], :scope > button.active, :scope > button.is-active';

export function resolveSegmentedControlKey(container) {
  if (!container) return '';
  const workSwitch = container.dataset?.workDisplaySwitch;
  if (workSwitch) return `work-display:${workSwitch}`;
  if (container.classList?.contains('detail-activity-tabs')) {
    const drawerId = container.closest?.('#bugDetailDrawer, #taskDetailDrawer')?.id || 'detail';
    return `detail-activity-tabs:${drawerId}`;
  }
  if (container.classList?.contains('pcal-view-switch')) return 'pcal-view-switch';
  if (container.classList?.contains('topbar-bell-tabs')) return 'topbar-bell-tabs';
  const ariaLabel = container.getAttribute?.('aria-label')?.trim();
  if (ariaLabel) return `label:${ariaLabel}`;
  const buttons = container.querySelectorAll?.(':scope > button') || [];
  const signature = Array.from(buttons, (btn) => btn.textContent?.trim() || '').filter(Boolean).join('|');
  return signature ? `sig:${signature}` : '';
}

export function resolveSegmentedButtonKey(button) {
  if (!button) return '';
  return (
    button.dataset?.displayMode
    || button.dataset?.distributionMode
    || button.dataset?.range
    || button.dataset?.pcalViewMode
    || button.dataset?.pcalDraftCategory
    || button.dataset?.pcalDraftTone
    || button.dataset?.taskDetailFeedTab
    || button.dataset?.bugDetailFeedTab
    || button.dataset?.bellTab
    || button.textContent?.trim()
    || ''
  );
}

function sameGeom(a, b) {
  return Boolean(
    a && b
    && Math.abs(a.x - b.x) < 0.5
    && Math.abs(a.y - b.y) < 0.5
    && Math.abs(a.width - b.width) < 0.5
    && Math.abs(a.height - b.height) < 0.5
  );
}

function mountGroupIndicator(container, itemSelector, radius) {
  const ownerDoc = container.ownerDocument || document;
  const win = ownerDoc.defaultView || (typeof window !== 'undefined' ? window : null);
  let pill = container.querySelector(':scope > .nav-sliding-pill');
  if (!pill) {
    pill = ownerDoc.createElement('span');
    pill.className = 'nav-sliding-pill';
    pill.setAttribute('aria-hidden', 'true');
    container.append(pill);
  }
  pill.style.setProperty('--nav-pill-radius', radius);
  let hoverPill = container.querySelector(':scope > .nav-hover-pill');
  if (!hoverPill) {
    hoverPill = ownerDoc.createElement('span');
    hoverPill.className = 'nav-hover-pill';
    hoverPill.setAttribute('aria-hidden', 'true');
    container.append(hoverPill);
  }
  hoverPill.style.setProperty('--nav-pill-radius', radius);
  container.dataset.slidingPill = 'ready';
  container.dataset.hoverFollow = 'ready';

  let hoverVisible = false;
  let hoveredItem = null;
  let hoverSnapFrame = null;
  const hideHoverPill = () => {
    if (hoverSnapFrame !== null) {
      win?.cancelAnimationFrame?.(hoverSnapFrame);
      hoverSnapFrame = null;
    }
    hoverVisible = false;
    hoveredItem = null;
    hoverPill.style.opacity = '0';
  };
  const onPointerOver = (event) => {
    const item = event.target?.closest?.(itemSelector);
    if (!item || !container.contains(item) || item.classList?.contains('active')) {
      if (hoverVisible) hideHoverPill();
      return;
    }
    if (item === hoveredItem && hoverVisible) return;
    const geom = computeSlidingPillGeometry(container, item);
    if (!geom) return;
    const snap = !hoverVisible;
    if (snap) hoverPill.dataset.instant = 'true';
    else delete hoverPill.dataset.instant;
    hoverPill.style.transform = `translate3d(${geom.x}px, ${geom.y}px, 0)`;
    hoverPill.style.width = `${geom.width}px`;
    hoverPill.style.height = `${geom.height}px`;
    hoverPill.style.opacity = '1';
    if (snap) {
      if (hoverSnapFrame !== null) win?.cancelAnimationFrame?.(hoverSnapFrame);
      hoverSnapFrame = win?.requestAnimationFrame?.(() => {
        hoverSnapFrame = null;
        delete hoverPill.dataset.instant;
      }) ?? null;
      if (hoverSnapFrame === null) delete hoverPill.dataset.instant;
    }
    hoverVisible = true;
    hoveredItem = item;
  };
  container.addEventListener?.('pointerover', onPointerOver);
  container.addEventListener?.('pointerleave', hideHoverPill);

  let positionedOnce = false;
  let wasHidden = true;
  let lastActive = null;
  let lastGeom = null;
  let pendingFrame = null;
  let pendingInstant = false;

  const measure = (instant) => {
    if (isEffectivelyHidden(container)) {
      wasHidden = true;
      return null;
    }
    const activeItem = container.querySelector(`${itemSelector}.active`);
    if (!activeItem) {
      const containerRect = container.getBoundingClientRect?.();
      if (!containerRect || containerRect.width <= 0 || containerRect.height <= 0) {
        wasHidden = true;
        return null;
      }
      if (!positionedOnce && lastActive === null) return null;
      return { kind: 'hide' };
    }
    const geom = computeSlidingPillGeometry(container, activeItem);
    if (!geom) {
      wasHidden = true;
      return null;
    }
    if (positionedOnce && !wasHidden && activeItem === lastActive && sameGeom(geom, lastGeom)) {
      return null;
    }
    const restoring = ownerDoc.body?.classList?.contains('restoring-navigation');
    const tabChanged = Boolean(positionedOnce && !wasHidden && !restoring && activeItem !== lastActive);
    const shouldSnap = instant || !tabChanged;
    return { kind: 'show', activeItem, geom, shouldSnap };
  };

  const commit = (plan, deferredUninstant) => {
    if (!plan) return;
    if (plan.kind === 'hide') {
      wasHidden = true;
      lastActive = null;
      lastGeom = null;
      pill.dataset.instant = 'true';
      pill.style.opacity = '0';
      container.dataset.slidingPillVisible = 'false';
      deferredUninstant.push(pill);
      return;
    }
    if (plan.shouldSnap) {
      pill.dataset.instant = 'true';
      deferredUninstant.push(pill);
    } else {
      delete pill.dataset.instant;
    }
    pill.style.transform = `translate3d(${plan.geom.x}px, ${plan.geom.y}px, 0)`;
    pill.style.width = `${plan.geom.width}px`;
    pill.style.height = `${plan.geom.height}px`;
    pill.style.opacity = '1';
    container.dataset.slidingPillVisible = 'true';
    positionedOnce = true;
    wasHidden = false;
    lastActive = plan.activeItem;
    lastGeom = plan.geom;
  };

  const flushSync = (instant = false) => {
    if (pendingFrame !== null && typeof win?.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(pendingFrame);
      pendingFrame = null;
    }
    const snap = instant || pendingInstant;
    pendingInstant = false;
    const plan = measure(snap);
    if (!plan) return;
    const uninstant = [];
    commit(plan, uninstant);
    if (uninstant.length) {
      void uninstant[0].offsetWidth;
      for (const el of uninstant) delete el.dataset.instant;
    }
  };

  const schedule = (instant = false) => {
    if (instant) pendingInstant = true;
    if (pendingFrame !== null) return;
    const raf = win?.requestAnimationFrame;
    if (typeof raf === 'function') {
      pendingFrame = raf(() => {
        pendingFrame = null;
        const snap = pendingInstant;
        pendingInstant = false;
        const plan = measure(snap);
        if (!plan) return;
        const uninstant = [];
        commit(plan, uninstant);
        if (uninstant.length) {
          win.requestAnimationFrame(() => {
            for (const el of uninstant) delete el.dataset.instant;
          });
        }
      });
    } else {
      flushSync(instant);
    }
  };

  const MutationObs = win?.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  let mutationObserver = null;
  if (MutationObs) {
    mutationObserver = new MutationObs((records) => {
      for (const rec of records) {
        if (rec.target === pill || rec.target === hoverPill) continue;
        schedule(false);
        return;
      }
    });
    mutationObserver.observe(container, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'hidden'],
    });
  }

  const ResizeObs = win?.ResizeObserver || (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
  let resizeObserver = null;
  if (ResizeObs) {
    resizeObserver = new ResizeObs(() => schedule(true));
    resizeObserver.observe(container);
  }

  flushSync(true);

  return {
    measure,
    commit,
    sync: (instant = false, immediate = false) => (immediate ? flushSync(instant) : schedule(instant)),
    destroy() {
      if (hoverSnapFrame !== null) win?.cancelAnimationFrame?.(hoverSnapFrame);
      if (pendingFrame !== null && typeof win?.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(pendingFrame);
      }
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      container.removeEventListener?.('pointerover', onPointerOver);
      container.removeEventListener?.('pointerleave', hideHoverPill);
      pill.remove();
      hoverPill.remove();
      delete container.dataset.slidingPill;
      delete container.dataset.slidingPillVisible;
      delete container.dataset.hoverFollow;
    },
  };
}

function mountSegmentedControl(container, lastSegState) {
  const ownerDoc = container.ownerDocument || document;
  const win = ownerDoc.defaultView || (typeof window !== 'undefined' ? window : null);
  const key = resolveSegmentedControlKey(container);

  let thumb = container.querySelector(':scope > .mac-seg-thumb');
  if (!thumb) {
    thumb = ownerDoc.createElement('span');
    thumb.className = 'mac-seg-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    container.prepend(thumb);
  }
  container.dataset.segSliding = 'ready';

  let positionedOnce = false;
  let wasHidden = true;
  let lastActiveKey = '';
  let lastGeom = null;
  let pendingFrame = null;
  let pendingInstant = false;
  let movingTimer = null;

  const clearMoving = () => {
    if (movingTimer !== null) {
      clearTimeout(movingTimer);
      movingTimer = null;
    }
    delete thumb.dataset.moving;
  };

  const triggerLiquidGlide = (fromGeom, toGeom) => {
    clearMoving();
    const direction = toGeom.x >= fromGeom.x ? 'right' : 'left';
    thumb.dataset.moving = direction;
    movingTimer = setTimeout(() => {
      movingTimer = null;
      delete thumb.dataset.moving;
    }, 260);
  };

  const writeThumb = (geom) => {
    thumb.style.transform = `translate3d(${geom.x}px, ${geom.y}px, 0)`;
    thumb.style.width = `${geom.width}px`;
    thumb.style.height = `${geom.height}px`;
    thumb.style.opacity = '1';
  };

  const measure = (instant) => {
    if (isEffectivelyHidden(container)) {
      wasHidden = true;
      return null;
    }
    const activeBtn = container.querySelector(ACTIVE_SEGMENT_BUTTON_SELECTOR);
    if (!activeBtn) {
      const rect = container.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        wasHidden = true;
        return null;
      }
      if (!positionedOnce && !lastActiveKey) return null;
      return { kind: 'hide' };
    }
    const geom = computeSlidingPillGeometry(container, activeBtn);
    if (!geom) {
      wasHidden = true;
      return null;
    }
    const activeKey = resolveSegmentedButtonKey(activeBtn);
    if (positionedOnce && !wasHidden && activeKey === lastActiveKey && sameGeom(geom, lastGeom)) {
      return null;
    }
    const now = Date.now();
    const cached = key ? lastSegState.get(key) : null;
    const isFreshRerenderSwitch = Boolean(
      !positionedOnce
      && cached
      && (now - cached.ts) < 900
      && cached.activeKey
      && cached.activeKey !== activeKey
    );
    const restoring = ownerDoc.body?.classList?.contains('restoring-navigation');
    const inPlaceSwitch = Boolean(!instant && positionedOnce && !wasHidden && !restoring && activeKey !== lastActiveKey && lastGeom);
    return { kind: 'show', activeKey, geom, now, cached, isFreshRerenderSwitch, inPlaceSwitch };
  };

  const commit = (plan, deferredUninstant, flipFollowups) => {
    if (!plan) return;
    if (plan.kind === 'hide') {
      wasHidden = true;
      lastActiveKey = '';
      lastGeom = null;
      thumb.dataset.instant = 'true';
      thumb.style.opacity = '0';
      container.dataset.segVisible = 'false';
      deferredUninstant.push(thumb);
      return;
    }
    if (plan.isFreshRerenderSwitch) {
      thumb.dataset.instant = 'true';
      writeThumb(plan.cached);
      container.dataset.segVisible = 'true';
      deferredUninstant.push(thumb);
      flipFollowups.push(() => {
        triggerLiquidGlide(plan.cached, plan.geom);
        writeThumb(plan.geom);
      });
    } else if (plan.inPlaceSwitch) {
      delete thumb.dataset.instant;
      triggerLiquidGlide(lastGeom, plan.geom);
      writeThumb(plan.geom);
      container.dataset.segVisible = 'true';
    } else {
      thumb.dataset.instant = 'true';
      writeThumb(plan.geom);
      container.dataset.segVisible = 'true';
      deferredUninstant.push(thumb);
    }
    positionedOnce = true;
    wasHidden = false;
    lastActiveKey = plan.activeKey;
    lastGeom = plan.geom;
    if (key) {
      lastSegState.set(key, { ...plan.geom, activeKey: plan.activeKey, ts: plan.now });
    }
  };

  const flushSync = (instant = false) => {
    if (pendingFrame !== null && typeof win?.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(pendingFrame);
      pendingFrame = null;
    }
    const snap = instant || pendingInstant;
    pendingInstant = false;
    const plan = measure(snap);
    if (!plan) return;
    const uninstant = [];
    const flipFollowups = [];
    commit(plan, uninstant, flipFollowups);
    if (uninstant.length) {
      void uninstant[0].offsetWidth;
      for (const el of uninstant) delete el.dataset.instant;
      for (const fn of flipFollowups) fn();
    }
  };

  const schedule = (instant = false) => {
    if (instant) pendingInstant = true;
    if (pendingFrame !== null) return;
    const raf = win?.requestAnimationFrame;
    if (typeof raf === 'function') {
      pendingFrame = raf(() => {
        pendingFrame = null;
        const snap = pendingInstant;
        pendingInstant = false;
        const plan = measure(snap);
        if (!plan) return;
        const uninstant = [];
        const flipFollowups = [];
        commit(plan, uninstant, flipFollowups);
        if (uninstant.length) {
          if (flipFollowups.length) {
            void uninstant[0].offsetWidth;
            for (const el of uninstant) delete el.dataset.instant;
            for (const fn of flipFollowups) fn();
          } else {
            win.requestAnimationFrame(() => {
              for (const el of uninstant) delete el.dataset.instant;
            });
          }
        }
      });
    } else {
      flushSync(instant);
    }
  };

  const MutationObs = win?.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  let mutationObserver = null;
  if (MutationObs) {
    mutationObserver = new MutationObs((records) => {
      for (const rec of records) {
        if (rec.target === thumb) continue;
        flushSync(false);
        return;
      }
    });
    mutationObserver.observe(container, {
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-pressed', 'aria-selected', 'class', 'hidden'],
    });
  }

  const ResizeObs = win?.ResizeObserver || (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
  let resizeObserver = null;
  if (ResizeObs) {
    resizeObserver = new ResizeObs(() => schedule(true));
    resizeObserver.observe(container);
  }

  flushSync(true);

  return {
    container,
    measure,
    commit,
    sync: (instant = false, immediate = false) => (immediate ? flushSync(instant) : schedule(instant)),
    destroy() {
      clearMoving();
      if (pendingFrame !== null && typeof win?.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(pendingFrame);
      }
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      thumb.remove();
      delete container.dataset.segSliding;
      delete container.dataset.segVisible;
    },
  };
}

export function mountSlidingNavIndicators(root = document) {
  const ownerDoc = root.ownerDocument || root;
  const win = ownerDoc.defaultView || (typeof window !== 'undefined' ? window : null);
  const controllers = [];
  const segControllers = new Map();
  const lastSegState = new Map();

  for (const group of NAV_INDICATOR_GROUPS) {
    const container = root.querySelector?.(group.selector);
    if (!container) continue;
    controllers.push(mountGroupIndicator(container, group.itemSelector, group.radius));
  }

  const scanSegmentedControls = (scope = root) => {
    const found = scope.querySelectorAll?.(SEGMENTED_CONTROL_SELECTOR) || [];
    for (const seg of found) {
      if (!segControllers.has(seg)) {
        segControllers.set(seg, mountSegmentedControl(seg, lastSegState));
      }
    }
    for (const [seg, ctrl] of segControllers.entries()) {
      if (!seg.isConnected) {
        ctrl.destroy();
        segControllers.delete(seg);
      }
    }
  };

  const captureSegmentedSnapshot = (event) => {
    const target = event.target;
    const seg = target && typeof target.closest === 'function' ? target.closest(SEGMENTED_CONTROL_SELECTOR) : null;
    if (!seg) return;
    const key = resolveSegmentedControlKey(seg);
    if (!key) return;
    const activeBtn = seg.querySelector(ACTIVE_SEGMENT_BUTTON_SELECTOR);
    const geom = computeSlidingPillGeometry(seg, activeBtn);
    if (!geom) return;
    lastSegState.set(key, {
      ...geom,
      activeKey: resolveSegmentedButtonKey(activeBtn),
      ts: Date.now(),
    });
  };

  const handleSegmentedKeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') captureSegmentedSnapshot(event);
  };

  ownerDoc.addEventListener?.('pointerdown', captureSegmentedSnapshot, true);
  ownerDoc.addEventListener?.('keydown', handleSegmentedKeydown, true);

  scanSegmentedControls(root);

  const syncAll = (instant = false, immediate = false) => {
    if (!immediate && !instant && typeof win?.requestAnimationFrame === 'function') {
      for (const controller of controllers) controller.sync(false, false);
      for (const ctrl of segControllers.values()) ctrl.sync(false, false);
      return;
    }
    // Single batched READ phase across all visible indicators, then single WRITE phase,
    // then at most one forced reflow for snapped pills (zero interleaved layout thrashing).
    const navPlans = controllers.map((ctrl) => [ctrl, ctrl.measure(instant)]);
    const segPlans = [];
    for (const ctrl of segControllers.values()) {
      if (!ctrl.container.isConnected) continue;
      segPlans.push([ctrl, ctrl.measure(instant)]);
    }
    const uninstant = [];
    const flipFollowups = [];
    for (const [ctrl, plan] of navPlans) ctrl.commit(plan, uninstant);
    for (const [ctrl, plan] of segPlans) ctrl.commit(plan, uninstant, flipFollowups);
    if (uninstant.length) {
      if (flipFollowups.length || instant) {
        void uninstant[0].offsetWidth;
        for (const el of uninstant) delete el.dataset.instant;
        for (const fn of flipFollowups) fn();
      } else if (typeof win?.requestAnimationFrame === 'function') {
        win.requestAnimationFrame(() => {
          for (const el of uninstant) delete el.dataset.instant;
        });
      } else {
        for (const el of uninstant) delete el.dataset.instant;
      }
    }
  };

  const bodyNavLayoutKey = () => {
    const b = ownerDoc.body;
    if (!b) return '';
    return `${b.dataset?.activeView || ''}|${b.classList.contains('nav-collapsed') ? 1 : 0}|${b.classList.contains('is-testcase-review') ? 1 : 0}|${b.classList.contains('is-dashboard') ? 1 : 0}|${b.classList.contains('is-login') ? 1 : 0}|${b.classList.contains('restoring-navigation') ? 1 : 0}`;
  };
  let lastBodyKey = bodyNavLayoutKey();

  const MutationObs = win?.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  let bodyAttrObserver = null;
  let segChildObserver = null;
  let pendingSegScan = false;
  if (MutationObs && ownerDoc.body) {
    // Watch ONLY body's own attributes (subtree: false!) so row hovers, drawer open, and
    // arbitrary inner class changes NEVER trigger global nav geometry sync.
    bodyAttrObserver = new MutationObs(() => {
      const nextKey = bodyNavLayoutKey();
      if (nextKey === lastBodyKey) return;
      lastBodyKey = nextKey;
      syncAll(false, true);
    });
    bodyAttrObserver.observe(ownerDoc.body, {
      attributes: true,
      attributeFilter: ['class', 'data-active-view'],
      subtree: false,
    });

    // Separate childList observer solely to detect dynamically mounted segmented controls,
    // skipping leaf/table-row tags to keep table re-renders O(1).
    segChildObserver = new MutationObs((records) => {
      if (pendingSegScan) return;
      let foundSegCandidate = false;
      for (const rec of records) {
        if (!rec.addedNodes || rec.addedNodes.length === 0) continue;
        for (const node of rec.addedNodes) {
          if (node.nodeType !== 1 || IGNORED_MUTATION_TAGS.has(node.tagName)) continue;
          if (node.matches?.(SEGMENTED_CONTROL_SELECTOR) || node.querySelector?.(SEGMENTED_CONTROL_SELECTOR)) {
            foundSegCandidate = true;
            break;
          }
        }
        if (foundSegCandidate) break;
      }
      if (!foundSegCandidate) return;
      pendingSegScan = true;
      queueMicrotask(() => {
        pendingSegScan = false;
        scanSegmentedControls(root);
      });
    });
    segChildObserver.observe(ownerDoc.body, {
      childList: true,
      subtree: true,
    });
  }

  let resizeFrame = null;
  const onResize = () => {
    if (resizeFrame !== null) return;
    if (typeof win?.requestAnimationFrame === 'function') {
      resizeFrame = win.requestAnimationFrame(() => {
        resizeFrame = null;
        syncAll(true, true);
      });
    } else {
      syncAll(true, true);
    }
  };
  win?.addEventListener?.('resize', onResize);

  return {
    sync: syncAll,
    destroy() {
      if (resizeFrame !== null) win?.cancelAnimationFrame?.(resizeFrame);
      bodyAttrObserver?.disconnect();
      segChildObserver?.disconnect();
      win?.removeEventListener?.('resize', onResize);
      ownerDoc.removeEventListener?.('pointerdown', captureSegmentedSnapshot, true);
      ownerDoc.removeEventListener?.('keydown', handleSegmentedKeydown, true);
      for (const controller of controllers) controller.destroy();
      for (const ctrl of segControllers.values()) ctrl.destroy();
      segControllers.clear();
    },
  };
}
