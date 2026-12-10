// XLSX is converted locally to the existing CSV contract. Server-side permission
// and case validation remain the authority for both upload formats.
let spreadsheetLibrary;
let mammothLibrary;
const MAX_SOURCE_FILE_BYTES = 15 * 1024 * 1024;
const MAX_SOURCE_CONTENT_CHARS = 60000;
const GENERATION_SOURCE_EXTENSIONS = /\.(xlsx|xls|csv|docx|doc|pdf|md|txt)$/i;
const headerAliases = new Map([
  ['标题', 'title'], ['用例标题', 'title'], ['用例名称', 'title'], ['测试点', 'title'],
  ['前提条件', 'precondition'], ['前置条件', 'precondition'],
  ['测试步骤', 'step_1_action'], ['操作步骤', 'step_1_action'],
  ['预期结果', 'step_1_expected'], ['期望结果', 'step_1_expected'],
  ['模块', 'module_name'], ['module', 'module_name'],
  ['等级', 'priority'], ['优先级', 'priority'], ['用例类型', 'case_type'],
]);
const requiredHeaders = ['title', 'step_1_action', 'step_1_expected'];
const normalizeHeader = value => {
  const text = String(value ?? '').replace(/^\ufeff/, '').trim().toLowerCase();
  return headerAliases.get(text) || text;
};

function normalizeWorksheet(XLSX, sheet, range) {
  const valueAt = (row, column) => sheet[XLSX.utils.encode_cell({ r: row, c: column })]?.v ?? '';
  let headerRow = -1, headers;
  // A workbook may start with a report title or instructions above its table.
  for (let row = 0; row <= Math.min(range.e.r, 49); row++) {
    const candidate = Array.from({ length: range.e.c + 1 }, (_, col) => normalizeHeader(valueAt(row, col)));
    if (requiredHeaders.every(header => candidate.includes(header))) {
      headerRow = row;
      headers = candidate;
      break;
    }
  }
  if (headerRow < 0) throw new Error('未找到用例表头：请包含“标题、测试步骤、预期结果”，或 title、step_1_action、step_1_expected');
  if (range.e.r - headerRow > 10000) throw new Error('工作表最多支持 10000 条用例，请拆分后导入');
  const columns = headers.map((header, column) => ({ header, column }))
    .filter(({ header }) => /^(module_name|title|precondition|priority|case_type|step_\d+_(action|expected))$/.test(header));
  if (new Set(columns.map(item => item.header)).size !== columns.length) throw new Error('用例表头存在重复字段，请检查标题、步骤等列');
  // Expand only actual vertical merges, never fill arbitrary empty cells from
  // the previous case. A merged title can describe several independent cases.
  const mergedValues = new Map();
  for (const merge of sheet['!merges'] || []) {
    if (merge.s.r <= headerRow || merge.s.c !== merge.e.c || !columns.some(item => item.column === merge.s.c)) continue;
    for (let row = merge.s.r + 1; row <= Math.min(merge.e.r, range.e.r); row++) {
      mergedValues.set(`${row}:${merge.s.c}`, valueAt(merge.s.r, merge.s.c));
    }
  }
  const rows = [columns.map(item => item.header)];
  for (let row = headerRow + 1; row <= range.e.r; row++) {
    if (!columns.some(({ column }) => String(valueAt(row, column)).trim())) continue;
    const values = columns.map(({ column }) => mergedValues.get(`${row}:${column}`) ?? valueAt(row, column));
    for (const header of requiredHeaders) {
      if (!String(values[columns.findIndex(item => item.header === header)]).trim()) {
        throw new Error(`第 ${row + 1} 行缺少${{ title: '标题', step_1_action: '测试步骤', step_1_expected: '预期结果' }[header]}，请补充后导入`);
      }
    }
    rows.push(values);
  }
  if (rows.length === 1) throw new Error('第一个工作表没有可导入的数据');
  return XLSX.utils.aoa_to_sheet(rows);
}
async function loadSpreadsheetLibrary() {
  if (globalThis.XLSX) return globalThis.XLSX;
  spreadsheetLibrary ||= import('./vendor/xlsx.full.min.js').then(() => {
    if (!globalThis.XLSX) throw new Error('Excel 组件加载失败，请重试');
    return globalThis.XLSX;
  }).catch(error => { spreadsheetLibrary = null; throw error; });
  return spreadsheetLibrary;
}

async function readFirstWorksheet(file) {
  if (file.size > 10 * 1024 * 1024) throw new Error('文件不能超过 10MB');
  const XLSX = await loadSpreadsheetLibrary();
  const csv = /\.csv$/i.test(file.name);
  const data = csv ? await file.text() : new Uint8Array(await file.arrayBuffer());
  // SheetJS also accepts plain text; do not silently treat renamed CSV as XLSX.
  if (!csv && (data[0] !== 0x50 || data[1] !== 0x4b || data[2] !== 3 || data[3] !== 4)) throw new Error('文件不是有效的 XLSX 工作簿');
  let workbook;
  try {
    workbook = XLSX.read(data, { type: csv ? 'string' : 'array', raw: true, sheets: 0, sheetRows: 10051 });
  } catch {
    throw new Error(`无法读取 ${csv ? 'CSV' : 'XLSX'} 文件，请确认文件未损坏且未加密`);
  }
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.['!ref']) throw new Error('第一个工作表为空，请填写用例表头和数据');
  const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
  if (range.e.r > 10049 || range.e.c > 255) throw new Error('工作表最多支持 10000 条用例、256 列，请缩小数据范围');
  return { XLSX, sheet, range };
}

export async function readGenerationModules(file) {
  if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error('读取模块需要 CSV 或 XLSX 文件');
  const { XLSX, sheet, range } = await readFirstWorksheet(file);
  const cell = (r, c) => String(sheet[XLSX.utils.encode_cell({ r, c })]?.v ?? '').trim();
  for (let row = range.s.r; row <= Math.min(range.e.r, 49); row++) {
    for (let col = range.s.c; col <= range.e.c; col++) {
      if (normalizeHeader(cell(row, col)) !== 'module_name') continue;
      // A vertically merged module has its name in the first cell of the merge.
      const names = new Set();
      for (let r = row + 1; r <= range.e.r; r++) {
        const name = cell(r, col);
        if (name) names.add(name);
      }
      if (!names.size) throw new Error('表格的“模块”列为空，请填写模块名称');
      return [...names];
    }
  }
  throw new Error('在第一个工作表中未找到“模块”列，请检查表头');
}

async function loadMammothLibrary() {
  if (globalThis.mammoth) return globalThis.mammoth;
  mammothLibrary ||= import('./vendor/mammoth.browser.js').then(() => {
    if (!globalThis.mammoth) throw new Error('Word 文档解析组件加载失败，请重试');
    return globalThis.mammoth;
  }).catch(error => { mammothLibrary = null; throw error; });
  return mammothLibrary;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function truncateSourceText(text) {
  const normalized = String(text || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (normalized.length <= MAX_SOURCE_CONTENT_CHARS) return normalized;
  return `${normalized.slice(0, MAX_SOURCE_CONTENT_CHARS)}\n\n[注：文档内容较长，已截取前 ${MAX_SOURCE_CONTENT_CHARS} 字符供模型解析]`;
}

function htmlToStructuredMarkdown(html) {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines = [];
  const cleanCell = text => String(text || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
  function walk(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      const t = node.textContent.trim();
      if (t) lines.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      if (text) lines.push(`${'#'.repeat(Number(tag[1]))} ${text}`);
      return;
    }
    if (tag === 'table') {
      const rows = [...node.querySelectorAll('tr')].map(tr =>
        [...tr.children].filter(el => el.tagName === 'TH' || el.tagName === 'TD').map(el => cleanCell(el.textContent))
      ).filter(r => r.some(Boolean));
      if (rows.length) {
        const colCount = Math.max(...rows.map(r => r.length));
        const padRow = r => `| ${Array.from({ length: colCount }, (_, i) => r[i] || '').join(' | ')} |`;
        lines.push(padRow(rows[0]));
        lines.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`);
        for (const r of rows.slice(1)) lines.push(padRow(r));
      }
      return;
    }
    if (tag === 'li') {
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      if (text) lines.push(`- ${text}`);
      return;
    }
    if (tag === 'p' || tag === 'blockquote' || tag === 'pre') {
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      if (text) lines.push(text);
      return;
    }
    for (const child of node.childNodes) walk(child);
  }
  walk(doc.body);
  return lines.join('\n');
}

function extractModulesFromSheet(XLSX, sheet, range) {
  const cell = (r, c) => String(sheet[XLSX.utils.encode_cell({ r, c })]?.v ?? '').trim();
  for (let row = range.s.r; row <= Math.min(range.e.r, 49); row++) {
    for (let col = range.s.c; col <= range.e.c; col++) {
      if (normalizeHeader(cell(row, col)) !== 'module_name') continue;
      const names = new Set();
      for (let r = row + 1; r <= range.e.r; r++) {
        const name = cell(r, col);
        if (name) names.add(name);
      }
      return [...names];
    }
  }
  return [];
}

function formatWorkbookAsText(XLSX, workbook) {
  const sections = [];
  let charBudget = MAX_SOURCE_CONTENT_CHARS;
  for (const sheetName of workbook.SheetNames.slice(0, 20)) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet?.['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
    const maxRow = Math.min(range.e.r, range.s.r + 1500);
    const maxCol = Math.min(range.e.c, range.s.c + 60);
    const rows = [];
    for (let r = range.s.r; r <= maxRow; r++) {
      const values = [];
      let hasData = false;
      for (let c = range.s.c; c <= maxCol; c++) {
        const raw = sheet[XLSX.utils.encode_cell({ r, c })]?.v;
        const text = raw == null ? '' : String(raw).replace(/\s+/g, ' ').trim();
        if (text) hasData = true;
        values.push(text);
      }
      if (hasData) rows.push(values.join('\t'));
    }
    if (!rows.length) continue;
    const block = `【工作表：${sheetName}】\n${rows.join('\n')}`;
    if (block.length > charBudget) {
      sections.push(block.slice(0, Math.max(0, charBudget)));
      break;
    }
    sections.push(block);
    charBudget -= block.length + 2;
  }
  return truncateSourceText(sections.join('\n\n'));
}

export async function readGenerationSource(file) {
  if (!file || !file.name) return { fileName: '', modules: [], content: '', base64: '' };
  if (!GENERATION_SOURCE_EXTENSIONS.test(file.name)) {
    throw new Error('仅支持上传表格（.xlsx/.xls/.csv）或文档（.docx/.doc/.pdf/.md/.txt）');
  }
  if (file.size > MAX_SOURCE_FILE_BYTES) {
    throw new Error('上传文件不能超过 15MB');
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.txt')) {
    const content = truncateSourceText(await file.text());
    if (!content) throw new Error('文档内容为空，请补充内容后重新上传');
    return { fileName: file.name, modules: [], content, base64: '' };
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    const XLSX = await loadSpreadsheetLibrary();
    const isCsv = lower.endsWith('.csv');
    const data = isCsv ? await file.text() : new Uint8Array(await file.arrayBuffer());
    if (lower.endsWith('.xlsx') && (data[0] !== 0x50 || data[1] !== 0x4b || data[2] !== 3 || data[3] !== 4)) {
      throw new Error('文件不是有效的 XLSX 工作簿');
    }
    let workbook;
    try {
      workbook = XLSX.read(data, { type: isCsv ? 'string' : 'array', raw: true, sheetRows: 2000 });
    } catch {
      throw new Error(`无法读取 ${file.name}，请确认表格未损坏且未加密`);
    }
    const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
    const modules = firstSheet?.['!ref']
      ? extractModulesFromSheet(XLSX, firstSheet, XLSX.utils.decode_range(firstSheet['!fullref'] || firstSheet['!ref']))
      : [];
    const content = formatWorkbookAsText(XLSX, workbook);
    if (!modules.length && !content) {
      throw new Error('表格内容为空，请填写数据后重新上传');
    }
    return { fileName: file.name, modules, content, base64: '' };
  }
  if (lower.endsWith('.docx')) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) {
      throw new Error('文件不是有效的 DOCX 文档');
    }
    try {
      const mammoth = await loadMammothLibrary();
      const converted = await mammoth.convertToHtml({ arrayBuffer: buffer });
      let text = htmlToStructuredMarkdown(converted?.value || '');
      if (!text) {
        const raw = await mammoth.extractRawText({ arrayBuffer: buffer });
        text = raw?.value || '';
      }
      const content = truncateSourceText(text);
      if (content) return { fileName: file.name, modules: [], content, base64: '' };
    } catch {
      // Fall back to server-side DOCX extraction if browser mammoth is unavailable.
    }
    return { fileName: file.name, modules: [], content: '', base64: bytesToBase64(bytes) };
  }
  if (lower.endsWith('.pdf') || lower.endsWith('.doc')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.length) throw new Error('文档内容为空');
    if (lower.endsWith('.pdf') && String.fromCharCode(...bytes.subarray(0, 4)) !== '%PDF') {
      throw new Error('文件不是有效的 PDF 文档');
    }
    return { fileName: file.name, modules: [], content: '', base64: bytesToBase64(bytes) };
  }
  throw new Error('不支持的文件格式');
}

export async function prepareTestCaseImport(file) {
  if (!file || !/\.(csv|xlsx)$/i.test(file.name)) throw new Error('请选择 CSV 或 XLSX 文件');
  if (/\.csv$/i.test(file.name)) return file;
  const { XLSX, sheet, range } = await readFirstWorksheet(file);
  const csv = XLSX.utils.sheet_to_csv(normalizeWorksheet(XLSX, sheet, range), { blankrows: false });
  if (!csv.trim()) throw new Error('第一个工作表没有可导入的数据');
  const converted = new File([csv], file.name.replace(/\.xlsx$/i, '.csv'), { type: 'text/csv;charset=utf-8' });
  if (converted.size > 10 * 1024 * 1024) throw new Error('工作表数据超过 10MB，请拆分后导入');
  return converted;
}
