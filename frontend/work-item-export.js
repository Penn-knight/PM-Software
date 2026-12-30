import { loadLibrary } from './attachment-document-preview.js?v=20261125-native';

const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1f]/g;
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function sanitizeExportFilename(name, fallback = '导出') {
  const cleaned = String(name || '')
    .trim()
    .replace(INVALID_FILENAME_CHARS, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return cleaned || fallback;
}

export function neutralizeSheetCell(value) {
  if (value == null) return '';
  const str = String(value);
  return FORMULA_PREFIX.test(str) ? `'${str}` : str;
}

export function stripExportHTML(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (!/[<&]/.test(raw)) return raw.replace(/\r\n?/g, '\n');
  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

function escapeCSVCell(value) {
  const guarded = neutralizeSheetCell(value);
  if (/[",\r\n]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

export function sheetToCSV(rows) {
  const lines = (Array.isArray(rows) ? rows : []).map(row =>
    (Array.isArray(row) ? row : []).map(escapeCSVCell).join(',')
  );
  return '\ufeff' + lines.join('\r\n');
}

function cleanDash(value) {
  const str = String(value ?? '').trim();
  return !str || str === '-' || str === '-空-' || str === '—' ? '' : str;
}

export function buildTaskExportSheet(tasks, helpers = {}) {
  const {
    statusLabel = task => task?.status || '',
    priorityLabel = task => task?.priority || '',
    userLabel = () => '',
    listLabel = () => '',
    dateLabel = value => (value ? String(value).slice(0, 10) : ''),
    subtaskProgress = () => '',
    customFields = [],
    formatCustomField = () => '',
  } = helpers;

  const extraFields = Array.isArray(customFields) ? customFields : [];
  const headers = [
    'ID', '标题', '状态', '优先级', '负责人',
    '开始时间', '截止时间', '子任务进度', '所属清单', '创建人',
    '创建时间', '更新时间', '描述',
    ...extraFields.map(field => String(field.title || field.label || field.id || '')),
  ];
  const widths = [
    12, 36, 12, 10, 14,
    14, 14, 14, 18, 14,
    14, 14, 42,
    ...extraFields.map(() => 18),
  ];

  const rows = [headers.map(neutralizeSheetCell)];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const base = [
      task?.id ?? '',
      task?.title ?? '',
      cleanDash(statusLabel(task)),
      cleanDash(priorityLabel(task)),
      task?.assignee_id ? cleanDash(userLabel(task.assignee_id)) : '',
      cleanDash(dateLabel(task?.start_date)),
      cleanDash(dateLabel(task?.due_date)),
      cleanDash(subtaskProgress(task)),
      cleanDash(listLabel(task)),
      task?.created_by ? cleanDash(userLabel(task.created_by)) : '',
      cleanDash(dateLabel(task?.created_at)),
      cleanDash(dateLabel(task?.updated_at)),
      stripExportHTML(task?.description),
    ];
    for (const field of extraFields) {
      base.push(cleanDash(formatCustomField(task, field)));
    }
    rows.push(base.map(neutralizeSheetCell));
  }

  return {
    sheetName: '全部任务',
    headers,
    rows,
    cols: widths.map(wch => ({ wch })),
  };
}

export function buildBugExportSheet(bugs, helpers = {}) {
  const {
    displayID = bug => bug?.bug_code || (Number(bug?.id) > 0 ? String(99999 + Number(bug.id)) : ''),
    typeLabel = bug => bug?.type || '',
    statusLabel = bug => bug?.status || '',
    severityLabel = bug => bug?.severity || '',
    priorityLabel = bug => bug?.priority || '',
    platformsLabel = bug => (Array.isArray(bug?.platforms) && bug.platforms.length ? bug.platforms.join('/') : ''),
    versionLabel = () => '',
    userLabel = () => '',
    listLabel = () => '',
    dateLabel = value => (value ? String(value).slice(0, 10) : ''),
    customFields = [],
    formatCustomField = () => '',
  } = helpers;

  const extraFields = Array.isArray(customFields) ? customFields : [];
  const headers = [
    'ID', '类型', '缺陷名称', '状态', '严重程度', '是否必现', '优先级',
    '平台', '版本', '负责人', '创建人', '开始时间', '截止时间', '所属清单', '描述',
    ...extraFields.map(field => String(field.title || field.label || field.id || '')),
  ];
  const widths = [
    12, 12, 40, 12, 12, 10, 10,
    18, 14, 14, 14, 14, 14, 18, 42,
    ...extraFields.map(() => 18),
  ];

  const rows = [headers.map(neutralizeSheetCell)];
  for (const bug of Array.isArray(bugs) ? bugs : []) {
    const base = [
      displayID(bug),
      cleanDash(typeLabel(bug)),
      bug?.title ?? '',
      cleanDash(statusLabel(bug)),
      cleanDash(severityLabel(bug)),
      bug?.is_reproducible === true ? '是' : '否',
      cleanDash(priorityLabel(bug)),
      cleanDash(platformsLabel(bug)),
      cleanDash(versionLabel(bug)),
      bug?.assignee_id ? cleanDash(userLabel(bug.assignee_id)) : '',
      bug?.created_by ? cleanDash(userLabel(bug.created_by)) : '',
      cleanDash(dateLabel(bug?.start_date)),
      cleanDash(dateLabel(bug?.due_date)),
      cleanDash(listLabel(bug)),
      stripExportHTML(bug?.description),
    ];
    for (const field of extraFields) {
      base.push(cleanDash(formatCustomField(bug, field)));
    }
    rows.push(base.map(neutralizeSheetCell));
  }

  return {
    sheetName: '全部缺陷',
    headers,
    rows,
    cols: widths.map(wch => ({ wch })),
  };
}

export async function exportWorkItemsWorkbook({
  kind,
  projectName = '',
  items = [],
  helpers = {},
  loadXLSX = () => loadLibrary('XLSX', '/vendor/xlsx.full.min.js'),
  downloadBlob,
  today = new Date().toISOString().slice(0, 10),
}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { count: 0, format: '', filename: '' };

  const sheetData = kind === 'task'
    ? buildTaskExportSheet(list, helpers)
    : buildBugExportSheet(list, helpers);
  const prefix = kind === 'task' ? '全部任务' : '全部缺陷';
  const safeProject = sanitizeExportFilename(projectName, '');
  const stem = [prefix, safeProject, today].filter(Boolean).join('-');

  try {
    const XLSX = await loadXLSX();
    if (XLSX?.utils?.book_new && XLSX?.utils?.aoa_to_sheet && typeof XLSX?.writeFile === 'function') {
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet(sheetData.rows);
      sheet['!cols'] = sheetData.cols;
      XLSX.utils.book_append_sheet(workbook, sheet, sheetData.sheetName);
      const filename = `${stem}.xlsx`;
      XLSX.writeFile(workbook, filename);
      return { count: list.length, format: 'xlsx', filename };
    }
  } catch {
    // Fall back to UTF-8 BOM CSV if SheetJS is unavailable.
  }

  const csv = sheetToCSV(sheetData.rows);
  const filename = `${stem}.csv`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  if (typeof downloadBlob === 'function') {
    await downloadBlob(blob, filename);
  } else if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { count: list.length, format: 'csv', filename };
}
