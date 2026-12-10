// Preset work-item templates for Defect & Task creation + RFC-4180 Task CSV Export/Import

export const BUG_TEMPLATES = Object.freeze([
  {
    id: 'crash',
    label: '崩溃闪退',
    type: '功能',
    severity: 'blocker',
    priority: 'P0',
    reproducible: 'true',
    titlePrefix: '[崩溃] ',
    html: '<p><strong>复现环境：</strong>设备型号 / 系统版本 / 客户端版本</p><p><strong>前置条件：</strong></p><ol><li>进入对应功能模块</li></ol><p><strong>复现步骤：</strong></p><ol><li>执行关键操作</li><li>观察客户端表现</li></ol><p><strong>预期结果：</strong>功能正常响应，无闪退或卡死</p><p><strong>实际结果：</strong>程序异常崩溃退出（请附堆栈日志/录屏）</p>',
  },
  {
    id: 'api',
    label: '接口异常',
    type: '接口',
    severity: 'critical',
    priority: 'P1',
    reproducible: 'true',
    titlePrefix: '[接口] ',
    html: '<p><strong>接口地址：</strong>METHOD /api/v1/...</p><p><strong>请求参数：</strong></p><p><strong>返回状态码与响应体：</strong></p><p><strong>预期返回：</strong></p><p><strong>影响范围：</strong></p>',
  },
  {
    id: 'ui',
    label: 'UI / 交互问题',
    type: '界面',
    severity: 'minor',
    priority: 'P2',
    reproducible: 'true',
    titlePrefix: '[UI] ',
    html: '<p><strong>页面路径：</strong></p><p><strong>分辨率 / 浏览器：</strong></p><p><strong>问题描述：</strong>布局错位 / 文案截断 / 交互反馈缺失</p><p><strong>期望效果：</strong>与设计规范保持一致（请附对比截图）</p>',
  },
]);

export const TASK_TEMPLATES = Object.freeze([
  {
    id: 'feature',
    label: '功能开发',
    priority: 'P1',
    titlePrefix: '[需求] ',
    description: '【业务目标】\n\n【功能范围】\n1. \n2. \n\n【验收标准】\n- ',
  },
  {
    id: 'release',
    label: '发版 Checklist',
    priority: 'P0',
    titlePrefix: '[发版] ',
    description: '【发布版本】\n\n【上线检查项】\n- [ ] 核心回归用例 100% 通过\n- [ ] 致命 / 严重缺陷已清零\n- [ ] 数据库变更与回滚脚本确认\n- [ ] 监控告警与灰度验证通过',
  },
  {
    id: 'troubleshoot',
    label: '问题排查',
    priority: 'P1',
    titlePrefix: '[排查] ',
    description: '【现象描述】\n\n【影响范围】\n\n【初步定位与日志】\n\n【根因与修复计划】',
  },
]);

function escapeCSVCell(value) {
  const str = String(value ?? '');
  const guarded = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

export function tasksToCSV(tasks, { statusLabel = v => v, priorityLabel = v => v, userLabel = () => '' } = {}) {
  const headers = ['ID', '任务标题', '状态', '优先级', '负责人', '创建人', '开始时间', '截止时间', '描述'];
  const rows = (Array.isArray(tasks) ? tasks : []).map(task => [
    task.id ?? '',
    task.title ?? '',
    statusLabel(task.status),
    priorityLabel(task.priority || 'P2'),
    task.assignee_id ? userLabel(task.assignee_id) : '',
    task.created_by ? userLabel(task.created_by) : '',
    task.start_date ? String(task.start_date).slice(0, 10) : '',
    task.due_date ? String(task.due_date).slice(0, 10) : '',
    String(task.description ?? '').replace(/\r?\n/g, ' '),
  ].map(escapeCSVCell).join(','));
  return '\ufeff' + [headers.map(escapeCSVCell).join(','), ...rows].join('\r\n');
}

function parseCSVRows(text) {
  const clean = String(text || '').replace(/^\ufeff/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell); cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(v => v.trim() !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some(v => v.trim() !== '')) rows.push(row);
  return rows;
}

const PRIORITY_ALIASES = Object.freeze({
  p0: 'P0', 紧急: 'P0',
  p1: 'P1', 高: 'P1',
  p2: 'P2', 中: 'P2',
  p3: 'P3', 低: 'P3',
  p4: 'P4', 最低: 'P4',
});

export function parseTasksCSV(text) {
  const rows = parseCSVRows(text);
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => h.trim().toLowerCase());
  const idx = (...names) => headers.findIndex(h => names.includes(h));
  const titleIdx = idx('任务标题', '标题', 'title');
  if (titleIdx < 0) throw new Error('CSV 缺少“任务标题”或“标题”列');
  const priorityIdx = idx('优先级', 'priority');
  const startIdx = idx('开始时间', 'start_date');
  const dueIdx = idx('截止时间', 'due_date');
  const descIdx = idx('描述', 'description');

  return rows.slice(1).map(cols => {
    const title = String(cols[titleIdx] || '').trim().replace(/^'/, '');
    if (!title) return null;
    const rawPrio = priorityIdx >= 0 ? String(cols[priorityIdx] || '').trim().toLowerCase() : '';
    const priority = PRIORITY_ALIASES[rawPrio] || 'P2';
    const start_date = startIdx >= 0 ? String(cols[startIdx] || '').trim().slice(0, 10) : '';
    const due_date = dueIdx >= 0 ? String(cols[dueIdx] || '').trim().slice(0, 10) : '';
    const description = descIdx >= 0 ? String(cols[descIdx] || '').trim() : '';
    return {
      title: title.slice(0, 255),
      priority,
      ...( /^\d{4}-\d{2}-\d{2}$/.test(start_date) ? { start_date } : {} ),
      ...( /^\d{4}-\d{2}-\d{2}$/.test(due_date) ? { due_date } : {} ),
      ...( description ? { description } : {} ),
    };
  }).filter(Boolean);
}
