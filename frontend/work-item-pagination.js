import { rollElementText } from './d3motion.js?v=2';

const pages = new Map();
const sizes = [30, 50, 100, 150];
export function workItemPageSize(key, fallbackKey = key, defaultSize = 50) {
  if (pages.get(key)?.size) return pages.get(key).size;
  try {
    const size = Number(localStorage.getItem(key) ?? localStorage.getItem(fallbackKey));
    if (size === 10 || size === 20) return 30;
    return sizes.includes(size) ? size : defaultSize;
  }
  catch { return defaultSize; }
}
export function setWorkItemPageSize(key, size) {
  if (!sizes.includes(size)) return;
  try { localStorage.setItem(key, String(size)); } catch { /* Keep this session usable if storage is unavailable. */ }
  pages.set(key, {page:1, size});
}
export function paginateWorkItems(items, {key, fallbackKey, workView, target, table, signature, render, defaultSize, label, onSizeChange, revealIndex}) {
  const state = pages.get(key) || {page:1};
  const size = workItemPageSize(key, fallbackKey, defaultSize);
  if (state.signature !== signature) state.page = 1;
  if (Number.isInteger(revealIndex) && revealIndex >= 0 && revealIndex < items.length) {
    state.page = 1 + Math.floor(revealIndex / size);
  }
  state.signature = signature;
  const count = Math.max(1, Math.ceil(items.length / size));
  state.page = Math.min(state.page, count);
  pages.set(key, state);
  let nav = document.getElementById(`${target}ListPagination`);
  if (!nav && table) {
    nav = document.createElement('nav'); nav.id = `${target}ListPagination`;
    nav.className = 'work-item-pagination'; nav.setAttribute('aria-label', label || (target === 'task' ? '任务列表分页' : '缺陷列表分页'));
    (table.closest('.table-wrap') || table).after(nav);
  }
  if (nav) {
    const nextHidden = !workView && count <= 1;
    if (nav.hasAttribute?.('data-work-view') !== Boolean(workView)) {
      nav.toggleAttribute('data-work-view', workView);
    }
    if (nav.hidden !== nextHidden) nav.hidden = nextHidden;
    nav.parentElement?.classList?.toggle('has-visible-pagination', !nextHidden);
    const nextSig = `${workView ? 1 : 0}|${nextHidden ? 1 : 0}|${items.length}|${size}|${state.page}|${count}`;
    if (nav._paginationSig !== nextSig || !(nav.childElementCount > 0)) {
      const sizePicker = workView ? `<select aria-label="每页显示数量" data-page-size-picker="${target}">${sizes.map(value => `<option value="${value}" ${value === size ? 'selected' : ''}>${value} 条/页</option>`).join('')}</select>` : '';
      nav.innerHTML = `<span>共 ${items.length} 条</span>${sizePicker}<button type="button" data-step="-1" ${state.page === 1 ? 'disabled' : ''}>上一页</button><span aria-live="polite">${state.page} / ${count}</span><button type="button" data-step="1" ${state.page === count ? 'disabled' : ''}>下一页</button>`;
      nav._paginationSig = nextSig;
    }
    nav.onclick = event => {
      const button = event.target.closest('[data-step]');
      if (!button || button.disabled) return;
      const prevPageText = nav.querySelector('[aria-live="polite"]')?.textContent?.trim() || '';
      state.page += Number(button.dataset.step); render();
      const nextLive = nav.querySelector('[aria-live="polite"]');
      if (nextLive && prevPageText && nextLive.textContent.trim() !== prevPageText) {
        rollElementText(nextLive, prevPageText, nextLive.textContent.trim(), { duration: 200 });
      }
      const wrap = table?.closest('.table-wrap');
      if (wrap) wrap.scrollTop = 0;
      nav.querySelector(`[data-step="${button.dataset.step}"]:not(:disabled)`)?.focus();
    };
    nav.onchange = event => {
      if (!event.target.matches('[data-page-size-picker]')) return;
      const size = Number(event.target.value);
      if (onSizeChange) onSizeChange(size);
      else {
        setWorkItemPageSize(key, size);
        render();
        const wrap = table?.closest('.table-wrap');
        if (wrap) wrap.scrollTop = 0;
      }
      const focusPicker = () => (nav.querySelector('.compact-dropdown__trigger') || nav.querySelector('select'))?.focus({preventScroll:true});
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focusPicker);
      else focusPicker();
    };
  }
  return items.slice((state.page - 1) * size, state.page * size);
}

export function paginateCaseItems(items, target, scope, group, table, render, revealIndex) {
  const labels = {caseGeneration:'用例生成分页', caseReview:'用例评审分页', caseLibrary:'测试用例分页'};
  const rows = paginateWorkItems(items, {
    target, table, render, key:`case-page-size:${scope}:${target}`, signature:group,
    workView:true, defaultSize:30, label:labels[target], revealIndex,
  });
  return {rows, offset:rows.length ? items.indexOf(rows[0]) : 0};
}
