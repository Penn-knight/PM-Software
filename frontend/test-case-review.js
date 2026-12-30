import { bindCaseSelection } from './table-selection.js?v=2';
import { paginateCaseItems } from './work-item-pagination.js?v=8';

export function caseRemark(item) {
  if (item.remark != null) return item.remark;
  if (item.source === 'ai') return '';
  if (item.case_type === 'functional') return '功能';
  if (item.case_type === 'api') return 'API';
  return item.case_type || '';
}

export function caseFeatureName(testCase) {
  return testCase.import_feature?.trim() || '未指定功能';
}

export function caseModuleName(testCase, modules, jobs) {
  if (testCase.import_module) return testCase.import_module;
  const module = modules.find(item => Number(item.id) === Number(testCase.module_id));
  if (module) return module.name;
  const job = jobs.find(item => Number(item.id) === Number(testCase.ai_job_id));
  try {
    const name = JSON.parse(job?.prompt_input || '{}').module_name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  } catch { /* Older jobs may not have a JSON prompt. */ }
  return '未分类';
}

// Build once per render. Preserve Array.find's first-match behavior, including
// numeric IDs from older responses, without retaining data across projects.
export function createCaseModuleResolver(modules, jobs) {
  const index = items => {
    const result = new Map();
    for (const item of items) {
      const id = Number(item.id);
      if (!Number.isNaN(id) && !result.has(id)) result.set(id, item);
    }
    return result;
  };
  const modulesByID = index(modules);
  const jobsByID = index(jobs);
  const jobNames = new Map();
  return testCase => {
    if (testCase.import_module) return testCase.import_module;
    const module = modulesByID.get(Number(testCase.module_id));
    if (module) return module.name;
    const jobID = Number(testCase.ai_job_id);
    if (!jobNames.has(jobID)) {
      let name = '未分类';
      try {
        const value = JSON.parse(jobsByID.get(jobID)?.prompt_input || '{}').module_name;
        if (typeof value === 'string' && value.trim()) name = value.trim();
      } catch { /* Older jobs may not have a JSON prompt. */ }
      jobNames.set(jobID, name);
    }
    return jobNames.get(jobID);
  };
}

export const moduleIcon = '<svg class="case-module-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="2.5" width="13" height="15" rx="2.5"/><path d="m6.5 7 1 1 2-2M11.5 7h2M6.5 11h7M6.5 14h5"/></svg>';

export function caseStepText(steps, field, numbered = false) {
  return (steps || []).map((step, index) => {
    let nextNumber = 1;
    const lines = String(step[field] || '-').split(/\r\n?|\n/);
    const formatted = lines.map(line => {
      const start = line.search(/\S/);
      return line.replace(/(?<![\d.．])(\d+)[.．、](?![\d.．])/gu, (marker, digits, offset) => {
        const number = Number(digits);
        if (offset === start) {
          nextNumber = number + 1;
          return marker;
        }
        if (number !== nextNumber) return marker;
        if (number === 1 && !/[\s:：]/u.test(line[offset - 1])) return marker;
        nextNumber++;
        return '\n' + marker;
      });
    });
    const body = formatted.join('\n');
    const hasNumber = /^\s*\d+[.．、](?![\d.．])/u.test(body);
    const prefix = numbered && !hasNumber ? `${index + 1}. ` : '';
    return prefix + body;
  }).join('\n') || '-';
}

export function renderCaseStepLines(steps, field, escapeHTML, numbered = false) {
  return escapeHTML(caseStepText(steps, field, numbered)).replace(/[ \t]*\n/g, '<br>');
}

export function renderReviewPriority(priority, escapeHTML, emptyLabel = '-') {
  if (typeof priority !== 'string' || !/^P[0-3]$/.test(priority)) return escapeHTML(String(priority || emptyLabel));
  return `<span class="review-case-badge task-priority-badge priority-${priority.toLowerCase()}">${priority}</span>`;
}

export function renderCaseReview(options) {
  const { cases, modules, jobs, steps, selection, escapeHTML, onSelect, scope, renderPage = () => renderCaseReview(options) } = options;
  const moduleName = createCaseModuleResolver(modules, jobs);
  const groups = ['pending_review', 'rejected'].map(status => {
    const byFeature = new Map();
    for (const item of cases.filter(item => item.status === status)) {
      const name = caseFeatureName(item);
      if (!byFeature.has(name)) byFeature.set(name, []);
      byFeature.get(name).push(item);
    }
    return { status, byFeature };
  });
  let current = groups.find(group => group.status === selection?.status) || groups[0];
  let name = current.byFeature.has(selection?.feature) ? selection.feature : current.byFeature.keys().next().value;
  for (const group of groups) {
    const list = document.getElementById(group.status === 'pending_review' ? 'pendingReviewList' : 'rejectedReviewList');
    list.replaceChildren();
    for (const [feature, items] of group.byFeature) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'review-module-item';
      const active = group === current && feature === name;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      button.title = feature;
      button.innerHTML = `${moduleIcon}<span>${escapeHTML(feature)}</span><small>${items.length}</small>`;
      button.addEventListener('click', () => onSelect({ status: group.status, feature }));
      list.append(button);
    }
  }
  const title = current.status === 'pending_review' ? '待评审' : '未通过';
  document.getElementById('caseReviewTitle').textContent = name ? `${title} · ${name}` : title;
  const items = current.byFeature.get(name) || [];
  const rows = document.getElementById('caseReviewRows');
  const table = rows.closest('table');
  const group = JSON.stringify([current.status, name]);
  const revealID = options.revealCaseID;
  const focusedID = rows.ownerDocument?.activeElement?.dataset?.reviewCaseId;
  const page = paginateCaseItems(items, 'caseReview', scope, group, table, renderPage,
    revealID ? items.findIndex(item => Number(item.id) === revealID) : undefined);
  const renderSteps = (item, field) => renderCaseStepLines(steps[item.id], field, escapeHTML, item.source === 'ai');
  rows.innerHTML = page.rows.map((item, i) => `<tr data-review-case-id="${Number(item.id)}" tabindex="-1">
    <td class="case-selection-cell"><input type="checkbox" data-case-select="${Number(item.id)}" aria-label="选择用例 ${Number(item.id)}" /></td>
    <td>${page.offset + i + 1}</td><td>${escapeHTML(moduleName(item))}</td><td>${escapeHTML(item.title || '-')}</td>
    <td>${renderReviewPriority(item.priority, escapeHTML)}</td><td>${escapeHTML(item.precondition || '-')}</td>
    <td>${renderSteps(item, 'action')}</td><td>${renderSteps(item, 'expected_result')}</td><td>${escapeHTML(caseRemark(item) || '-')}</td>
    <td class="review-case-row-actions"><button type="button" class="link-button" data-review-case-edit="${Number(item.id)}">更新</button><button type="button" class="link-button danger-link" data-review-case-delete="${Number(item.id)}">删除</button></td>
  </tr>`).join('') || `<tr><td colspan="10" class="empty-cell"><span role="status">暂无${title}用例</span></td></tr>`;
  bindCaseSelection(table, JSON.stringify([scope, group]), {
    allIds: items.map(item => Number(item.id)),
    summaryEl: document.getElementById('reviewSelectionSummary'),
    onChange: payload => {
      table?.querySelectorAll('[data-case-select]').forEach(input => {
        input.closest('tr')?.classList.toggle('is-bulk-selected', input.checked);
      });
      options.onSelectionChange?.(payload);
    },
  });
  const targetID = revealID || focusedID;
  if (targetID) {
    const row = rows.querySelector(`[data-review-case-id="${Number(targetID)}"]`);
    row?.focus({preventScroll:true});
    if (row && revealID) row.scrollIntoView({block:'nearest'});
    return Boolean(row);
  }
}

export function openCaseMoveConfirmation({ count, move, onComplete }) {
  if (document.getElementById('caseMoveDialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'caseMoveDialog';
  dialog.className = 'bug-transfer-dialog case-move-dialog';
  dialog.setAttribute('aria-labelledby', 'caseMoveTitle');
  dialog.innerHTML = `<form><header><h3 id="caseMoveTitle">移动用例</h3></header><section>
    <p>确认将选中的 ${count} 条用例移至「用例评审 → 待评审」？</p>
    <p data-result role="status" aria-live="polite"></p></section><footer>
    <button class="ghost-button" type="button" data-cancel>取消</button>
    <button class="primary-button" type="submit">确认移动</button></footer></form>`;
  document.body.append(dialog);
  let busy = false;
  const close = () => { if (!busy) { dialog.close(); dialog.remove(); } };
  dialog.querySelector('[data-cancel]').onclick = close;
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    dialog.querySelectorAll('button').forEach(button => button.disabled = true);
    const result = dialog.querySelector('[data-result]');
    result.textContent = '正在移动…';
    try {
      await move();
      busy = false;
      close();
      onComplete();
    } catch (error) {
      result.textContent = error.message || '移动失败，请重试';
    } finally {
      busy = false;
      dialog.querySelectorAll('button').forEach(button => button.disabled = false);
    }
  };
  dialog.showModal();
}
