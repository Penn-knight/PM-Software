import { caseRemark, createCaseModuleResolver, moduleIcon, renderReviewPriority, renderCaseStepLines, caseStepText } from './test-case-review.js?v=21';
import { paginateCaseItems } from './work-item-pagination.js?v=8';
import { flashButtonConfirmation } from './d3motion.js?v=2';
import { loadLibrary } from './attachment-document-preview.js?v=20261125-native';
import { bindCaseSelection, getSelectedCaseIDs } from './table-selection.js?v=2';
import { caseLibraryColumns, bindCaseLibraryLayout } from './case-library-layout.js?v=4';
import { caseLibrarySerials } from './case-library-serial.js?v=2';

const labels = { all: '全部用例', responsible: '我负责的', created: '我创建的', assigned: '我分配的', completed: '已完成' };

function libraryFilters(item, userID) {
  const filters = [];
  if (Number(item.source_case_id) > 0) {
    const responsible = Number(item.assignee_id) === userID;
    const assigned = Number(item.assigned_by) === userID;
    if (item.status === 'execution_pending') {
      if (responsible) filters.push('responsible');
      if (assigned) filters.push('assigned');
    } else if (item.status === 'execution_completed') {
      if (responsible || assigned) filters.push('completed');
      if (assigned) filters.push('assigned');
    }
  } else if (item.status === 'in_library') {
    filters.push('all');
    if (Number(item.created_by) === userID) filters.push('created');
  }
  return filters;
}

export function libraryCases({ cases, projectID, userID, filter }) {
  const category = Object.hasOwn(labels, filter) ? filter : 'all';
  const project = Number(projectID);
  const user = Number(userID);
  return cases.filter(item => Number(item.project_id) === project && libraryFilters(item, user).includes(category));
}

export function createCaseLibraryGroupResolver(modules, jobs, moduleName = createCaseModuleResolver(modules || [], jobs || [])) {
  const jobsByID = new Map();
  for (const job of jobs || []) {
    const id = Number(job.id);
    if (!Number.isNaN(id) && !jobsByID.has(id)) jobsByID.set(id, job);
  }
  const jobFeatures = new Map();
  return testCase => {
    const feature = typeof testCase?.import_feature === 'string' ? testCase.import_feature.trim() : '';
    if (feature) return feature;
    const jobID = Number(testCase?.ai_job_id);
    if (jobID > 0) {
      if (!jobFeatures.has(jobID)) {
        let name = '';
        try {
          const value = JSON.parse(jobsByID.get(jobID)?.prompt_input || '{}').feature_name;
          if (typeof value === 'string' && value.trim()) name = value.trim();
        } catch { /* Older jobs may not have a JSON prompt. */ }
        jobFeatures.set(jobID, name);
      }
      const fromJob = jobFeatures.get(jobID);
      if (fromJob) return fromJob;
    }
    return moduleName(testCase);
  };
}

export function renderCaseLibrary(options) {
  const { cases, projectID, userID, modules, jobs, steps, selection, expanded, escapeHTML, arrow, onToggle, onSelect, saveLayout, onLayoutChange, renderPage = () => renderCaseLibrary(options), executionStatuses = {}, onExecutionStatus, onCreateBug, canAssign = false, canExecute = false, canDelete = false, canCreateBug = false } = options;
  const root = document.getElementById('testCaseStructureSection');
  const rows = document.getElementById('caseLibraryRows');
  if (!root || !rows) return;
  const moduleName = createCaseModuleResolver(modules, jobs);
  const groupName = createCaseLibraryGroupResolver(modules, jobs, moduleName);
  // Count all sidebar groups in one pass, retaining rows only for the active tab.
  const groupsByFilter = new Map(Object.keys(labels).map(filter => [filter, new Map()]));
  const categoryItems = [];
  const project = Number(projectID);
  const user = Number(userID);
  for (const item of cases) {
    if (Number(item.project_id) !== project) continue;
    const filters = libraryFilters(item, user);
    if (!filters.length) continue;
    const name = groupName(item);
    for (const filter of filters) {
      const groups = groupsByFilter.get(filter);
      groups.set(name, (groups.get(name) || 0) + 1);
      if (filter === selection.filter) categoryItems.push(item);
    }
  }
  let selectedModule = selection.module;
  for (const [filter, label] of Object.entries(labels)) {
    const button = root.querySelector(`[data-testcase-center-filter="${filter}"]`);
    const open = expanded.has(filter);
    const groups = groupsByFilter.get(filter);
    if (filter === 'all' && selection.filter === filter && !groups.has(selectedModule)) {
      selectedModule = groups.keys().next().value;
    }
    button.innerHTML = `${arrow}<span>${label}</span>${groups.size ? `<small class="case-library-count" title="${groups.size} 个功能">${groups.size}</small>` : ''}`;
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-controls', `caseLibraryModules-${filter}`);
    button.classList.remove('active', 'task-tree-work-item');
    button.classList.add('task-tree-shortcut');
    button.removeAttribute('aria-current');
    button.onclick = () => onToggle(filter);
    let children = document.getElementById(`caseLibraryModules-${filter}`);
    if (!children) {
      children = document.createElement('div');
      children.id = `caseLibraryModules-${filter}`;
      children.className = 'case-library-modules';
      button.after(children);
    }
    children.hidden = !open;
    // Expanding a category only toggles visibility. Reuse existing buttons across page changes.
    let index = 0;
    for (const [name, count] of groups) {
      let child = children.children[index++];
      if (!child) {
        child = document.createElement('button');
        child.type = 'button';
        child.className = 'review-module-item';
        child.innerHTML = `${moduleIcon}<span></span><small></small>`;
        children.append(child);
      }
      if (child.title !== name) {
        child.title = name;
        child.querySelector('span').textContent = name;
      }
      if (child.lastElementChild.textContent !== String(count)) child.lastElementChild.textContent = count;
      const active = selection.filter === filter && selectedModule === name;
      child.classList.toggle('active', active);
      if (active) child.setAttribute('aria-current', 'page');
      else child.removeAttribute('aria-current');
      child.onclick = () => onSelect(filter, name);
    }
    while (children.childElementCount > index) children.lastElementChild.remove();
  }
  const workspace = document.getElementById('caseLibraryWorkspace');
  workspace.hidden = selection.filter === 'all' && !selectedModule;
  if (workspace.hidden) {
    rows.replaceChildren();
    options.onSelectionChange?.({ selectedIds: [], total: 0, allSelected: false, filter: selection.filter, exportSelected: null });
    return;
  }
  const items = selectedModule ? categoryItems.filter(item => groupName(item) === selectedModule) : categoryItems;
  // Ordinals are independent per feature. Include all its pages, skip sorting unrelated features.
  const serials = caseLibrarySerials(items, groupName);
  document.getElementById('caseLibraryTitle').textContent = `${labels[selection.filter]}${selectedModule ? ` · ${selectedModule}` : ''}`;
  const selectable = selection.filter === 'all' || selection.filter === 'responsible' && canExecute;
  document.getElementById('assignLibraryCases').hidden = true;
  document.getElementById('deleteLibraryCases').hidden = true;
  document.getElementById('exportLibraryCases').hidden = true;
  document.getElementById('completeLibraryCases').hidden = true;
  const completed = selection.filter === 'completed';
  const responsible = selection.filter === 'responsible';
  const table = rows.closest('table');
  const page = paginateCaseItems(items, 'caseLibrary', `${userID}:${projectID}`, JSON.stringify([selection.filter, selectedModule]), table, renderPage);
  // Keep the legacy widths for All only; other tabs have independent layouts.
  table.dataset.globalColumnResizeTable = selection.filter === 'all' ? 'case-library' : `case-library:${selection.filter}`;
  // Keep the same readable minimum when paging through this module.
  table.dataset.hasCaseRemarks = String(items.some(item => {
    const text = String(caseRemark(item) ?? '').trim();
    return text && text !== '-';
  }));
  const header = table.querySelector('thead tr');
  const columns = completed ? caseLibraryColumns.filter(([key]) => key !== 'execution-status') : caseLibraryColumns.slice(0, responsible ? 9 : 8);
  header.innerHTML = columns.map(([key, label]) => `<th data-case-column="${key}" data-global-column-key="${key === 'type' ? 'remark' : key}">${label}</th>`).join('');
  // Reserve room before the first failure so changing status never shifts a row's actions.
  if (canCreateBug && (responsible || completed)) {
    const key = responsible ? 'execution-status' : 'execution-result';
    header.querySelector(`[data-case-column="${key}"]`).dataset.globalColumnMinWidth = responsible ? '184' : '160';
  }
  if (selectable) header.insertAdjacentHTML('afterbegin', '<th class="case-selection-cell" data-global-column-key="selection"><input type="checkbox" data-case-select-all aria-label="全选当前用例" /></th>');
  const renderSteps = (item, field) => renderCaseStepLines(steps[item.id], field, escapeHTML, item.source === 'ai');
  const convertBtn = (item, visible) => canCreateBug
    ? `<button type="button" class="mac-case-to-bug-btn" data-case-to-bug="${Number(item.id)}"${visible ? '' : ' hidden'} title="将该失败用例一键转为缺陷">转缺陷</button>`
    : '';
  const renderStatus = item => {
    const cur = executionStatuses[item.id] || '';
    const stateTone = cur === 'passed' ? 'passed' : cur === 'failed' ? 'failed' : 'pending';
    return `<td><div class="mac-case-exec-cell" data-exec-state="${stateTone}"><select data-case-execution-status="${Number(item.id)}" aria-label="${escapeHTML(serials.get(item.id))} 状态">${[['', '未执行', '#64748b'], ['passed', '通过', '#16804a'], ['failed', '失败', '#c83d4a']].map(([value, label, color]) => `<option style="background-color:${color}" value="${value}"${cur === value ? ' selected' : ''}>${label}</option>`).join('')}</select>${convertBtn(item, cur === 'failed')}</div></td>`;
  };
  const formatCompletedAt = value => {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  };
  rows.innerHTML = page.rows.map(item => `<tr data-case-id="${Number(item.id)}">${selectable ? `<td class="case-selection-cell"><input type="checkbox" data-case-select="${Number(item.id)}" aria-label="选择用例 ${escapeHTML(serials.get(item.id))}" /></td>` : ''}<td>${escapeHTML(serials.get(item.id))}</td><td>${escapeHTML(moduleName(item))}</td><td>${escapeHTML(item.title || '-')}</td><td>${renderReviewPriority(item.priority, escapeHTML)}</td><td>${escapeHTML(item.precondition || '-')}</td><td>${renderSteps(item, 'action')}</td><td>${renderSteps(item, 'expected_result')}</td><td>${escapeHTML(caseRemark(item) || '-')}</td>${responsible ? renderStatus(item) : ''}${completed ? `<td><div class="mac-case-exec-cell">${item.execution_result === 'passed' ? '<span class="status-pill status-done">通过</span>' : item.execution_result === 'failed' ? '<span class="status-pill status-rejected">失败</span>' : '-'}${convertBtn(item, item.execution_result === 'failed')}</div></td><td>${escapeHTML(item.actual_result || '-')}</td><td>${escapeHTML(formatCompletedAt(item.completed_at))}</td>` : ''}</tr>`).join('') || `<tr><td colspan="${columns.length + (selectable ? 1 : 0)}" class="empty-cell">暂无用例</td></tr>`;
  for (const row of rows.rows) {
    if (row.querySelector('.empty-cell')) continue;
    [...row.cells].filter(cell => !cell.classList.contains('case-selection-cell'))
      .forEach((cell, index) => { cell.dataset.caseColumn = columns[index][0]; });
  }
  rows.querySelectorAll('[data-case-execution-status]').forEach(control => {
    control.disabled = !canExecute;
    control.onclick = event => event.stopPropagation();
    control.onchange = () => {
      onExecutionStatus?.(Number(control.dataset.caseExecutionStatus), control.value);
      const cell = control.closest('.mac-case-exec-cell');
      if (cell) {
        cell.dataset.execState = control.value === 'passed' ? 'passed' : control.value === 'failed' ? 'failed' : 'pending';
      }
      const btn = cell?.querySelector('[data-case-to-bug]');
      if (btn) {
        const show = control.value === 'failed';
        btn.hidden = !show;
        if (show) {
          btn.classList.remove('is-d3m-reveal');
          void btn.offsetWidth;
          btn.classList.add('is-d3m-reveal');
        }
      }
    };
  });
  rows.querySelectorAll('[data-case-to-bug]').forEach(button => {
    button.onclick = event => {
      event.stopPropagation();
      const id = Number(button.dataset.caseToBug);
      const item = items.find(c => Number(c.id) === id);
      if (item) onCreateBug?.(item, serials.get(item.id) || String(item.id), steps[item.id] || [], button);
    };
  });
  bindCaseLibraryLayout(rows.closest('table'), userID, { save: saveLayout, onChange: onLayoutChange });
  const deleteButton = document.getElementById('deleteLibraryCases');
  const exportButton = document.getElementById('exportLibraryCases');
  const runExportSelected = async () => {
    const ids = new Set(getSelectedCaseIDs(table));
    if (!ids.size || selection.filter !== 'all') return;
    const keys = [...header.querySelectorAll('[data-case-column]')].map(cell => cell.dataset.caseColumn);
    const headings = new Map(columns);
    const data = [keys.map(key => headings.get(key))];
    let aiOrdinal = 0;
    for (const item of items) {
      if (!ids.has(Number(item.id))) continue;
      const numbered = item.source === 'ai';
      const fields = {
        id: numbered ? ++aiOrdinal : serials.get(item.id), module: moduleName(item), title: item.title, priority: item.priority,
        precondition: item.precondition, action: caseStepText(steps[item.id], 'action', numbered),
        expected: caseStepText(steps[item.id], 'expected_result', numbered), type: caseRemark(item),
      };
      data.push(keys.map(key => fields[key] ?? ''));
    }
    exportButton.disabled = true;
    try {
      const XLSX = await loadLibrary('XLSX', '/vendor/xlsx.full.min.js');
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet(data);
      const widths = { id: 16, module: 24, title: 38, priority: 9, precondition: 46, action: 56, expected: 64, type: 18 };
      sheet['!cols'] = keys.map(key => ({ wch: widths[key] }));
      XLSX.utils.book_append_sheet(workbook, sheet, '测试用例');
      const filename = (selectedModule || '全部').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100);
      XLSX.writeFile(workbook, `测试用例-${filename}.xlsx`);
      flashButtonConfirmation(exportButton, { doneLabel: '已导出 ✓', holdMs: 1500 });
    } catch (error) {
      options.onExportError?.(error);
    } finally {
      exportButton.disabled = false;
    }
  };
  exportButton.onclick = runExportSelected;
  const syncSelectionActions = ({ selectedIds, total, allSelected }) => {
    table?.querySelectorAll('[data-case-select]').forEach(input => {
      input.closest('tr')?.classList.toggle('is-bulk-selected', input.checked);
    });
    exportButton.hidden = true;
    deleteButton.hidden = true;
    deleteButton.title = `删除选中的 ${selectedIds.length} 条用例`;
    options.onSelectionChange?.({
      selectedIds,
      total,
      allSelected,
      filter: selection.filter,
      exportSelected: selection.filter === 'all' ? runExportSelected : null,
    });
  };
  bindCaseSelection(table, JSON.stringify([userID, projectID, selection.filter, selectedModule]), {
    allIds: items.map(item => Number(item.id)),
    summaryEl: document.getElementById('librarySelectionSummary'),
    onChange: syncSelectionActions,
  });
}
