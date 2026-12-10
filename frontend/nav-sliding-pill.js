const NAV_INDICATOR_GROUPS = [
  { selector: '.rail-nav', itemSelector: '.rail-item', radius: '7px' },
  { selector: '.project-scope-section', itemSelector: '.menu-item', radius: '6px' },
  { selector: '.dashboard-widget-tabs', itemSelector: '.menu-item', radius: '6px' },
  { selector: '#taskStructureSection .task-tree-group:first-child', itemSelector: '.menu-item', radius: '6px' },
  { selector: '#bugStructureSection .task-tree-group:first-child', itemSelector: '.menu-item', radius: '6px' },
  { selector: '#settingsStructureSection .settings-structure-tree', itemSelector: '.menu-item', radius: '6px' },
  { selector: '#notificationSettingsSection .settings-structure-tree', itemSelector: '.menu-item', radius: '6px' },
];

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

export function resolveSegmentedControlKey(container) {
  if (!container) return '';
  const workSwitch = container.dataset?.workDisplaySwitch;
  if (workSwitch) return `work-display:${workSwitch}`;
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
    || button.textContent?.trim()
    || ''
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
  container.dataset.slidingPill = 'ready';

  let positionedOnce = false;
  let wasHidden = true;
  let lastActive = null;
  let lastGeom = null;
  let pendingFrame = null;
  let pendingInstant = false;

  const sameGeom = (a, b) => Boolean(
    a && b
    && Math.abs(a.x - b.x) < 0.5
    && Math.abs(a.y - b.y) < 0.5
    && Math.abs(a.width - b.width) < 0.5
    && Math.abs(a.height - b.height) < 0.5
  );

  const isContainerHidden = () => {
    const rect = container.getBoundingClientRect?.();
    return !rect || rect.width <= 0 || rect.height <= 0;
  };

  const applyGeometry = (instant) => {
    if (isContainerHidden()) {
      // Preserve last positioned geometry & visibility while parent view is display:none
      // so returning to this tab renders Frame 0 at the exact settled position with zero flash.
      wasHidden = true;
      return;
    }

    const activeItem = container.querySelector(`${itemSelector}.active`);
    const geom = computeSlidingPillGeometry(container, activeItem);
    if (!geom) {
      wasHidden = true;
      lastActive = null;
      lastGeom = null;
      pill.dataset.instant = 'true';
      pill.style.opacity = '0';
      container.dataset.slidingPillVisible = 'false';
      void pill.offsetWidth;
      delete pill.dataset.instant;
      return;
    }

    if (positionedOnce && !wasHidden && activeItem === lastActive && sameGeom(geom, lastGeom)) {
      return;
    }

    const restoring = ownerDoc.body?.classList?.contains('restoring-navigation');
    const tabChanged = Boolean(positionedOnce && !wasHidden && !restoring && activeItem !== lastActive);
    const shouldSnap = instant || !tabChanged;

    if (shouldSnap) {
      pill.dataset.instant = 'true';
    } else {
      delete pill.dataset.instant;
    }

    pill.style.transform = `translate3d(${geom.x}px, ${geom.y}px, 0)`;
    pill.style.width = `${geom.width}px`;
    pill.style.height = `${geom.height}px`;
    pill.style.opacity = '1';
    container.dataset.slidingPillVisible = 'true';

    if (shouldSnap) {
      // Force style flush while transition is disabled so subsequent tab switches animate cleanly.
      void pill.offsetWidth;
      delete pill.dataset.instant;
    }

    positionedOnce = true;
    wasHidden = false;
    lastActive = activeItem;
    lastGeom = geom;
  };

  const flushSync = (instant = false) => {
    if (pendingFrame !== null && typeof win?.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(pendingFrame);
      pendingFrame = null;
    }
    const snap = instant || pendingInstant;
    pendingInstant = false;
    applyGeometry(snap);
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
        applyGeometry(snap);
      });
    } else {
      const snap = pendingInstant;
      pendingInstant = false;
      applyGeometry(snap);
    }
  };

  const MutationObs = win?.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  let mutationObserver = null;
  if (MutationObs) {
    mutationObserver = new MutationObs(() => schedule(false));
    mutationObserver.observe(container, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'hidden', 'style'],
    });
  }

  const ResizeObs = win?.ResizeObserver || (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
  let resizeObserver = null;
  if (ResizeObs) {
    resizeObserver = new ResizeObs(() => schedule(true));
    resizeObserver.observe(container);
  }

  applyGeometry(true);

  return {
    sync: (instant = false, immediate = false) => (immediate ? flushSync(instant) : schedule(instant)),
    destroy() {
      if (pendingFrame !== null && typeof win?.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(pendingFrame);
      }
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      pill.remove();
      delete container.dataset.slidingPill;
      delete container.dataset.slidingPillVisible;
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

  const sameGeom = (a, b) => Boolean(
    a && b
    && Math.abs(a.x - b.x) < 0.5
    && Math.abs(a.y - b.y) < 0.5
    && Math.abs(a.width - b.width) < 0.5
    && Math.abs(a.height - b.height) < 0.5
  );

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
    }, 420);
  };

  const writeThumb = (geom) => {
    thumb.style.transform = `translate3d(${geom.x}px, ${geom.y}px, 0)`;
    thumb.style.width = `${geom.width}px`;
    thumb.style.height = `${geom.height}px`;
    thumb.style.opacity = '1';
  };

  const isContainerHidden = () => {
    const rect = container.getBoundingClientRect?.();
    return !rect || rect.width <= 0 || rect.height <= 0;
  };

  const applyGeometry = (instant) => {
    if (isContainerHidden()) {
      // Preserve last positioned thumb geometry & visibility while parent view is display:none
      // so returning to this tab renders Frame 0 at the exact settled position with zero flash.
      wasHidden = true;
      return;
    }

    const activeBtn = container.querySelector(':scope > button[aria-pressed="true"], :scope > button.active');
    const geom = computeSlidingPillGeometry(container, activeBtn);
    if (!geom) {
      wasHidden = true;
      lastActiveKey = '';
      lastGeom = null;
      thumb.dataset.instant = 'true';
      thumb.style.opacity = '0';
      container.dataset.segVisible = 'false';
      void thumb.offsetWidth;
      delete thumb.dataset.instant;
      return;
    }

    const activeKey = resolveSegmentedButtonKey(activeBtn);
    if (positionedOnce && !wasHidden && activeKey === lastActiveKey && sameGeom(geom, lastGeom)) {
      return;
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

    if (isFreshRerenderSwitch) {
      // FLIP glide across full innerHTML re-renders (e.g. Dashboard 优先级/严重程度 & 近7天/近30天).
      thumb.dataset.instant = 'true';
      writeThumb(cached);
      container.dataset.segVisible = 'true';
      void thumb.offsetWidth;
      delete thumb.dataset.instant;
      triggerLiquidGlide(cached, geom);
      writeThumb(geom);
    } else {
      const restoring = ownerDoc.body?.classList?.contains('restoring-navigation');
      const inPlaceSwitch = Boolean(positionedOnce && !wasHidden && !restoring && activeKey !== lastActiveKey && lastGeom);
      if (inPlaceSwitch) {
        delete thumb.dataset.instant;
        triggerLiquidGlide(lastGeom, geom);
        writeThumb(geom);
        container.dataset.segVisible = 'true';
      } else {
        thumb.dataset.instant = 'true';
        writeThumb(geom);
        container.dataset.segVisible = 'true';
        void thumb.offsetWidth;
        delete thumb.dataset.instant;
      }
    }

    positionedOnce = true;
    wasHidden = false;
    lastActiveKey = activeKey;
    lastGeom = geom;
    if (key) {
      lastSegState.set(key, { ...geom, activeKey, ts: now });
    }
  };

  const flushSync = (instant = false) => {
    if (pendingFrame !== null && typeof win?.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(pendingFrame);
      pendingFrame = null;
    }
    const snap = instant || pendingInstant;
    pendingInstant = false;
    applyGeometry(snap);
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
        applyGeometry(snap);
      });
    } else {
      const snap = pendingInstant;
      pendingInstant = false;
      applyGeometry(snap);
    }
  };

  const MutationObs = win?.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  let mutationObserver = null;
  if (MutationObs) {
    mutationObserver = new MutationObs(() => flushSync(false));
    mutationObserver.observe(container, {
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-pressed', 'class', 'hidden'],
    });
  }

  const ResizeObs = win?.ResizeObserver || (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
  let resizeObserver = null;
  if (ResizeObs) {
    resizeObserver = new ResizeObs(() => schedule(true));
    resizeObserver.observe(container);
  }

  applyGeometry(true);

  return {
    container,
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
    const found = scope.querySelectorAll?.('.mac-segmented-control') || [];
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
    const seg = target && typeof target.closest === 'function' ? target.closest('.mac-segmented-control') : null;
    if (!seg) return;
    const key = resolveSegmentedControlKey(seg);
    if (!key) return;
    const activeBtn = seg.querySelector(':scope > button[aria-pressed="true"], :scope > button.active');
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
    const runNow = immediate || instant;
    for (const controller of controllers) {
      controller.sync(instant, runNow);
    }
    scanSegmentedControls(root);
    for (const ctrl of segControllers.values()) {
      ctrl.sync(instant, runNow);
    }
  };

  const MutationObs = win?.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  let bodyObserver = null;
  if (MutationObs && ownerDoc.body) {
    bodyObserver = new MutationObs((records) => {
      let needsSegScan = false;
      let layoutShift = false;
      for (const rec of records) {
        if (rec.type === 'attributes') {
          if (rec.attributeName === 'class' || rec.attributeName === 'data-active-view') {
            layoutShift = true;
          }
        } else if (rec.type === 'childList' && rec.addedNodes.length > 0) {
          for (const node of rec.addedNodes) {
            if (node.nodeType === 1 && (node.classList?.contains('mac-segmented-control') || node.querySelector?.('.mac-segmented-control'))) {
              needsSegScan = true;
              break;
            }
          }
        }
      }
      if (layoutShift) {
        // Flush synchronously inside microtask before Frame 0 paints so newly shown
        // sidebar tabs & segmented controls appear already settled with zero flash,
        // while the always-visible primary rail still glides smoothly.
        syncAll(false, true);
      } else if (needsSegScan) {
        scanSegmentedControls(root);
      }
    });
    bodyObserver.observe(ownerDoc.body, {
      attributes: true,
      attributeFilter: ['class', 'data-active-view'],
      childList: true,
      subtree: true,
    });
  }

  const onResize = () => syncAll(true);
  win?.addEventListener?.('resize', onResize);

  return {
    sync: syncAll,
    destroy() {
      bodyObserver?.disconnect();
      win?.removeEventListener?.('resize', onResize);
      ownerDoc.removeEventListener?.('pointerdown', captureSegmentedSnapshot, true);
      ownerDoc.removeEventListener?.('keydown', handleSegmentedKeydown, true);
      for (const controller of controllers) controller.destroy();
      for (const ctrl of segControllers.values()) ctrl.destroy();
      segControllers.clear();
    },
  };
}
