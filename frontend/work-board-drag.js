const paintedScopes = new WeakMap();

export function replaceBoardColumns(board, markup, scope) {
  const offsets = new Map();
  if (paintedScopes.get(board) === scope) {
    for (const list of board.querySelectorAll('.board-card-list')) {
      const column = list.parentElement.dataset;
      if (list.scrollTop) offsets.set(column.macBoardCol || column.boardStatus, list.scrollTop);
    }
  }
  board.innerHTML = markup;
  paintedScopes.set(board, scope);
  if (offsets.size) {
    for (const list of board.querySelectorAll('.board-card-list')) {
      const column = list.parentElement.dataset;
      const top = offsets.get(column.macBoardCol || column.boardStatus);
      if (top) list.scrollTop = top;
    }
  }
}

// Keep the original card in the layout; only the floating copy follows the pointer.
export function mountWorkBoardDrag(board, { getScope, canMove, move, chooseStatus }) {
  let gesture = null;
  let deferredPaint = null;
  let paintRevision = 0;
  let suppressClick = false;
  let frame = 0;
  const columnAt = (x, y) => {
    const column = document.elementFromPoint(x, y)?.closest('.board-column');
    return column?.parentElement === board ? column : null;
  };

  function finish(commit = false) {
    const drag = gesture;
    if (!drag) return;
    gesture = null;
    drag.listeners.abort();
    cancelAnimationFrame(frame);
    frame = 0;
    if (board.hasPointerCapture(drag.pointerId)) board.releasePointerCapture(drag.pointerId);
    drag.preview?.remove();
    drag.card.classList.remove('is-board-drag-source');
    drag.target?.classList.remove('is-board-drop-target');
    board.classList.remove('is-board-dragging');
    const paint = deferredPaint;
    deferredPaint = null;
    if (paint && commit && !drag.preview) {
      // Leave the pressed card attached through the click that follows pointerup.
      const revision = paintRevision;
      requestAnimationFrame(() => {
        if (revision === paintRevision && drag.scope === getScope()) paint();
      });
    } else {
      paint?.();
    }
    if (commit && drag.target && drag.scope === getScope() && canMove(drag.id)) {
      move(drag.id, drag.target.dataset.macBoardCol || drag.target.dataset.boardStatus);
    }
  }

  function updateTarget(drag) {
    const column = columnAt(drag.x, drag.y);
    const target = column === drag.origin ? null : column;
    if (target === drag.target) return;
    drag.target?.classList.remove('is-board-drop-target');
    target?.classList.add('is-board-drop-target');
    drag.target = target;
  }

  function draw(time) {
    frame = 0;
    const drag = gesture;
    if (!drag?.preview) return;
    if (!drag.card.isConnected || drag.scope !== getScope() || !board.getClientRects().length) {
      finish();
      return;
    }
    let scrolling = false;
    if (board.scrollWidth > board.clientWidth) {
      const rect = board.getBoundingClientRect();
      if (drag.y >= rect.top && drag.y <= rect.bottom && drag.x >= rect.left && drag.x <= rect.right) {
        const edge = 44;
        const speed = Math.max(0, drag.x - rect.right + edge) - Math.max(0, rect.left + edge - drag.x);
        if (speed) {
          const before = board.scrollLeft;
          board.scrollLeft += Math.sign(speed) * Math.ceil(Math.abs(speed) * Math.min(32, time - drag.lastFrame) / 44);
          scrolling = board.scrollLeft !== before;
        }
      }
    }
    drag.lastFrame = time;
    updateTarget(drag);
    drag.preview.style.transform = `translate3d(${drag.x - drag.offsetX}px, ${drag.y - drag.offsetY}px, 0)`;
    if (scrolling) frame = requestAnimationFrame(draw);
  }

  function pointerMove(event) {
    const drag = gesture;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.preview) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 5) return;
      const rect = drag.card.getBoundingClientRect();
      drag.offsetX = drag.startX - rect.left;
      drag.offsetY = drag.startY - rect.top;
      const preview = drag.card.cloneNode(true);
      for (const attr of ['data-mac-board-id', 'data-board-task-id', 'data-board-bug-id']) preview.removeAttribute(attr);
      preview.classList.add('board-drag-preview');
      preview.setAttribute('aria-hidden', 'true');
      preview.inert = true;
      preview.style.width = rect.width + 'px';
      preview.style.height = rect.height + 'px';
      preview.style.transform = `translate3d(${drag.x - drag.offsetX}px, ${drag.y - drag.offsetY}px, 0)`;
      if (preview.showPopover) preview.setAttribute('popover', 'manual');
      board.append(preview);
      preview.showPopover?.();
      drag.preview = preview;
      drag.lastFrame = performance.now() - 16;
      suppressClick = true;
      board.setPointerCapture(event.pointerId);
      drag.card.classList.add('is-board-drag-source');
      board.classList.add('is-board-dragging');
    }
    event.preventDefault();
    if (!frame) frame = requestAnimationFrame(draw);
  }

  board.addEventListener('pointerdown', event => {
    if (gesture || !event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    const card = event.target.closest('.board-card');
    if (!card || (event.pointerType === 'touch' && !event.target.closest('[data-board-drag-handle]'))) return;
    const id = Number(card.dataset.macBoardId || card.dataset.boardTaskId || card.dataset.boardBugId);
    if (!id || !canMove(id)) return;
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    gesture = {
      listeners, pointerId: event.pointerId, id, card, origin: card.closest('.board-column'),
      scope: getScope(), startX: event.clientX, startY: event.clientY, target: null, preview: null,
    };
    window.addEventListener('pointermove', pointerMove, { ...options, passive: false });
    window.addEventListener('pointerup', release => {
      if (release.pointerId !== event.pointerId) return;
      if (gesture.preview) {
        gesture.x = release.clientX;
        gesture.y = release.clientY;
        updateTarget(gesture);
      }
      finish(true);
    }, options);
    const cancelPointer = canceled => { if (canceled.pointerId === event.pointerId) finish(); };
    window.addEventListener('pointercancel', cancelPointer, options);
    board.addEventListener('lostpointercapture', lost => {
      if (lost.target === board) cancelPointer(lost);
    }, options);
    window.addEventListener('keydown', key => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      finish();
    }, { ...options, capture: true });
    window.addEventListener('blur', () => finish(), options);
    document.addEventListener('visibilitychange', () => { if (document.hidden) finish(); }, options);
  });
  board.addEventListener('dragstart', event => event.preventDefault());
  board.addEventListener('click', event => {
    const handle = event.target.closest('[data-board-drag-handle]');
    if (!handle && !(suppressClick && event.detail)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (handle && !(suppressClick && event.detail)) {
      const card = handle.closest('.board-card');
      chooseStatus(Number(card.dataset.macBoardId || card.dataset.boardTaskId || card.dataset.boardBugId), handle);
    }
    suppressClick = false;
  }, true);

  return {
    deferPaint(paint) {
      paintRevision++;
      if (!gesture) return false;
      if (gesture.scope !== getScope() || !board.getClientRects().length) {
        deferredPaint = null;
        finish();
        return false;
      }
      deferredPaint = paint;
      return true;
    },
  };
}
