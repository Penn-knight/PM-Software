import { rollElementText } from './d3motion.js?v=2';

const pageSize = 30;

// Keep the dialog beside the canvas so refreshing charts never destroys it.
export function createInstrumentDrilldown({host, renderTable, openItem, findTrigger}) {
  let active;

  function close(restoreFocus = true) {
    if (!active) return;
    const {dialog, trigger, cardID, entry} = active;
    active = undefined;
    dialog.close();
    dialog.remove();
    if (restoreFocus) {
      const target = trigger.isConnected ? trigger : findTrigger(cardID, entry);
      target?.focus({preventScroll:true});
    }
  }

  function renderPage(resetScroll = false) {
    const panel = active;
    const {dialog, entry, body} = panel;
    const pages = Math.max(1, Math.ceil(entry.rows.length / pageSize));
    panel.page = Math.min(panel.page, pages);
    const start = (panel.page - 1) * pageSize;
    const pageRows = entry.rows.slice(start, start + pageSize);
    const markup = renderTable(pageRows);
    if (markup !== panel.markup) {
      const focusedRow = body.contains(document.activeElement)
        ? panel.rows[Number(document.activeElement.dataset.open)] : null;
      body.innerHTML = markup;
      panel.markup = markup;
      if (focusedRow) {
        const index = pageRows.findIndex(row => row.id === focusedRow.id && row.kind === focusedRow.kind);
        const focus = body.querySelector(`button[data-open="${index}"]`) || dialog.querySelector('[data-drilldown-close]');
        focus.focus({preventScroll:true});
      }
    }
    panel.rows = pageRows;
    if (resetScroll) {
      body.scrollTop = 0;
      body.classList.remove('is-d3m-feed-enter');
      void body.offsetWidth;
      body.classList.add('is-d3m-feed-enter');
      setTimeout(() => body.classList.remove('is-d3m-feed-enter'), 240);
    }
    dialog.querySelector('[data-drilldown-count]').textContent = `${entry.rows.length} 项`;
    const pageEl = dialog.querySelector('[data-drilldown-page]');
    const nextPageText = `${panel.page} / ${pages}`;
    const prevPageText = pageEl.dataset?.d3mTargetText ?? pageEl.textContent ?? '';
    if (prevPageText && prevPageText !== nextPageText) {
      rollElementText(pageEl, prevPageText, nextPageText, { duration: 200 });
    } else {
      pageEl.textContent = nextPageText;
      if (pageEl.dataset) pageEl.dataset.d3mTargetText = nextPageText;
    }
    dialog.querySelector('[data-drilldown-prev]').disabled = panel.page <= 1;
    dialog.querySelector('[data-drilldown-next]').disabled = panel.page >= pages;
  }

  function open(entry, trigger) {
    if (!entry) return;
    close(false);
    const dialog = document.createElement('dialog');
    dialog.className = 'instrument-drilldown';
    dialog.setAttribute('data-instrument-drilldown', '');
    dialog.setAttribute('aria-labelledby', 'instrument-drilldown-title');
    dialog.innerHTML = `<header class="instrument-drilldown-head">
        <h2 id="instrument-drilldown-title" data-drilldown-title></h2>
        <span data-drilldown-count></span>
        <button type="button" class="modal-close" data-drilldown-close aria-label="关闭明细" autofocus>×</button>
      </header>
      <div class="instrument-drilldown-body" tabindex="0" role="region" aria-label="事项列表"></div>
      <footer class="instrument-drilldown-foot">
        <button type="button" class="ghost-button" data-drilldown-prev>上一页</button>
        <span data-drilldown-page aria-label="页码" aria-live="polite"></span>
        <button type="button" class="ghost-button" data-drilldown-next>下一页</button>
      </footer>`;
    dialog.querySelector('[data-drilldown-title]').textContent = entry.title;
    active = {dialog, entry, trigger, cardID:trigger.closest('[data-card-id]')?.dataset.cardId,
      body:dialog.querySelector('.instrument-drilldown-body'), page:1, rows:[]};
    host.append(dialog);
    renderPage();
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('click', event => {
      if (event.target === dialog || event.target.closest('[data-drilldown-close]')) return close();
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      if (button.hasAttribute('data-open')) {
        const row = active.rows[Number(button.dataset.open)];
        if (row) {
          close(false);
          openItem(row);
        }
      } else if (button.hasAttribute('data-drilldown-prev') || button.hasAttribute('data-drilldown-next')) {
        active.page += button.hasAttribute('data-drilldown-next') ? 1 : -1;
        renderPage(true);
      }
    });
    dialog.showModal();
  }

  function sync(entries) {
    if (!active) return;
    const {title, scope} = active.entry;
    active.entry = entries.find(entry => entry.scope === scope && entry.title === title) || {title, scope, rows:[]};
    renderPage();
  }
  return {open, close, sync};
}
