import test from 'node:test';
import assert from 'node:assert/strict';
import { bindCaseSelection, getSelectedCaseIDs, isAllCasesSelected, clearCaseSelection } from '../table-selection.js';

function makeCheckbox(dataset = {}) {
  return {
    checked: false,
    indeterminate: false,
    disabled: false,
    title: '',
    dataset,
    onclick: null,
    onchange: null,
  };
}

function makeTable(pageIds, idAttr = 'caseSelect') {
  const selectAll = makeCheckbox();
  const rows = pageIds.map(id => makeCheckbox({ [idAttr]: String(id) }));
  return {
    selectAll,
    rows,
    querySelector(selector) {
      if (selector.includes('select-all')) return selectAll;
      return null;
    },
    querySelectorAll(selector) {
      if (selector.includes('select')) return this.rows;
      return [];
    },
  };
}

test('select-all across multiple pages selects all IDs, persists across page turns, and supports partial uncheck', () => {
  const allIds = [101, 102, 103, 104, 105];
  const summaryEl = { textContent: '', hidden: true };
  let lastChange = null;

  // Render Page 1 (IDs 101..103)
  const table = makeTable([101, 102, 103], 'aiCaseSelect');
  bindCaseSelection(table, 'user1:proj2', {
    allIds,
    rowSelector: '[data-ai-case-select]',
    selectAllSelector: '[data-ai-select-all]',
    idAttr: 'aiCaseSelect',
    summaryEl,
    onChange: state => { lastChange = state; },
  });

  assert.deepEqual(getSelectedCaseIDs(table), []);
  assert.equal(isAllCasesSelected(table), false);
  assert.equal(summaryEl.hidden, true);

  // Check select-all on Page 1 -> selects all 5 across all pages
  table.selectAll.checked = true;
  table.selectAll.onchange();
  assert.deepEqual(getSelectedCaseIDs(table), [101, 102, 103, 104, 105]);
  assert.equal(isAllCasesSelected(table), true);
  assert.equal(table.rows.every(r => r.checked), true);
  assert.equal(summaryEl.textContent, '已全选全部 5 条');
  assert.equal(summaryEl.hidden, false);
  assert.equal(lastChange.allSelected, true);

  // Switch to Page 2 (IDs 104..105) under same table & scope
  table.rows = [104, 105].map(id => makeCheckbox({ aiCaseSelect: String(id) }));
  bindCaseSelection(table, 'user1:proj2', {
    allIds,
    rowSelector: '[data-ai-case-select]',
    selectAllSelector: '[data-ai-select-all]',
    idAttr: 'aiCaseSelect',
    summaryEl,
    onChange: state => { lastChange = state; },
  });

  assert.equal(table.rows.every(r => r.checked), true, 'page 2 rows must render checked');
  assert.equal(table.selectAll.checked, true);
  assert.equal(table.selectAll.indeterminate, false);
  assert.deepEqual(getSelectedCaseIDs(table), [101, 102, 103, 104, 105]);

  // Uncheck one row (104) on Page 2 -> indeterminate, 4 of 5 remain selected
  table.rows[0].checked = false;
  table.rows[0].onchange();
  assert.equal(table.selectAll.checked, false);
  assert.equal(table.selectAll.indeterminate, true);
  assert.equal(isAllCasesSelected(table), false);
  assert.deepEqual(getSelectedCaseIDs(table), [101, 102, 103, 105]);
  assert.equal(summaryEl.textContent, '已选 4 / 5 条');

  // Clear selection clears all pages
  clearCaseSelection(table);
  assert.deepEqual(getSelectedCaseIDs(table), []);
  assert.equal(summaryEl.hidden, true);
});

test('scope change resets previous selection and stale IDs are pruned', () => {
  const table = makeTable([1, 2]);
  bindCaseSelection(table, 'scope-A', { allIds: [1, 2, 3] });
  table.selectAll.checked = true;
  table.selectAll.onchange();
  assert.deepEqual(getSelectedCaseIDs(table), [1, 2, 3]);

  // Item 3 deleted on server -> pruned automatically
  bindCaseSelection(table, 'scope-A', { allIds: [1, 2] });
  assert.deepEqual(getSelectedCaseIDs(table), [1, 2]);
  assert.equal(isAllCasesSelected(table), true);

  // Switching scope (e.g. project or review group) resets selection
  bindCaseSelection(table, 'scope-B', { allIds: [10, 11] });
  assert.deepEqual(getSelectedCaseIDs(table), []);
  assert.equal(isAllCasesSelected(table), false);
});
