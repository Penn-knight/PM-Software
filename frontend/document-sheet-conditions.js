import {rectangle, refFor, subtract} from './document-sheet-dropdowns.js?v=4';
import {address, position} from './document-sheet-address.js?v=1';
import {advancedAppearance, readAdvanced, writeAdvanced, scaleSets, iconSets} from './document-sheet-conditional-scales.js?v=2';
import {selectedAreas} from './document-sheet-data-tools.js?v=3';

const palettes = {
  green: {label: '绿色', ink: '#17623a', fill: '#d9f1e1'},
  red: {label: '红色', ink: '#a12734', fill: '#fbe1e3'},
  amber: {label: '黄色', ink: '#85580e', fill: '#fcf0c9'},
  blue: {label: '蓝色', ink: '#245a98', fill: '#deecff'},
  orange: {label: '橙色', ink: '#b55309', fill: '#feead2'},
  cyan: {label: '青色', ink: '#0d7a6f', fill: '#d6f4f0'}
};

const datePeriods = {
  today: '今天',
  yesterday: '昨天',
  tomorrow: '明天',
  thisWeek: '本周',
  thisMonth: '本月'
};

const labels = {
  equal: '文本等于',
  containsText: '文本包含',
  greaterThan: '数值大于',
  lessThan: '数值小于',
  between: '数值介于',
  dateIs: '日期为',
  duplicateValues: '高亮重复值',
  uniqueValues: '高亮唯一值',
  blank: '空值',
  notBlank: '非空',
  top: '最前 N 项',
  topPercent: '最前 N%',
  bottom: '最后 N 项',
  bottomPercent: '最后 N%',
  aboveAverage: '高于平均值',
  belowAverage: '低于平均值',
  formula: '自定义公式',
  colorScale: '色阶',
  dataBar: '数据条（渐变）',
  dataBarSolid: '数据条（纯色）',
  iconSet: '图标集'
};

const intersects = (a, b) => a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left;
const parse = xml => new DOMParser().parseFromString(xml, 'application/xml').documentElement;
const serialize = node => new XMLSerializer().serializeToString(node);
const child = (parent, name) => [...(parent?.children || [])].find(el => el.localName === name);
const children = (parent, name) => [...(parent?.children || [])].filter(el => el.localName === name);

function rgb(node) {
  const value = node?.getAttribute('rgb');
  return /^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(value || '') ? '#' + value.slice(-6) : '';
}

export function readConditions(sheet, xml, originalStyles) {
  const groups = children(xml.documentElement, 'conditionalFormatting');
  if (!groups.length && !child(xml.documentElement, 'extLst')) return;
  const formats = originalStyles && child(parse(originalStyles), 'dxfs');
  sheet.conditions = groups.map(group => {
    const ranges = (group.getAttribute('sqref') || '').trim().split(/\s+/).map(rectangle).filter(Boolean);
    const rule = {ranges, xml: serialize(group)};
    const rules = children(group, 'cfRule');
    rule.priority = rules.reduce((n, item) => Math.max(n, Number(item.getAttribute('priority')) || 0), 0);
    const display = [];
    for (const item of rules) {
      const advanced = readAdvanced(item, children, child, rgb), type = item.getAttribute('type');
      const duplicate = type === 'duplicateValues';
      const unique = type === 'uniqueValues';
      const isBlank = type === 'containsBlanks';
      const isNotBlank = type === 'notContainsBlanks';
      const isContains = type === 'containsText';
      const isExpr = type === 'expression';
      const op = duplicate ? 'duplicateValues'
        : unique ? 'uniqueValues'
        : isBlank ? 'blank'
        : isNotBlank ? 'notBlank'
        : isContains ? 'containsText'
        : isExpr ? 'formula'
        : item.getAttribute('operator');
      const formulas = children(item, 'formula').map(f => f.textContent || '');
      const formula = formulas[0] || '';
      const simpleAllowed = ['equal', 'greaterThan', 'lessThan', 'between'].includes(op);
      if (!duplicate && !unique && !isBlank && !isNotBlank && !isContains && !isExpr && !advanced && (type !== 'cellIs' || !simpleAllowed)) continue;
      if (type === 'cellIs' && op === 'equal' && !/^"(?:[^"]|"")*"$/.test(formula)) continue;
      if (type === 'cellIs' && ['greaterThan', 'lessThan'].includes(op) && (formula.trim() === '' || !Number.isFinite(Number(formula)))) continue;
      if (type === 'cellIs' && op === 'between' && (formulas.length < 2 || !Number.isFinite(Number(formulas[0])) || !Number.isFinite(Number(formulas[1])))) continue;
      const dxf = item.hasAttribute('dxfId') && formats?.children[Number(item.getAttribute('dxfId'))], pattern = child(child(dxf, 'fill'), 'patternFill');
      const fill = rgb(child(pattern, 'fgColor')) || rgb(child(pattern, 'bgColor')), ink = rgb(child(child(dxf, 'font'), 'color'));
      if (!fill && !ink && !['dataBar', 'colorScale', 'iconSet'].includes(advanced?.op)) continue;
      const value = op === 'equal' ? formula.slice(1, -1).replaceAll('""', '"')
        : op === 'containsText' ? (item.getAttribute('text') || formula)
        : formula;
      const extra = op === 'between' ? {value: Number(formulas[0]), value2: Number(formulas[1])}
        : (advanced || duplicate || unique || isBlank || isNotBlank) ? {}
        : {value};
      display.push({...advanced, op: advanced?.op ?? op, ...extra,
        ink, fill, priority: Number(item.getAttribute('priority')) || 0, stop: ['1', 'true'].includes(item.getAttribute('stopIfTrue'))});
    }
    if (rules.length === 1) Object.assign(rule, display[0]);
    else if (display.length) rule.display = display;
    return rule;
  });
  const extensions = children(child(xml.documentElement, 'extLst'), 'ext').filter(ext => [...ext.children].some(node => node.localName === 'conditionalFormattings'));
  if (extensions.length) sheet.conditionExtensions = extensions.map(serialize);
}

export function writeConditions(sheet, xml, dxfFor) {
  const root = xml.documentElement;
  const after = ['dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'];
  const next = [...root.children].find(el => after.includes(el.localName));
  for (const rule of sheet.conditions || []) {
    if (!rule.ranges?.length) continue;
    const group = rule.xml ? xml.importNode(parse(rule.xml), true) : xml.createElementNS(root.namespaceURI, 'conditionalFormatting');
    group.setAttribute('sqref', rule.ranges.map(refFor).join(' '));
    if (!rule.xml) {
      const node = xml.createElementNS(root.namespaceURI, 'cfRule');
      node.setAttribute('priority', rule.priority);
      if (!writeAdvanced(rule, node, xml, dxfFor)) {
        const typeMap = {
          duplicateValues: 'duplicateValues',
          uniqueValues: 'uniqueValues',
          blank: 'containsBlanks',
          notBlank: 'notContainsBlanks',
          containsText: 'containsText',
          formula: 'expression'
        };
        node.setAttribute('type', typeMap[rule.op] || 'cellIs');
        node.setAttribute('dxfId', dxfFor(rule.ink, rule.fill));
        if (rule.op === 'containsText') {
          node.setAttribute('operator', 'containsText');
          node.setAttribute('text', String(rule.value || ''));
        } else if (rule.op === 'formula') {
          const f = xml.createElementNS(root.namespaceURI, 'formula');
          f.textContent = String(rule.value || '').replace(/^=/, '');
          node.append(f);
        }
      }
      if (['equal', 'greaterThan', 'lessThan', 'between'].includes(rule.op)) {
        node.setAttribute('operator', rule.op);
        const f1 = xml.createElementNS(root.namespaceURI, 'formula');
        f1.textContent = rule.op === 'equal' ? '"' + String(rule.value).replaceAll('"', '""') + '"' : String(rule.value);
        node.append(f1);
        if (rule.op === 'between') {
          const f2 = xml.createElementNS(root.namespaceURI, 'formula');
          f2.textContent = String(rule.value2);
          node.append(f2);
        }
      }
      group.append(node);
    }
    root.insertBefore(group, next || null);
  }
  if (sheet.conditionExtensions?.length) {
    const extList = child(root, 'extLst') || xml.createElementNS(root.namespaceURI, 'extLst');
    for (const value of sheet.conditionExtensions) extList.append(xml.importNode(parse(value), true));
    if (!extList.parentNode) root.append(extList);
  }
}

export function highlightDuplicates(sheet, ranges, palette = palettes.red) {
  const rules = sheet.conditions ||= [];
  const priority = rules.reduce((n, r) => Math.max(n, r.priority || 0), 0) + 1;
  rules.push({ranges, op: 'duplicateValues', priority, ink: palette.ink, fill: palette.fill});
}

const valueCountCache = new WeakMap();
const covers = (r, p) => r.top <= p.row && p.row <= r.bottom && r.left <= p.column && p.column <= r.right;
function normValue(cell) {
  if (!cell || cell.v == null || cell.v === '' || cell.t === 'z') return null;
  return cell.t + ':' + String(cell.v).toLowerCase();
}
function valueFrequency(group, computed, cell) {
  if (!computed) return 0;
  let cache = valueCountCache.get(group);
  if (cache?.computed !== computed) {
    const counts = new Map();
    for (const [key, item] of Object.entries(computed)) {
      const p = position(key);
      if (!p || !group.ranges.some(r => covers(r, p))) continue;
      const val = normValue(item);
      if (val == null) continue;
      counts.set(val, (counts.get(val) || 0) + 1);
    }
    cache = {computed, counts};
    valueCountCache.set(group, cache);
  }
  const v = normValue(cell);
  return v == null ? 0 : (cache.counts.get(v) || 0);
}

function parseCellDate(cell) {
  if (!cell || cell.v == null || cell.v === '') return null;
  if (cell.t === 'n' && Number.isFinite(cell.v) && cell.v >= 20000 && cell.v <= 100000) {
    const ms = Math.round((cell.v - 25569) * 86400000);
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : null;
  }
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(String(cell.v).trim());
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function matchesDatePeriod(cell, period) {
  const d = parseCellDate(cell);
  if (!d) return false;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((d - today) / 86400000);
  if (period === 'today') return diffDays === 0;
  if (period === 'yesterday') return diffDays === -1;
  if (period === 'tomorrow') return diffDays === 1;
  if (period === 'thisWeek') {
    const dow = (today.getDay() + 6) % 7;
    return diffDays >= -dow && diffDays <= 6 - dow;
  }
  if (period === 'thisMonth') return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth();
  return false;
}

function evaluateCustomFormula(expr, point, cell, computed) {
  const raw = String(expr || '').trim().replace(/^=/, '');
  if (!raw) return false;
  const resolveToken = token => {
    const t = token.trim();
    if (/^".*"$/.test(t)) return t.slice(1, -1);
    if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
    if (/^ROW\(\)$/i.test(t)) return point.row + 1;
    if (/^COLUMN\(\)$/i.test(t)) return point.column + 1;
    if (/^VALUE$/i.test(t)) return cell?.v ?? '';
    const ref = /^\$?([A-Z]{1,3})\$?(\d{1,6})$/i.exec(t);
    if (ref) {
      const k = ref[1].toUpperCase() + ref[2];
      const target = computed?.[k];
      return target?.v ?? '';
    }
    return t;
  };
  const evalComparison = part => {
    const modMatch = /^MOD\(\s*([^,]+),\s*([^)]+)\)\s*(=|<>|!=|>|<|>=|<=)\s*(.+)$/i.exec(part.trim());
    if (modMatch) {
      const a = Number(resolveToken(modMatch[1])), b = Number(resolveToken(modMatch[2])), rhs = Number(resolveToken(modMatch[4]));
      const lhs = b ? a % b : NaN;
      return comparePair(lhs, modMatch[3], rhs);
    }
    const cmp = /^(.+?)\s*(>=|<=|<>|!=|=|>|<)\s*(.+)$/.exec(part.trim());
    if (cmp) return comparePair(resolveToken(cmp[1]), cmp[2], resolveToken(cmp[3]));
    const single = resolveToken(part);
    return Boolean(single && single !== '0' && single !== 'FALSE');
  };
  const comparePair = (lhs, op, rhs) => {
    const bothNum = typeof lhs === 'number' && typeof rhs === 'number' || (!Number.isNaN(Number(lhs)) && !Number.isNaN(Number(rhs)) && lhs !== '' && rhs !== '');
    const a = bothNum ? Number(lhs) : String(lhs ?? '').toLowerCase();
    const b = bothNum ? Number(rhs) : String(rhs ?? '').toLowerCase();
    if (op === '=') return a === b;
    if (op === '<>' || op === '!=') return a !== b;
    if (op === '>') return a > b;
    if (op === '<') return a < b;
    if (op === '>=') return a >= b;
    if (op === '<=') return a <= b;
    return false;
  };
  const andMatch = /^AND\((.+)\)$/i.exec(raw);
  if (andMatch) return andMatch[1].split(',').every(evalComparison);
  const orMatch = /^OR\((.+)\)$/i.exec(raw);
  if (orMatch) return orMatch[1].split(',').some(evalComparison);
  return evalComparison(raw);
}

export function conditionalStyle(sheet, point, cell, computed) {
  if (!sheet.conditions?.length) return null;
  const isEmpty = !cell || cell.v == null || cell.v === '' || cell.t === 'z';
  const matches = [];
  for (const group of sheet.conditions) {
    if (!group.ranges.some(r => covers(r, point))) continue;
    for (const rule of group.display || [group]) {
      if (!rule.op) continue;
      if (isEmpty && !['blank', 'formula'].includes(rule.op)) continue;
      let style = advancedAppearance(group, rule, cell, computed);
      if (style === undefined) {
        let applies = false;
        if (rule.op === 'duplicateValues') applies = valueFrequency(group, computed, cell) > 1;
        else if (rule.op === 'uniqueValues') applies = valueFrequency(group, computed, cell) === 1;
        else if (rule.op === 'blank') applies = isEmpty;
        else if (rule.op === 'notBlank') applies = !isEmpty;
        else if (rule.op === 'containsText') applies = !isEmpty && String(cell.v).toLowerCase().includes(String(rule.value ?? '').toLowerCase());
        else if (rule.op === 'dateIs') applies = matchesDatePeriod(cell, rule.value);
        else if (rule.op === 'formula') applies = evaluateCustomFormula(rule.value, point, cell, computed);
        else if (rule.op === 'equal') applies = !isEmpty && String(cell.v).toLowerCase() === String(rule.value).toLowerCase();
        else if (rule.op === 'between') {
          const lo = Math.min(Number(rule.value), Number(rule.value2)), hi = Math.max(Number(rule.value), Number(rule.value2));
          applies = cell?.t === 'n' && Number.isFinite(cell.v) && cell.v >= lo && cell.v <= hi;
        } else if (rule.op === 'greaterThan') applies = cell?.t === 'n' && cell.v > Number(rule.value);
        else if (rule.op === 'lessThan') applies = cell?.t === 'n' && cell.v < Number(rule.value);
        style = applies ? rule : null;
      }
      if (style) matches.push({rule, style});
    }
  }
  if (!matches.length) return null;
  const result = {};
  for (const {rule, style} of matches.sort((a, b) => a.rule.priority - b.rule.priority)) {
    for (const key of ['ink', 'fill', 'bar', 'icon']) if (!result[key] && style[key]) result[key] = style[key];
    if (rule.stop) break;
  }
  return result;
}

function subtractAreas(rects, areas) {
  for (const area of areas) rects = rects.flatMap(rect => subtract(rect, area));
  return rects;
}
function clearAreas(sheet, areas) {
  if (!areas) { delete sheet.conditions; delete sheet.conditionExtensions; return; }
  sheet.conditions = (sheet.conditions || []).flatMap(rule => {
    const ranges = subtractAreas(rule.ranges, areas);
    return ranges.length ? [{...rule, ranges}] : [];
  });
  if (!sheet.conditionExtensions) return;
  sheet.conditionExtensions = sheet.conditionExtensions.flatMap(source => {
    const ext = parse(source);
    for (const item of [...ext.getElementsByTagNameNS('*', 'conditionalFormatting')]) {
      const ref = child(item, 'sqref');
      if (!ref) continue;
      const ranges = ref.textContent.trim().split(/\s+/).map(rectangle);
      if (ranges.some(x => !x)) continue;
      const kept = subtractAreas(ranges, areas);
      if (kept.length) ref.textContent = kept.map(refFor).join(' '); else item.remove();
    }
    return ext.getElementsByTagNameNS('*', 'conditionalFormatting').length ? [serialize(ext)] : [];
  });
}

export function shiftConditions(sheet, axis, index, delta) {
  if (!sheet.conditions) return;
  const lo = axis === 'row' ? 'top' : 'left', hi = axis === 'row' ? 'bottom' : 'right';
  sheet.conditions = sheet.conditions.flatMap(rule => {
    const ranges = rule.ranges.flatMap(range => {
      if (delta < 0 && range[lo] === index && range[hi] === index) return [];
      const updated = {...range};
      if (range[lo] > index || delta > 0 && range[lo] === index) updated[lo] += delta;
      if (range[hi] >= index) updated[hi] += delta;
      return [updated];
    });
    return ranges.length ? [{...rule, ranges}] : [];
  });
}

export function mountConditions({editor, button, sheet, selection, visible = () => null, change}) {
  const panel = document.createElement('section');
  panel.className = 'sheet-condition-panel'; panel.hidden = true; panel.setAttribute('aria-label', '条件格式规则');
  panel.innerHTML = `<div class="sheet-condition-heading"><strong>条件格式</strong><button type="button" aria-label="关闭条件格式">×</button></div>
    <span data-condition-range></span><ul></ul>
    <form>
      <label>条件<select data-condition-mode></select></label>
      <label><span data-condition-value-label>比较值</span><input data-condition-value required autocomplete="off" maxlength="250"></label>
      <label hidden><span>最大值</span><input data-condition-value2 autocomplete="off" maxlength="100"></label>
      <label hidden><span>日期范围</span><select data-condition-date></select></label>
      <label>显示颜色<select data-condition-color></select></label>
      <label hidden>配色<select data-condition-scale></select></label>
      <label hidden>图标样式<select data-condition-icons></select></label>
      <button type="submit">添加规则</button>
    </form>
    <div class="sheet-rule-actions"><button type="button" data-clear-range>清除选区规则</button><button type="button" data-clear-sheet>清除全表规则</button></div>`;
  editor.append(panel);
  const find = q => panel.querySelector(q);
  const value = find('[data-condition-value]'), value2 = find('[data-condition-value2]');
  const mode = find('[data-condition-mode]'), color = find('[data-condition-color]');
  const scale = find('[data-condition-scale]'), iconPicker = find('[data-condition-icons]'), dateSelect = find('[data-condition-date]');
  for (const [op, label] of Object.entries(labels)) mode.add(new Option(label, op));
  for (const [id, preset] of Object.entries(scaleSets)) scale.add(new Option(preset.label, id));
  for (const [id, preset] of Object.entries(iconSets)) iconPicker.add(new Option(preset.label, id));
  for (const [id, label] of Object.entries(datePeriods)) dateSelect.add(new Option(label, id));
  for (const [id, palette] of Object.entries(palettes)) color.add(new Option(palette.label, id));
  const abort = new AbortController();
  let previousSheet, previousRange;
  function close() { panel.hidden = true; button.setAttribute('aria-expanded', 'false'); }

  function ruleSummary(rule) {
    if (!rule.op) return '原文件规则';
    if (rule.op === 'between') return '介于 ' + rule.value + ' ~ ' + rule.value2;
    if (rule.op === 'dateIs') return '日期为 ' + (datePeriods[rule.value] || rule.value);
    if (rule.op === 'iconSet') return '图标集 · ' + (iconSets[rule.iconSet]?.label || '');
    if (rule.op === 'top' || rule.op === 'bottom') {
      return (rule.op === 'top' ? '最前 ' : '最后 ') + rule.value + (rule.percent ? '%' : ' 项');
    }
    return [labels[rule.op] || rule.op, rule.value].filter(v => v != null && v !== '').join(' ');
  }

  function refresh() {
    if (panel.hidden) return;
    const current = sheet(), box = selection(), areas = selectedAreas(box, visible()), ref = refFor(box);
    if (previousSheet !== current || previousRange !== ref) {
      value.value = ['top', 'bottom', 'topPercent', 'bottomPercent'].includes(mode.value) ? '10' : '';
      value2.value = '';
      value.setCustomValidity('');
    }
    previousSheet = current; previousRange = ref; find('[data-condition-range]').textContent = '选区 ' + ref;
    const items = (current.conditions || []).filter(rule => rule.ranges.some(r => areas.some(a => intersects(r, a))));
    find('[data-clear-range]').disabled = !items.length && !current.conditionExtensions?.length;
    find('[data-clear-sheet]').disabled = !current.conditions?.length && !current.conditionExtensions?.length;
    find('ul').replaceChildren(...items.map(rule => {
      const li = document.createElement('li'), label = document.createElement('span');
      label.textContent = ruleSummary(rule);
      if (rule.fill) label.style.backgroundColor = rule.fill;
      if (rule.ink) label.style.color = rule.ink;
      li.append(label);
      if (rule.op) {
        const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '移除'; remove.title = '移除选区内的这条规则';
        remove.onclick = () => {
          change(() => {
            const ranges = subtractAreas(rule.ranges, areas);
            current.conditions = current.conditions.flatMap(entry => entry !== rule ? [entry] : ranges.length ? [{...rule, ranges}] : []);
          }); refresh();
        };
        li.append(remove);
      }
      return li;
    }));
  }

  button.onclick = () => {
    if (!panel.hidden) { close(); return; }
    const owner = button.closest('[popover]');
    if (owner?.matches(':popover-open')) owner.hidePopover();
    panel.hidden = false; button.setAttribute('aria-expanded', 'true'); refresh(); (value.disabled ? mode : value).focus();
  };
  function returnFocus() {
    const owner = button.closest('[popover]');
    const target = owner && !owner.matches(':popover-open') ? editor.querySelector('[aria-controls="' + owner.id + '"]') : button;
    target?.focus();
  }
  find('[aria-label="关闭条件格式"]').onclick = () => { close(); returnFocus(); };
  find('[data-clear-range]').onclick = () => { change(() => clearAreas(sheet(), selectedAreas(selection(), visible()))); refresh(); };
  find('[data-clear-sheet]').onclick = () => { change(() => clearAreas(sheet(), null)); refresh(); };
  value.oninput = () => value.setCustomValidity('');
  value2.oninput = () => value2.setCustomValidity('');

  mode.onchange = () => {
    const m = mode.value;
    const ranked = ['top', 'bottom', 'topPercent', 'bottomPercent'].includes(m);
    const needsVal = ranked || ['equal', 'containsText', 'greaterThan', 'lessThan', 'between', 'formula'].includes(m);
    value.setCustomValidity(''); value2.setCustomValidity('');
    value.disabled = !needsVal; value.parentElement.hidden = !needsVal;
    value2.disabled = m !== 'between'; value2.parentElement.hidden = m !== 'between'; value2.required = m === 'between';
    dateSelect.parentElement.hidden = m !== 'dateIs';
    value.value = ranked ? '10' : (m === 'formula' ? '=VALUE>0' : '');
    value.placeholder = m === 'formula' ? '例如 =A1>100 或 =VALUE>0' : '';
    value.inputMode = ranked ? 'numeric' : ['greaterThan', 'lessThan', 'between'].includes(m) ? 'decimal' : 'text';
    find('[data-condition-value-label]').textContent = m === 'between' ? '最小值' : m === 'formula' ? '公式' : ranked ? (m.includes('Percent') ? '百分比 (%)' : '项数') : '比较值';
    color.parentElement.hidden = m === 'colorScale' || m === 'iconSet';
    scale.parentElement.hidden = m !== 'colorScale';
    iconPicker.parentElement.hidden = m !== 'iconSet';
  };

  find('form').onsubmit = e => {
    e.preventDefault();
    const m = mode.value, raw = value.value, raw2 = value2.value;
    if (['greaterThan', 'lessThan', 'between'].includes(m) && (!raw.trim() || !Number.isFinite(Number(raw)))) {
      value.setCustomValidity('请输入一个有效数值'); value.reportValidity(); return;
    }
    if (m === 'between' && (!raw2.trim() || !Number.isFinite(Number(raw2)))) {
      value2.setCustomValidity('请输入一个有效数值'); value2.reportValidity(); return;
    }
    if (['top', 'bottom'].includes(m) && (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 1000)) {
      value.setCustomValidity('请输入 1 至 1000 之间的整数'); value.reportValidity(); return;
    }
    if (['topPercent', 'bottomPercent'].includes(m) && (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 100)) {
      value.setCustomValidity('请输入 1 至 100 之间的百分比整数'); value.reportValidity(); return;
    }
    const current = sheet(), ranges = selectedAreas(selection(), visible()), palette = palettes[color.value];
    if (!ranges.length) return;
    change(() => {
      if (m === 'duplicateValues') { highlightDuplicates(current, ranges, palette); return; }
      const rules = current.conditions ||= [];
      const priority = rules.reduce((n, r) => Math.max(n, r.priority || 0), 0) + 1;
      const actualOp = m === 'topPercent' ? 'top' : m === 'bottomPercent' ? 'bottom' : m === 'dataBarSolid' ? 'dataBar' : m;
      const rule = {ranges, op: actualOp, priority};
      if (m === 'topPercent' || m === 'bottomPercent') rule.percent = true;
      if (actualOp === 'colorScale') {
        rule.colors = scaleSets[scale.value].colors;
        rule.thresholds = rule.colors.length === 3 ? [{type: 'min'}, {type: 'percentile', value: 50}, {type: 'max'}] : [{type: 'min'}, {type: 'max'}];
      } else if (actualOp === 'dataBar') {
        rule.color = palette.ink;
        rule.gradient = m !== 'dataBarSolid';
        rule.thresholds = [{type: 'min'}, {type: 'max'}];
      } else if (actualOp === 'iconSet') {
        rule.iconSet = iconPicker.value;
      } else if (actualOp === 'dateIs') {
        rule.ink = palette.ink; rule.fill = palette.fill; rule.value = dateSelect.value;
      } else {
        rule.ink = palette.ink; rule.fill = palette.fill;
        if (!value.disabled) rule.value = ['equal', 'containsText', 'formula'].includes(actualOp) ? raw : Number(raw);
        if (actualOp === 'between') rule.value2 = Number(raw2);
      }
      rules.push(rule);
    });
    value.value = ['top', 'bottom', 'topPercent', 'bottomPercent'].includes(m) ? '10' : '';
    value2.value = '';
    (value.disabled ? mode : value).focus();
    refresh();
  };

  panel.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); returnFocus(); } };
  document.addEventListener('pointerdown', e => {
    if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) close();
  }, {capture: true, signal: abort.signal});
  return {refresh, destroy() { abort.abort(); panel.remove(); }};
}
