import {groupStatusLabel} from './task-group-status.js?v=5';
import {severityPriority} from './field-option-config.js?v=7';
import {renderReviewPriority} from './test-case-review.js?v=17';
import {createGlobalDatePanel} from './global-date-panel.js?v=20261030-permission-close-v32';
import {DEFAULT_INSTRUMENT_CARDS, createInstrumentCardLayout, gridMarkup} from './instrument-card-layout.js?v=10';
import {createInstrumentDrilldown} from './instrument-drilldown.js?v=1';
import {createInstrumentLayoutSession} from './instrument-layout-session.js?v=1';

const accent = 'var(--accent-primary)', success = 'var(--success-base)';
const warning = 'var(--warning-base)', danger = 'var(--danger-base)';
const colors = [accent, success, warning, danger, 'var(--accent-hover)', 'var(--text-secondary)'];
const palette = new Map(Object.entries({
  new:accent, todo:accent, in_progress:accent, done:success, closed:success, fixed:success, verified:success,
  deferred:warning, rejected:danger, reopened:warning, P0:danger, P1:warning, P2:accent, P3:success, P4:'var(--text-muted)',
  '全部':accent, '待开始':accent, '待评审':warning, '待执行':accent, '未通过':danger, '失败':danger, '通过':success, '已完成':success,
}));
const names = {new:'新建',todo:'新建',in_progress:'进行中',assigned:'已指派',fixed:'已修复',ready_for_test:'待验证',verified:'已验收',done:'已完成',closed:'已关闭',reopened:'重新激活',rejected:'已驳回',deferred:'延期中',draft:'草稿',pending_review:'待评审',approved:'已通过',in_library:'已入库',execution_pending:'待执行',execution_completed:'已完成',deprecated:'已废弃',P0:'紧急',P1:'高',P2:'中',P3:'低',P4:'最低'};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const chinaDayFormatter = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
export const chinaDay = value => value && !Number.isNaN(Date.parse(value)) ? chinaDayFormatter.format(new Date(value)) : '';
const completedStatus = (kind, status) => (kind === 'task' ? ['done','closed','cancelled'] : ['verified','closed']).includes(status);
const complete = row => completedStatus(row.kind, row.status);
const workStatusNames = {...names, new:'待开始', todo:'待开始', fixed:'已解决'};
const defaultTaskProgressOrder = ['待开始','进行中','已解决','已验收','重新激活','已驳回','延期中','已完成','已关闭'];
function workItemsWithStatus(rows, groups, kind) {
  const listKey = kind + '_list_id';
  const byID = new Map((groups || []).map(group => [Number(group.id), group]));
  return (rows || []).map(row => {
    const group = byID.get(Number(row[kind + '_group_id']));
    const groupLabel = group && Number(row[listKey]) > 0 && Number(row[listKey]) === Number(group[listKey]) ? groupStatusLabel(group.name) : '';
    const fallback = workStatusNames[row.status] || row.status;
    return {...row, kind, statusLabel: groupLabel || fallback};
  });
}

export function dashboardModel(data, start, end, today = chinaDay(new Date())) {
  const tasks = workItemsWithStatus(data.tasks, data.task_groups, 'task');
  const bugs = workItemsWithStatus(data.bugs, data.bug_groups, 'bug');
  // The groups endpoint returns the same saved order used by the task list.
  const configuredOrder = (data.task_groups || []).filter(group => Number(group.task_list_id) > 0).map(group => groupStatusLabel(group.name));
  const progress = new Map([...configuredOrder, ...defaultTaskProgressOrder].map(label => [label, []]));
  for (const task of tasks) {
    const label = task.statusLabel || '未设置';
    if (!progress.has(label)) progress.set(label, []);
    progress.get(label).push(task);
  }
  const taskProgress = [...progress].filter(([,rows]) => rows.length);
  const cases = (data.test_cases || []).map(x=>({...x,kind:'test_case'}));
  const originals = cases.filter(x=>!x.source_case_id && !['execution_pending','execution_completed','deprecated'].includes(x.status));
  const completedCases = cases.filter(x=>x.status==='execution_completed');
  const caseGroups = [
    ['全部', originals],
    ['待评审', originals.filter(x=>x.status==='pending_review')],
    ['未通过', originals.filter(x=>x.status==='rejected')],
    ['待执行', cases.filter(x=>x.status==='execution_pending')],
    ['通过', completedCases.filter(x=>x.execution_result==='passed')],
    ['失败', completedCases.filter(x=>x.execution_result==='failed')],
    ['已完成', completedCases],
  ];
  const overdue = row => !complete(row) && row.due_date && row.due_date.slice(0,10) < today;
  const openTasks = tasks.filter(x=>!complete(x)), openBugs=bugs.filter(x=>!complete(x));
  const risks = [...openTasks, ...openBugs]
    .filter(row => row.due_date && (overdue(row) || row.priority === 'P0' || !row.assignee_id))
    .sort((a, b) => Number(overdue(b)) - Number(overdue(a)) || a.due_date.localeCompare(b.due_date));
  let days;
  return {tasks,bugs,cases,taskProgress,caseGroups,risks,overdue,
    // The overview can render before history arrives. Build the trend only if shown.
    get days() { return days ??= defectTrendDays(bugs, data.activity_logs, start, end); },
    metrics:[['风险事项',risks],['未完成任务',openTasks],['未关闭缺陷',openBugs],['待评审用例',cases.filter(x=>x.status==='pending_review')]]};
}

function defectTrendDays(bugs, activityLogs, start, end) {
  // Index each record once instead of scanning and formatting every record for every day.
  const createdByDay = new Map(), closedByDay = new Map();
  for (const bug of bugs) {
    const day = chinaDay(bug.created_at);
    if (day) createdByDay.set(day, (createdByDay.get(day) || 0) + 1);
  }
  for (const log of activityLogs || []) {
    if (log.target_type !== 'bug' || !['status_changed','group_status_changed'].includes(log.action) || ['closed','verified'].includes(log.old_value)) continue;
    const closed = log.action === 'group_status_changed'
      ? ['已关闭','已验收','已完成'].includes(String(log.new_value || '').replace(/[^\p{L}\p{N}]/gu,''))
      : ['closed','verified'].includes(log.new_value);
    if (!closed) continue;
    const day = chinaDay(log.created_at);
    if (!day) continue;
    if (!closedByDay.has(day)) closedByDay.set(day, new Set());
    closedByDay.get(day).add(log.target_id);
  }
  const days=[];
  for(let day=new Date(start+'T00:00:00Z');day.toISOString().slice(0,10)<=end;day.setUTCDate(day.getUTCDate()+1)) {
    if(days.length>=366) break;
    const date=day.toISOString().slice(0,10);
    days.push({date,created:createdByDay.get(date)||0,closed:closedByDay.get(date)?.size||0});
  }
  return days;
}

export function computeReleaseHealth(model, versionID = '') {
  const vid = String(versionID || '');
  const scopedBugs = vid
    ? model.bugs.filter(b => String(b.found_version_id || b.version_id || '') === vid)
    : model.bugs;
  const openBugs = scopedBugs.filter(b => !complete(b));
  const openBlockers = openBugs.filter(b => b.severity === 'blocker');
  const openCriticals = openBugs.filter(b => b.severity === 'critical');
  const totalTasks = model.tasks.length;
  const doneTasks = model.tasks.filter(complete).length;
  const taskRate = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : null;
  const completedCases = model.cases.filter(c => c.status === 'execution_completed');
  const passedCases = completedCases.filter(c => c.execution_result === 'passed');
  const failedCases = completedCases.filter(c => c.execution_result === 'failed');
  const passRate = completedCases.length ? Math.round((passedCases.length / completedCases.length) * 100) : 100;
  const overdueItems = [...model.tasks, ...scopedBugs].filter(r => !complete(r) && model.overdue(r));

  let readiness = { code: 'ready', label: '可发布', reason: '无阻断与严重缺陷，各项准入指标达标' };
  if (openBlockers.length > 0) {
    readiness = { code: 'blocked', label: '发布阻断', reason: `存在 ${openBlockers.length} 个未关闭致命缺陷` };
  } else if (openCriticals.length > 0 || overdueItems.length > 0 || (completedCases.length > 0 && passRate < 85)) {
    const reasons = [];
    if (openCriticals.length) reasons.push(`${openCriticals.length} 个未关闭严重缺陷`);
    if (overdueItems.length) reasons.push(`${overdueItems.length} 项已逾期`);
    if (completedCases.length && passRate < 85) reasons.push(`用例通过率 ${passRate}% (<85%)`);
    readiness = { code: 'risk', label: '存在风险', reason: reasons.join(' · ') };
  }
  return {
    scopedBugs, openBugs, openBlockers, openCriticals,
    totalTasks, doneTasks, taskRate,
    completedCases, passedCases, failedCases, passRate,
    overdueItems, readiness,
  };
}

export function mountProjectDashboard(root, {api, projectID, projectName, openItem, displayID = row => row.bug_code || row.case_code || row.id, initialData = null, recentLists = {}, onData = () => {}, onUnauthorized = () => {}, initialLayout, rememberLayout, layoutRequest, reportLayoutError = () => {}}) {
  const addButton = root.parentElement.querySelector('[data-instrument-add]');
  const layoutRetry = root.parentElement.querySelector('[data-layout-retry]');
  let data=initialData, disposed=false, loading=false;
  let renderAfterGesture = false;
  const chartSettings = new Map();
  const previewNames = new Map([['risk','风险事项'], ['open-tasks','未完成任务'], ['open-bugs','未关闭缺陷'], ['pending-cases','待评审用例']]);
  const previewCounts = new Map();
  let layoutSignature, previewMarkup, layoutAccessDenied = false;
  const layout = createInstrumentLayoutSession({
    defaults: DEFAULT_INSTRUMENT_CARDS,
    initialCards: initialLayout, remember: rememberLayout,
    request: layoutRequest || (options => api(`/api/v1/projects/${projectID}/dashboard-layout`, options)),
    report: reportLayoutError,
    changed(error) {
      layoutAccessDenied = Boolean(error && [401,403].includes(error.status));
      if (layoutAccessDenied) resetDetails(false);
      if (layoutRetry) layoutRetry.hidden = !error || layoutAccessDenied;
      const signature = JSON.stringify([layout.hasPreview, layoutAccessDenied, layout.cards]);
      if (signature !== layoutSignature && (data || loading)) {
        if (data && layout.hasPreview) render(true);
        else renderPreview();
      }
      layoutSignature = signature;
      editor.sync();
    },
  });
  const editor = createInstrumentCardLayout(root, {
    addButton, getCards:() => layout.cards, canEdit:() => Boolean(data && layout.canEdit),
    onChange:cards => layout.save(cards),
    onAdjustmentEnd() { if (renderAfterGesture) render(); },
  });
  if (layoutRetry) layoutRetry.onclick = () => layout.refresh();
  let refreshPending=false, historyFailed=false;
  let loadVersion = 0;
  const pendingHistory = '<p class="instrument-empty" data-instrument-history-pending aria-busy="true">正在读取缺陷历史…</p>';
  const unavailableHistory = '<p class="instrument-empty">缺陷历史数据暂时无法读取</p>';
  const datePanel = typeof document !== 'undefined' ? createGlobalDatePanel({ doc: document }) : null;
  let end=chinaDay(new Date()), start=chinaDay(new Date(Date.now()-29*86400000));
  const groups=(rows,key)=>Object.entries(rows.reduce((a,r)=>{const k=r[key]||'未设置';(a[k] ||= []).push(r);return a;},Object.create(null)));
  const card=(title,content,extra='')=>`<section class="instrument-card"><div class="instrument-card-head"><h3>${title}</h3>${extra}</div>${content}</section>`;
  const riskPageSize = 30;
  const actions = new Map();
  let currentModel;
  let riskPage = 1;
  let riskPageRows = [];
  let renderedLayout, renderedRiskMarkup, renderedDay;
  let renderedBodies = new Map();
  const drilldown = createInstrumentDrilldown({
    host: root.parentElement, openItem,
    renderTable: rows => table(rows, currentModel),
    findTrigger(cardID, entry) {
      return Array.from(root.querySelectorAll('button[data-drill]')).find(button => {
        const candidate = actions.get(button.dataset.drill);
        return button.closest('[data-card-id]')?.dataset.cardId === cardID &&
          candidate?.scope === entry.scope && candidate.title === entry.title;
      });
    },
  });
  function action(scope, title, rows, group = title) {
    const key = scope + ':' + group;
    actions.set(key, {scope, title, rows});
    return esc(key);
  }
  function renderRiskCard(model) {
    const total = model.risks.length;
    const pages = Math.max(1, Math.ceil(total / riskPageSize));
    riskPage = Math.min(Math.max(1, riskPage), pages);
    const offset = (riskPage - 1) * riskPageSize;
    riskPageRows = model.risks.slice(offset, offset + riskPageSize);
    const pager = pages > 1 ? `<div class="instrument-details-controls">
      <span class="instrument-details-pager" role="group" aria-label="风险事项分页">
        <button class="ghost-button" type="button" data-details-prev${riskPage === 1 ? ' disabled' : ''}>上一页</button>
        <span class="instrument-details-page" aria-live="polite">${riskPage} / ${pages}</span>
        <button class="ghost-button" type="button" data-details-next${riskPage === pages ? ' disabled' : ''}>下一页</button>
      </span></div>` : '';
    const body = total ? table(riskPageRows, model) : '<p class="instrument-empty">暂无风险事项</p>';
    return card(`风险事项 <small>${total} 项</small>`, body, pager);
  }
  function syncDetailsHeaderOffset(container = root) {
    for (const wrap of container.querySelectorAll('.instrument-details .instrument-table-wrap')) {
      const theadHeight = Math.round(wrap.querySelector('thead')?.getBoundingClientRect?.().height || 0);
      if (theadHeight > 0) wrap.style.setProperty('--instrument-thead-height', `${theadHeight}px`);
    }
  }
  function updateRiskCards(markup) {
    for (const slot of root.querySelectorAll('[data-card-type="risk-table"] > .instrument-card-body')) {
      slot.innerHTML = markup;
    }
    renderedRiskMarkup = markup;
    editor.syncAutoHeight(riskPageRows.length);
    syncDetailsHeaderOffset();
  }
  function resetDetails(redraw = true) {
    drilldown.close(false);
    const pageChanged = riskPage !== 1;
    riskPage = 1;
    if (!redraw) riskPageRows = [];
    else if (pageChanged && currentModel && !disposed && root.isConnected) updateRiskCards(renderRiskCard(currentModel));
  }
  function bars(entries, orientation, scope) {
    const max=Math.max(1,...entries.map(([,r])=>r.length));
    if(!entries.length)return '<p class="instrument-empty">暂无数据</p>';
    const vertical = orientation === 'vertical';
    const buttons = entries.map(([label, rows], i) => {
      const length = rows.length / max * 100;
      const colorKey = scope === 'task-priority' ? rows[0]?.priority : scope === 'task-status' ? rows[0]?.status : label;
      const color = palette.get(colorKey) || colors[i % colors.length];
      const body = vertical
        ? `<span class="instrument-column-plot"><span class="instrument-column" style="height:${length}%;background:${color}"><b>${rows.length}</b></span></span><span class="instrument-column-label">${esc(label)}</span>`
        : `<span>${esc(label)}</span><span class="instrument-bar-track"><i style="width:${length}%;background:${color}"></i></span><b>${rows.length}</b>`;
      return `<button type="button" aria-haspopup="dialog" data-drill="${action(scope,label,rows)}" aria-label="${esc(label)}：${rows.length}项">${body}</button>`;
    }).join('');
    if (!vertical) return `<div class="instrument-bars">${buttons}</div>`;
    return `<div class="instrument-columns-chart"><div class="instrument-columns-axis" aria-hidden="true"><span>${max}</span><span>0</span></div><div class="instrument-columns">${buttons}</div></div>`;
  }
  function trend(model, start, end, area) {
    if (!Array.isArray(data.activity_logs)) return historyFailed ? unavailableHistory : pendingHistory;
    if (!model.bugs.length && !(data.activity_logs||[]).some(x=>x.target_type==='bug')) return '<p class="instrument-empty">暂无缺陷历史数据</p>';
    const max=Math.max(1,...model.days.flatMap(x=>[x.created,x.closed]));
    const created = model.days.reduce((sum, day) => sum + day.created, 0);
    const closed = model.days.reduce((sum, day) => sum + day.closed, 0);
    const point=(d,i,key)=>`${40+i*580/Math.max(1,model.days.length-1)},${180-d[key]/max*140}`;
    const series = ['created','closed'].map((key,j) => {
      const points = model.days.map((d,i) => point(d,i,key)).join(' ');
      const fill = area ? `<polygon fill="${colors[j]}" fill-opacity=".18" points="40,180 ${points} ${model.days.length > 1 ? 620 : 40},180"/>` : '';
      const markers = model.days.map((d,i) => {
        const [x,y] = point(d,i,key).split(',');
        return `<circle cx="${x}" cy="${y}" r="3" fill="${colors[j]}"/>`;
      }).join('');
      return `${fill}<polyline fill="none" stroke="${colors[j]}" stroke-width="2.5" points="${points}"/>${markers}`;
    }).join('');
    const step = 580 / Math.max(1, model.days.length - 1);
    const days = model.days.map((day, i) => {
      const x = 40 + i * step;
      const left = Math.max(36, x - step / 2);
      const right = model.days.length === 1 ? 624 : Math.min(624, x + step / 2);
      return `<rect class="instrument-trend-day" tabindex="${i ? -1 : 0}" role="img"
        aria-label="${day.date}，新增 ${day.created}，关闭 ${day.closed}" data-x="${x}"
        x="${left}" y="34" width="${right-left}" height="152" fill="transparent"/>`;
    }).join('');
    return `<svg class="instrument-trend" viewBox="0 0 650 220" role="group" aria-label="每日新增与关闭缺陷数量${area ? '面积图' : '折线图'}，左右方向键切换日期"><path d="M40 40V180H620" fill="none" stroke="var(--border-subtle)"/><text x="12" y="45">${max}</text><text x="20" y="183">0</text>${series}<text x="40" y="210">${start.slice(5)}</text><text x="580" y="210">${end.slice(5)}</text>${days}<g class="instrument-trend-tooltip" role="tooltip" aria-hidden="true"><rect width="230" height="32" rx="6"/><text x="10" y="21"></text></g></svg><div class="instrument-legend"><span style="--series-color:${accent}">新增 ${created}</span><span style="--series-color:${success}">关闭 ${closed}</span></div>`;
  }
  function distributionChart(entries, scope, totalLabel, pie = false) {
    const total = entries.reduce((sum, [, rows]) => sum + rows.length, 0);
    if (!total) return '<p class="instrument-empty">暂无' + (pie ? '任务' : '缺陷') + '数据</p>';
    let angle = 0;
    const sliceColor = (key, index) => palette.get(severityPriority(key) || key) || colors[index % colors.length];
    const gradient=entries.map(([v,r],i)=>{const from=angle;angle+=r.length/total*100;return `${sliceColor(v,i)} ${from}% ${angle}%`;}).join(',');
    const label = value => names[value] || ({blocker:'致命',critical:'严重',major:'一般',minor:'轻微',suggestion:'建议'}[value]) || value;
    const center = pie ? '' : `<strong>${total}<small>${totalLabel}</small></strong>`;
    const legend = entries.map(([v,rows],i) => {
      const name = pie ? v : label(v);
      return `<button type="button" aria-haspopup="dialog" data-drill="${action(scope,name,rows,v)}"><i style="background:${sliceColor(v,i)}"></i>${esc(name)}<b>${rows.length}</b></button>`;
    }).join('');
    return `<div class="instrument-distribution"><div class="instrument-donut" style="background:conic-gradient(${gradient})" role="img" aria-label="${totalLabel} ${total}">${center}</div><div class="instrument-distribution-legend">${legend}</div></div>`;
  }
  function table(rows,model) {
    if (!rows.length) return '<p class="instrument-empty">暂无符合条件的事项</p>';
    const statusClass = r => {
      const s = String(r.status || 'new').replaceAll('_', '-');
      return `status-pill status-${s}`;
    };
    const renderAlerts = r => {
      const pills = [];
      if (model.overdue(r)) pills.push('<span class="instrument-alert-pill is-danger">已逾期</span>');
      if (r.priority === 'P0') pills.push('<span class="instrument-alert-pill is-urgent">紧急</span>');
      if (!r.assignee_id) pills.push('<span class="instrument-alert-pill is-muted">未分配</span>');
      return pills.length ? `<span class="instrument-alert-group">${pills.join('')}</span>` : '—';
    };
    const caseTable = rows[0].kind === 'test_case';
    const completedCases = caseTable && rows.every(row => row.status === 'execution_completed');
    const headings = caseTable ? '<th>优先级</th>' + (completedCases ? '<th>执行结果</th>' : '') : '<th>截止时间</th><th>提醒</th>';
    const results = {passed:'通过', failed:'失败'};
    const body = rows.map((r,i) => {
      const fields = caseTable
        ? `<td>${renderReviewPriority(r.priority, esc, '—')}</td>` + (completedCases ? `<td>${esc(results[r.execution_result] || r.execution_result || '—')}</td>` : '')
        : `<td class="${model.overdue(r)?'instrument-danger':''}">${esc(r.due_date?.slice(0,10)||'—')}</td><td>${renderAlerts(r)}</td>`;
      return `<tr><td><span class="instrument-kind-tag" data-kind="${esc(r.kind)}">${r.kind==='task'?'任务':r.kind==='bug'?'缺陷':'用例'}</span><span class="instrument-id-num">${esc(displayID(r))}</span></td><td><button type="button" data-open="${i}">${esc(r.title)}</button></td><td><span class="${esc(statusClass(r))}">${esc(r.statusLabel||names[r.status]||r.status)}</span></td>${fields}</tr>`;
    }).join('');
    return `<div class="instrument-table-wrap"><table><thead><tr><th>类型 / ID</th><th>标题</th><th>状态</th>${headings}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  function metricHeading(name, icon) {
    const label = esc(name);
    return `<span class="instrument-metric-top">
      <span class="instrument-metric-icon" aria-hidden="true">${icon}</span>
      <span class="instrument-metric-label" title="${label}">${label}</span>
    </span>`;
  }
  function releaseMetricRenderers(model) {
    const health = computeReleaseHealth(model);
    const closedBugs = model.bugs.filter(complete);
    const bugCloseRate = model.bugs.length ? Math.round((closedBugs.length / model.bugs.length) * 100) : 0;
    const passProgressTone = !health.completedCases.length ? '' : health.passRate >= 85 ? 'is-green' : 'is-amber';
    return {
      'bug-close-rate': title => `<div class="instrument-metric-card release-metric-card is-tone-teal">
        ${metricHeading(title || '缺陷关闭率', '<svg viewBox="0 0 24 24"><path d="M12 3.5 19.5 6.5v5.3c0 4.6-3.1 7.9-7.5 9.2-4.4-1.3-7.5-4.6-7.5-9.2V6.5Z"/><path d="m9 12.2 2.1 2.1 4.1-4.3"/></svg>')}
        <span class="release-metric-progress-wrap">
          <span class="release-metric-num-line"><strong>${model.bugs.length ? `${bugCloseRate}%` : '—'}</strong><small>${closedBugs.length} / ${model.bugs.length}</small></span>
          <span class="release-progress is-teal"><i style="width:${model.bugs.length ? bugCloseRate : 0}%"></i></span>
        </span>
      </div>`,
      'critical-bugs': title => `<div class="instrument-metric-card release-metric-card is-tone-red">
        ${metricHeading(title || '致命 / 严重缺陷', '<svg viewBox="0 0 24 24"><path d="M12 3.5 19.5 6.5v5.3c0 4.6-3.1 7.9-7.5 9.2-4.4-1.3-7.5-4.6-7.5-9.2V6.5Z"/><path d="M12 8.5v4M12 15.5v.2"/></svg>')}
        <span class="release-metric-num-line">
          <strong class="${health.openBlockers.length || health.openCriticals.length ? 'instrument-danger' : ''}">${health.openBlockers.length} / ${health.openCriticals.length}</strong>
        </span>
      </div>`,
      'task-completion': title => `<div class="instrument-metric-card release-metric-card is-tone-blue">
        ${metricHeading(title || '任务完成率', '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="m8.8 12.2 2.2 2.2 4.4-4.6"/></svg>')}
        <span class="release-metric-progress-wrap">
          <span class="release-metric-num-line"><strong>${health.taskRate === null ? '—' : `${health.taskRate}%`}</strong><small>${health.doneTasks} / ${health.totalTasks}</small></span>
          <span class="release-progress"><i style="width:${health.taskRate ?? 0}%"></i></span>
        </span>
      </div>`,
      'case-pass-rate': title => `<div class="instrument-metric-card release-metric-card is-tone-green">
        ${metricHeading(title || '用例通过率', '<svg viewBox="0 0 24 24"><path d="M9 4.5h6"/><path d="M10 4.5v5.2L5.4 17.8a1.5 1.5 0 0 0 1.3 2.2h10.6a1.5 1.5 0 0 0 1.3-2.2L14 9.7V4.5"/><path d="M8.5 14.5h7"/></svg>')}
        <span class="release-metric-progress-wrap">
          <span class="release-metric-num-line"><strong>${health.completedCases.length ? `${health.passRate}%` : '—'}</strong><small>${health.passedCases.length} / ${health.completedCases.length}</small></span>
          <span class="release-progress ${passProgressTone}"><i style="width:${health.completedCases.length ? health.passRate : 0}%"></i></span>
        </span>
      </div>`,
    };
  }
  function metricMeta(name) {
    if (name === '风险事项') return { tone: 'red', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.2 20.4 19H3.6Z"/><path d="M12 9.5v4.2M12 16.5v.2"/></svg>' };
    if (name === '未完成任务') return { tone: 'blue', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.4 2.4 4.8-5"/></svg>' };
    if (name === '未关闭缺陷') return { tone: 'amber', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8.5v4.2M12 15.6v.2"/></svg>' };
    return { tone: 'purple', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h4"/></svg>' };
  }
  function metricCard(name, count, danger, title) {
    const meta = metricMeta(name);
    return `<div class="instrument-metric-card is-tone-${meta.tone}">${metricHeading(title || name, meta.icon)}<strong class="${danger ? 'instrument-danger' : ''}">${count}</strong></div>`;
  }
  function optionsFor(id) {
    return chartSettings.get(id) || {start, end, distribution:'priority'};
  }
  function setOptions(button, values) {
    const id = button.closest('[data-card-id]')?.dataset.cardId;
    const slot = id && root.querySelector(`[data-card-id="${CSS.escape(id)}"]`);
    if (disposed || !slot || !currentModel) return;
    const previous = optionsFor(id);
    if (Object.entries(values).every(([key, value]) => previous[key] === value)) return;
    const options = {...previous, ...values};
    chartSettings.set(id, options);
    const chart = configurableChart(slot.dataset.cardType, options, currentModel);
    const head = slot.querySelector('.instrument-card-head');
    for (const control of head.querySelectorAll('[data-distribution-mode], [data-range]')) {
      const pressed = control.hasAttribute('data-range')
        ? rangeIsSelected(options, Number(control.dataset.range))
        : control.dataset.distributionMode === options.distribution;
      control.setAttribute('aria-pressed', String(pressed));
    }
    const dateLabel = head.querySelector('[data-range-picker] span');
    if (dateLabel) dateLabel.textContent = options.start + ' ~ ' + options.end;
    while (head.nextElementSibling) head.nextElementSibling.remove();
    head.insertAdjacentHTML('afterend', chart.plot);
    renderedBodies.set(id, card(chart.title, chart.plot, chart.controls));
  }
  function rangeIsSelected(range, days) {
    return range.end === chinaDay(new Date()) && range.start === chinaDay(new Date(Date.now() - (days - 1) * 86400000));
  }
  function trendControls(range) {
    const rangeButton = days => {
      const active = rangeIsSelected(range, days);
      return `<button type="button" data-range="${days}" aria-pressed="${active}">近${days}天</button>`;
    };
    return `<div class="instrument-range"><div class="mac-segmented-control" role="group" aria-label="快捷时间范围">${rangeButton(7)}${rangeButton(30)}</div><button class="ghost-button instrument-date-range-btn" type="button" data-range-picker aria-label="选择统计日期区间"><svg aria-hidden="true" viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M8 3v4M16 3v4M3.5 9.5h17"/></svg><span>${esc(range.start)} ~ ${esc(range.end)}</span></button></div>`;
  }
  function renderTrend(bugs, range, area) {
    // Only compute dated totals for visible charts once the history arrives.
    return trend({bugs, get days() { return defectTrendDays(bugs, data.activity_logs, range.start, range.end); }}, range.start, range.end, area);
  }
  function configurableChart(type, options, model) {
    if (type === 'bug-distribution') {
      const mode = options.distribution;
      const controls = `<div class="mac-segmented-control" role="group" aria-label="缺陷分布维度"><button type="button" data-distribution-mode="priority" aria-pressed="${mode==='priority'}">优先级</button><button type="button" data-distribution-mode="severity" aria-pressed="${mode==='severity'}">严重程度</button></div>`;
      return {title:'缺陷分布', controls, plot:distributionChart(groups(model.bugs, mode), mode, '缺陷总数')};
    }
    const area = type === 'bug-trend-area';
    return {title:area ? '缺陷趋势面积图' : '缺陷趋势', controls:trendControls(options), plot:renderTrend(model.bugs, options, area)};
  }
  function settlePendingHistory(failed = false) {
    for (const placeholder of root.querySelectorAll('[data-instrument-history-pending]')) {
      const slot = placeholder.closest('[data-card-id]');
      const range = optionsFor(slot.dataset.cardId);
      const markup = failed ? unavailableHistory : renderTrend(data.bugs, range, slot.dataset.cardType === 'bug-trend-area');
      placeholder.outerHTML = markup;
      const id = slot.dataset.cardId;
      renderedBodies.set(id, renderedBodies.get(id).replace(pendingHistory, () => markup));
    }
  }
  function renderPreview() {
    // The layout and project lists load independently. Only preview metrics
    // belonging to a confirmed layout, even when cached project data is ready.
    const cards = layout.hasPreview ? layout.cards : [];
    const metrics = cards.filter(item => previewNames.has(item.type));
    let markup = metrics.length ? gridMarkup(metrics, (type, id, card) =>
      metricCard(previewNames.get(type), previewCounts.get(type) ?? '—', false, card.title)
    ) : '<div class="instrument-metrics" data-instrument-preview aria-busy="true"></div>';
    if (layoutAccessDenied) markup = '<p class="instrument-empty" role="status">当前账号无法查看此项目的仪表台。</p>';
    else if (layout.hasPreview && !cards.length) markup = gridMarkup([], () => '');
    if (previewMarkup === markup) return;
    renderedLayout = undefined;
    renderedBodies.clear();
    renderedRiskMarkup = undefined;
    previewMarkup = markup;
    root.innerHTML = markup;
    editor.sync();
  }
  function render(forceLayout = false) {
    if (disposed || !root.isConnected || !data) return;
    if (!forceLayout && root.querySelector('.instrument-card-canvas.is-adjusting')) {
      renderAfterGesture = true;
      return;
    }
    renderAfterGesture = false;
    if (!layout.hasPreview) { renderPreview(); return; }
    previewMarkup = undefined;
    actions.clear();
    const today = chinaDay(new Date());
    const model = dashboardModel(data, start, end, today);
    currentModel = model;
    const byType = {};
    const metricRenderers = releaseMetricRenderers(model);
    const metricTypes = ['risk', 'open-tasks', 'open-bugs', 'pending-cases'];
    model.metrics.forEach(([name, rows], index) => {
      metricRenderers[metricTypes[index]] = title => metricCard(name, rows.length, rows === model.risks && rows.length > 0, title);
    });
    const content = new Map();
    for (const {id, type, title} of layout.cards) {
      if (Object.hasOwn(metricRenderers, type)) {
        content.set(id, metricRenderers[type](title));
        continue;
      }
      if (type === 'bug-trend' || type === 'bug-trend-area' || type === 'bug-distribution') {
        const chart = configurableChart(type, optionsFor(id), model);
        content.set(id, card(chart.title, chart.plot, chart.controls));
      } else if (type === 'task-progress') {
        byType[type] ??= card('任务进展', bars(model.taskProgress, 'vertical', 'task-status'));
      } else if (type === 'case-summary') {
        byType[type] ??= card('用例情况', bars(model.caseGroups, 'horizontal', 'case-status'));
      } else if (type === 'task-status-pie') {
        byType[type] ??= card('任务状态占比', distributionChart(model.taskProgress, 'task-status', '任务总数', true));
      } else if (type === 'task-priority-bars' && !byType[type]) {
        const priorities = groups(model.tasks, 'priority').sort(([a], [b]) => a.localeCompare(b));
        byType[type] = card('任务优先级分布', bars(priorities.map(([key, rows]) => [names[key] || key, rows]), 'horizontal', 'task-priority'));
      } else if (type === 'case-execution-columns') {
        const results = model.caseGroups.filter(([label]) => ['待执行','通过','失败'].includes(label));
        byType[type] ??= card('用例执行结果', bars(results, 'vertical', 'case-status'));
      }
    }
    const hasRiskTable = layout.cards.some(item => item.type === 'risk-table');
    if (!hasRiskTable) {
      riskPage = 1;
      riskPageRows = [];
    }
    const riskMarkup = hasRiskTable ? renderRiskCard(model) : '';
    byType['risk-table'] = riskMarkup;
    const layoutKey = JSON.stringify(layout.cards);
    for (const {type, id} of layout.cards) {
      if (!content.has(id)) content.set(id, byType[type]);
    }
    drilldown.sync([...actions.values()]);
    if (layoutKey === renderedLayout && today === renderedDay && layout.cards.every(
      ({type, id}) => type === 'risk-table' || content.get(id) === renderedBodies.get(id)
    )) {
      if (riskMarkup !== renderedRiskMarkup) updateRiskCards(riskMarkup);
      return;
    }
    root.innerHTML = gridMarkup(layout.cards, (_type, id) => content.get(id));
    renderedLayout = layoutKey;
    renderedBodies = content;
    renderedRiskMarkup = riskMarkup;
    renderedDay = today;
    editor.sync();
    editor.syncAutoHeight(riskPageRows.length);
    syncDetailsHeaderOffset();
  }
  function handleCardAction(event) {
    if (event.defaultPrevented) return;
    const button = event.target.closest('button');
    if (!button || !root.contains(button) || !data) return;
    if (button.hasAttribute('data-drill')) {
      drilldown.open(actions.get(button.dataset.drill), button);
    } else if (button.hasAttribute('data-details-prev') || button.hasAttribute('data-details-next')) {
      if (button.disabled) return;
      riskPage += button.hasAttribute('data-details-next') ? 1 : -1;
      updateRiskCards(renderRiskCard(currentModel));
    } else if (button.hasAttribute('data-open')) {
      const item = riskPageRows[Number(button.dataset.open)];
      if (item) openItem(item);
    } else if (button.hasAttribute('data-distribution-mode')) {
      setOptions(button, {distribution:button.dataset.distributionMode});
    } else if (button.hasAttribute('data-range')) {
      setOptions(button, {end:chinaDay(new Date()), start:chinaDay(new Date(Date.now() - (Number(button.dataset.range) - 1) * 86400000))});
    } else if (button.hasAttribute('data-range-picker')) {
      const {start, end} = optionsFor(button.closest('[data-card-id]').dataset.cardId);
      datePanel?.open({
        anchor:button, mode:'filter', value:{startDate:start, endDate:end},
        onSave(saved) {
          const nextStart = String(saved?.startDate || '').slice(0, 10);
          const nextEnd = String(saved?.endDate || '').slice(0, 10);
          if (!nextStart || !nextEnd) return;
          if (nextStart > nextEnd || (Date.parse(nextEnd) - Date.parse(nextStart)) / 86400000 > 365) {
            throw new Error('请选择先后顺序正确、跨度不超过366天的日期');
          }
          setOptions(button, {start:nextStart, end:nextEnd});
        },
      });
    }
  }
  root.addEventListener('click', handleCardAction);
  const trendEvents = new AbortController();
  function showTrendDay(day) {
    const tip = day.ownerSVGElement.querySelector('.instrument-trend-tooltip');
    const text = tip.querySelector('text');
    text.textContent = day.getAttribute('aria-label');
    tip.setAttribute('aria-hidden', 'false');
    const width = Math.ceil(text.getComputedTextLength()) + 20;
    tip.querySelector('rect').setAttribute('width', width);
    tip.setAttribute('transform', `translate(${Math.max(2, Math.min(648 - width, Number(day.dataset.x) - width / 2))} 1)`);
  }
  function updateTrendTip(event) {
    const day = event.target.closest('.instrument-trend-day');
    if (!day) return;
    if (event.type === 'pointerover' || event.type === 'focusin') {
      showTrendDay(day);
    } else {
      const svg = day.ownerSVGElement;
      const active = svg.querySelector('.instrument-trend-day:hover, .instrument-trend-day:focus-visible');
      if (active && active !== day) showTrendDay(active);
      else svg.querySelector('.instrument-trend-tooltip').setAttribute('aria-hidden', 'true');
    }
  }
  for (const name of ['pointerover', 'pointerout', 'focusin', 'focusout']) {
    root.addEventListener(name, updateTrendTip, {signal:trendEvents.signal});
  }
  root.addEventListener('keydown', event => {
    const day = event.target.closest('.instrument-trend-day');
    if (!day) return;
    if (event.key === 'Escape') {
      day.ownerSVGElement.querySelector('.instrument-trend-tooltip').setAttribute('aria-hidden', 'true');
      return;
    }
    const directions = {ArrowLeft:-1, ArrowRight:1, Home:-Infinity, End:Infinity};
    if (!Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    const days = Array.from(day.ownerSVGElement.querySelectorAll('.instrument-trend-day'));
    const next = days[Math.max(0, Math.min(days.length - 1, days.indexOf(day) + directions[event.key]))];
    day.ownerSVGElement.querySelector('[tabindex="0"]').setAttribute('tabindex', '-1');
    next.setAttribute('tabindex', '0');
    next.focus({preventScroll:true});
  }, {signal:trendEvents.signal});
  function showLoadError(error) {
    if ([401, 403, 404].includes(error.status)) {
      data = null;
      renderedLayout = undefined;
      renderedBodies.clear();
      renderedRiskMarkup = undefined;
      currentModel = null;
      resetDetails(false);
      actions.clear();
      editor.sync();
      onUnauthorized();
    }
    if (data && !Array.isArray(data.activity_logs)) {
      historyFailed = true;
      settlePendingHistory(true);
    }
    if (data) {
      root.insertAdjacentHTML('afterbegin', '<p data-refresh-error role="alert">数据更新失败，当前显示上次数据。 <button class="ghost-button" type="button" data-instrument-retry>重试</button></p>');
      root.querySelector('[data-instrument-retry]').onclick = load;
    } else {
      root.innerHTML = `<p role="alert">加载失败：${esc(error.message)}</p><button class="ghost-button" type="button">重试</button>`;
      root.querySelector('button').onclick = load;
    }
  }
  async function load(queueIfBusy = true) {
    if (disposed) return;
    if (loading) {
      if (queueIfBusy) refreshPending = true;
      return;
    }
    refreshPending=false;
    if(!projectID){root.innerHTML='<p class="instrument-empty">请先选择项目</p>';return;}
    loading=true;
    root.querySelector('[data-refresh-error]')?.remove();
    if (!data) {
      previewCounts.clear();
      previewMarkup = undefined;
      renderPreview();
    }
    root.setAttribute('aria-busy','true');
    let reading = true;
    let previewFrame = 0;
    const version = ++loadVersion;
    let accessError;
    try {
      const paths = ['tasks','bugs','test-cases','task-groups','bug-groups','activity-logs'];
      const coreFields = ['tasks', 'bugs', 'test_cases', 'task_groups', 'bug_groups'];
      // Use only confirmed lists from this session on the first paint. A retry
      // after an authorization failure must start without any of those rows.
      const seed = recentLists;
      recentLists = {};
      const firstLoad = !data;
      const next = {};
      let coreReads = 0;
      const counted = {};
      function previewCount(type, rows, matches) {
        if (!rows || counted[type] === rows) return;
        counted[type] = rows;
        previewCounts.set(type, rows.reduce((count, row) => count + Number(matches(row)), 0));
      }
      function updatePreview() {
        previewFrame = 0;
        if (disposed || !reading || !firstLoad || data === next) return;
        const available = {...seed, ...next};
        if (coreReads === coreFields.length || (!data && coreFields.every(field => Array.isArray(available[field])))) {
          data = coreReads === coreFields.length ? next : available;
          historyFailed = false;
          render();
          return;
        }
        if (data) return;
        previewCount('open-tasks', available.tasks, row => !completedStatus('task', row.status));
        previewCount('open-bugs', available.bugs, row => !completedStatus('bug', row.status));
        previewCount('pending-cases', available.test_cases, row => row.status === 'pending_review');
        renderPreview();
      }
      if (firstLoad && Object.keys(seed).length) updatePreview();
      await Promise.all(paths.map(async path => {
        const projection = path.endsWith('-groups') ? '' : '?view=instrument';
        const response = await api(`/api/v1/projects/${projectID}/${path}${projection}`, {cache:'no-store', sharePending:true}).catch(error => {
          if (!disposed && version === loadVersion && !accessError && [401, 403, 404].includes(error.status)) {
            accessError = error;
            // A faster transient failure may already have shown saved rows.
            if (!reading) showLoadError(error);
          }
          throw error;
        });
        if (disposed || !reading) return;
        const field = path.replaceAll('-', '_');
        next[field] = Array.isArray(response?.[field]) ? response[field] : [];
        if (path !== 'activity-logs') coreReads++;
        if (firstLoad && !previewFrame) previewFrame = requestAnimationFrame(updatePreview);
      }));
      if (disposed) return;
      // If the last core list and history arrived in the same frame, reconcile
      // the seeded overview before filling its trend, preserving live controls.
      if (data && data !== next && !Array.isArray(data.activity_logs)) {
        data = Object.fromEntries(coreFields.map(field => [field, next[field]]));
        render();
      }
      const pending = root.querySelector('[data-instrument-history-pending]');
      data = next;
      historyFailed = false;
      if (pending && renderedDay === chinaDay(new Date())) {
        // All controls already use these rows. Replacing only the trend preserves
        // their focus, the date picker anchor and the open detail panel.
        settlePendingHistory();
      } else {
        render();
      }
      onData(data);
    }
    catch(error){if(!disposed) showLoadError(accessError || error);}
    finally {reading=false;cancelAnimationFrame(previewFrame);loading=false;if(!disposed){root.removeAttribute('aria-busy');if(refreshPending)void load();}}
  }
  if (projectID) void layout.refresh();
  if (data && projectID) render();
  load();
  const dispose=()=>{
    disposed=true;
    resetDetails(false);
    layout.dispose();
    editor.dispose();
    trendEvents.abort();
    datePanel?.close?.({restore:false});
    root.removeEventListener('click', handleCardAction);
    if (layoutRetry) { layoutRetry.onclick = null; layoutRetry.hidden = true; }
  };
  dispose.closeDetails=() => resetDetails();
  dispose.refresh=(resetRiskView = false)=>{
    if (projectID) void layout.refresh();
    if (resetRiskView) resetDetails();
    // Multiple visits during the same read can use its result. A manual or
    // scheduled refresh requested in flight still gets a following read.
    return load(!resetRiskView);
  };
  return dispose;
}
