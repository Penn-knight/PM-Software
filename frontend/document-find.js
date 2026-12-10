export function createDocumentFind({header, trigger, menuButton, controller, canReplace, isSheet, signal}) {
  const panel = document.createElement('section');
  panel.id = 'officeFindPanel';
  panel.className = 'office-find';
  panel.setAttribute('aria-label', '查找与替换');
  panel.hidden = true;
  panel.innerHTML = `
    <div class="office-find-head">
      <strong>查找</strong><button type="button" data-find-toggle aria-expanded="false">展开替换</button>
      <button type="button" data-find-close aria-label="关闭查找">×</button>
    </div>
    <div class="office-find-line">
      <input type="search" data-find-query aria-label="查找内容" placeholder="查找内容" autocomplete="off">
      <button type="button" data-find-prev aria-label="上一个匹配" title="上一个匹配">↑</button>
      <button type="button" data-find-next aria-label="下一个匹配" title="下一个匹配">↓</button>
    </div>
    <div class="office-find-line" data-find-replace-row hidden>
      <input type="text" data-find-value aria-label="替换为" placeholder="替换为" autocomplete="off">
      <button type="button" data-find-one>替换</button><button type="button" data-find-all>全部替换</button>
    </div>
    <div class="office-find-options">
      <label data-find-scope-label>范围<select data-find-scope aria-label="查找范围"><option value="workbook">所有工作表</option><option value="sheet">当前工作表</option><option value="selection">当前选区</option></select></label>
      <label><input type="checkbox" data-find-case>区分大小写</label>
      <label data-find-whole-label><input type="checkbox" data-find-whole>匹配整个单元格</label>
      <label data-find-formulas-label><input type="checkbox" data-find-formulas checked>搜索范围包括公式</label>
    </div>
    <small role="status" aria-live="polite"></small>`;
  header.append(panel);
  trigger?.setAttribute('aria-controls', panel.id);
  trigger?.setAttribute('aria-expanded', 'false');
  const field = name => panel.querySelector('[data-find-' + name + ']');
  const query = field('query'), result = panel.querySelector('[role="status"]');
  let matches = [], index = 0, refreshTimer, opener = trigger;
  function options() {
    return {
      caseSensitive: field('case').checked,
      wholeCell: isSheet() && field('whole').checked,
      scope: isSheet() ? (field('scope')?.value || 'workbook') : 'workbook',
      searchFormulas: isSheet() ? Boolean(field('formulas')?.checked) : true
    };
  }
  function present(reveal) {
    const hit = matches[index];
    result.textContent = !query.value ? '' : hit ? (index + 1) + ' / ' + matches.length + (hit.label ? ' · ' + hit.label : '') : '没有匹配结果';
    for (const name of ['prev','next']) field(name).disabled = matches.length < 2;
    for (const name of ['one','all']) field(name).disabled = !hit || !canReplace();
    if (!hit) controller()?.clearMatch?.();
    else if (reveal) controller()?.revealMatch?.(hit);
  }
  function refresh(reveal = false) {
    clearTimeout(refreshTimer);
    if (panel.hidden) return;
    matches = controller()?.findMatches?.(query.value, options()) || [];
    index = Math.max(0, Math.min(index, matches.length - 1));
    field('toggle').hidden = !canReplace();
    if (!canReplace()) expand(false);
    field('whole-label').hidden = !isSheet();
    if (field('scope-label')) field('scope-label').hidden = !isSheet();
    if (field('formulas-label')) field('formulas-label').hidden = !isSheet();
    present(reveal);
  }
  function scheduleRefresh() {
    if (panel.hidden) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refresh(panel.contains(document.activeElement)), 120);
  }
  function expand(expanded) {
    field('replace-row').hidden = !expanded;
    field('toggle').setAttribute('aria-expanded', String(expanded));
    field('toggle').textContent = expanded ? '收起替换' : '展开替换';
  }
  function place() {
    if (panel.hidden) return;
    const bar = header.getBoundingClientRect(), anchor = visibleOpener().getBoundingClientRect();
    const visible = anchor.width && anchor.right > 0 && anchor.left < innerWidth;
    panel.style.top = (visible ? anchor.bottom - bar.top + 6 : bar.height + 4) + 'px';
    const right = visible ? bar.right - anchor.right : 8;
    panel.style.right = Math.max(8,Math.min(right,bar.width-panel.offsetWidth-8)) + 'px';
  }
  function visibleOpener() {
    return opener===trigger || !opener?.isConnected ? menuButton : opener;
  }
  function open(replace = false, from = trigger) {
    if (!controller()) return;
    opener?.setAttribute('aria-expanded','false');
    opener = from;
    opener?.setAttribute('aria-controls',panel.id);
    opener?.setAttribute('aria-expanded','true');
    panel.hidden = false;
    expand(replace && canReplace());
    refresh(true);
    place();
    query.focus();
    query.select();
  }
  function close() {
    if (panel.hidden) return false;
    clearTimeout(refreshTimer);
    panel.hidden = true;
    opener?.setAttribute('aria-expanded','false');
    controller()?.clearMatch?.();
    // Release references to text nodes after the panel closes.
    matches = [];
    visibleOpener().focus({preventScroll:true});
    return true;
  }
  function navigate(step) {
    refresh();
    if (!matches.length) return;
    index = (index + step + matches.length) % matches.length;
    present(true);
  }
  function replace(all) {
    if (!canReplace()) return;
    refresh();
    if (!matches.length) return;
    const count = controller().replaceMatches(all ? matches : [matches[index]], query.value, field('value').value, options());
    refresh(true);
    if (count) result.textContent = '已替换 ' + count + (isSheet() ? ' 个单元格' : ' 处') + (result.textContent ? ' · ' + result.textContent : '');
  }
  if(trigger) trigger.onclick = () => open(canReplace());
  window.addEventListener('resize',place,{signal});
  field('close').onclick = close;
  field('toggle').onclick = () => { expand(field('replace-row').hidden); };
  field('prev').onclick = () => navigate(-1);
  field('next').onclick = () => navigate(1);
  field('one').onclick = () => replace(false);
  field('all').onclick = () => replace(true);
  panel.onchange = event => {
    if (event.target.matches('[data-find-scope],[data-find-case],[data-find-whole],[data-find-formulas]')) {
      index = 0;
      refresh(true);
    }
  };
  panel.oninput = event => {
    if (event.target !== field('value')) { index = 0; refresh(true); }
  };
  panel.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter' && [query,field('value')].includes(event.target)) {
      event.preventDefault();
      if (event.target === query) navigate(event.shiftKey ? -1 : 1);
      else replace(false);
    }
  };
  signal.addEventListener('abort', () => { clearTimeout(refreshTimer); panel.remove(); }, {once:true});
  return {open, close, refresh, scheduleRefresh};
}
