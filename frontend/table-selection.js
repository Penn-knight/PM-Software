const selections = new WeakMap();

function formatSelectionSummary(selectedCount, total, pageCount) {
  if (!selectedCount || !total) return '';
  if (selectedCount === total) {
    return total > pageCount ? `已全选全部 ${total} 条` : `已全选 ${total} 条`;
  }
  return `已选 ${selectedCount} / ${total} 条`;
}

export function bindCaseSelection(table, scope, options = {}) {
  if (!table) return;
  const {
    allIds = null,
    rowSelector = '[data-case-select]',
    selectAllSelector = '[data-case-select-all]',
    idAttr = 'caseSelect',
    summaryEl = null,
    onChange = null,
  } = options;
  const previous = selections.get(table);
  const selected = previous?.scope === scope ? previous.ids : new Set();
  const inputs = [...table.querySelectorAll(rowSelector)];
  const pageIds = inputs.map(input => String(input.dataset[idAttr]));
  const universeIds = Array.isArray(allIds)
    ? allIds.map(id => String(id)).filter(Boolean)
    : pageIds;
  const validSet = new Set(universeIds);
  for (const id of [...selected]) {
    if (!validSet.has(id)) selected.delete(id);
  }
  const entry = {
    scope,
    ids: selected,
    allIds: universeIds,
    rowSelector,
    selectAllSelector,
    summaryEl,
    onChange,
  };
  selections.set(table, entry);
  const all = table.querySelector(selectAllSelector);

  const sync = () => {
    for (const input of inputs) {
      input.checked = selected.has(String(input.dataset[idAttr]));
    }
    const total = universeIds.length;
    const allSelected = total > 0 && selected.size === total;
    if (all) {
      all.checked = allSelected;
      all.indeterminate = selected.size > 0 && selected.size < total;
      all.disabled = total === 0;
      all.title = total === 0
        ? '暂无可选用例'
        : allSelected
          ? `已全选全部 ${total} 条`
          : selected.size > 0
            ? `已选 ${selected.size} / ${total} 条，点击全选全部 ${total} 条`
            : `全选全部 ${total} 条`;
    }
    if (summaryEl) {
      const label = formatSelectionSummary(selected.size, total, inputs.length);
      summaryEl.textContent = label;
      summaryEl.hidden = !label;
    }
    onChange?.({
      selectedIds: universeIds.filter(id => selected.has(id)).map(Number).filter(id => Number.isFinite(id) && id > 0),
      total,
      allSelected,
    });
  };

  for (const input of inputs) {
    input.onclick = event => event.stopPropagation();
    input.onchange = () => {
      const id = String(input.dataset[idAttr]);
      if (input.checked) selected.add(id);
      else selected.delete(id);
      sync();
    };
  }
  if (all) {
    all.onclick = event => event.stopPropagation();
    all.onchange = () => {
      if (all.checked) {
        for (const id of universeIds) selected.add(id);
      } else {
        selected.clear();
      }
      sync();
    };
  }
  sync();
}

export function getSelectedCaseIDs(table) {
  const entry = table ? selections.get(table) : null;
  if (!entry) return [];
  const { ids, allIds } = entry;
  return allIds.filter(id => ids.has(id)).map(Number).filter(id => Number.isFinite(id) && id > 0);
}

export function isAllCasesSelected(table) {
  const entry = table ? selections.get(table) : null;
  if (!entry) return false;
  return entry.allIds.length > 0 && entry.ids.size === entry.allIds.length;
}

export function clearCaseSelection(table) {
  const entry = table ? selections.get(table) : null;
  if (!entry) return;
  entry.ids.clear();
  for (const input of table.querySelectorAll(entry.rowSelector || '[data-case-select]')) {
    input.checked = false;
  }
  const all = table.querySelector(entry.selectAllSelector || '[data-case-select-all]');
  if (all) {
    all.checked = false;
    all.indeterminate = false;
    all.title = entry.allIds.length ? `全选全部 ${entry.allIds.length} 条` : '暂无可选用例';
  }
  if (entry.summaryEl) {
    entry.summaryEl.textContent = '';
    entry.summaryEl.hidden = true;
  }
  entry.onChange?.({ selectedIds: [], total: entry.allIds.length, allSelected: false });
}
