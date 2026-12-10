import {address, position, rowLimit, columnLimit} from './document-sheet-address.js?v=1';

export const DROPDOWN_TAG_PALETTE = [
  {id: 'blue', label: '蓝', bg: '#e1eaff', fg: '#1456f0'},
  {id: 'green', label: '绿', bg: '#d9f5d6', fg: '#1e7e34'},
  {id: 'orange', label: '橙', bg: '#feead2', fg: '#b55309'},
  {id: 'red', label: '红', bg: '#fde2e2', fg: '#c41d2e'},
  {id: 'purple', label: '紫', bg: '#ece2fe', fg: '#6425d0'},
  {id: 'teal', label: '青', bg: '#d6f4f0', fg: '#0d7a6f'},
  {id: 'yellow', label: '黄', bg: '#fff4c2', fg: '#946200'},
  {id: 'gray', label: '灰', bg: '#eceef2', fg: '#3c424d'}
];

export function tagPaletteEntry(idOrColor, index = 0) {
  if (idOrColor && typeof idOrColor === 'object' && idOrColor.bg) return idOrColor;
  return DROPDOWN_TAG_PALETTE.find(item => item.id === idOrColor || item.bg === idOrColor) ||
    DROPDOWN_TAG_PALETTE[index % DROPDOWN_TAG_PALETTE.length];
}

// Rectangles keep a validation on a whole Excel column compact.
export function rectangle(ref) {
  const [left, right = left] = String(ref || '').split(':');
  const a = position(left.toUpperCase().replaceAll('$', '')), b = position(right.toUpperCase().replaceAll('$', ''));
  if (!a || !b) return null;
  return {top: Math.min(a.row, b.row), left: Math.min(a.column, b.column), bottom: Math.max(a.row, b.row), right: Math.max(a.column, b.column)};
}
export function refFor({top, left, bottom, right}) {
  const first = address(top, left);
  return top === bottom && left === right ? first : first + ':' + address(bottom, right);
}
export function subtract(rect, cut) {
  const t = Math.max(rect.top, cut.top), b = Math.min(rect.bottom, cut.bottom);
  const l = Math.max(rect.left, cut.left), r = Math.min(rect.right, cut.right);
  if (t > b || l > r) return [rect];
  const pieces = [];
  if (t > rect.top) pieces.push({...rect, bottom: t - 1});
  if (b < rect.bottom) pieces.push({...rect, top: b + 1});
  if (l > rect.left) pieces.push({top: t, bottom: b, left: rect.left, right: l - 1});
  if (r < rect.right) pieces.push({top: t, bottom: b, left: r + 1, right: rect.right});
  return pieces;
}

export function resolveDropdownRange(sheet, rawFormula, allSheets = null) {
  const clean = String(rawFormula || '').trim().replace(/^=/, '');
  if (!clean || /^".*"$/.test(clean)) return [];
  let targetSheet = sheet;
  let refPart = clean;
  const bang = clean.lastIndexOf('!');
  if (bang > 0 && allSheets) {
    const sheetName = clean.slice(0, bang).replace(/^'|'$/g, '').replaceAll("''", "'");
    refPart = clean.slice(bang + 1);
    const list = Array.isArray(allSheets) ? allSheets : Object.values(allSheets);
    targetSheet = list.find(s => s && s.name === sheetName) || null;
  }
  if (!targetSheet) return [];
  const rect = rectangle(refPart);
  if (!rect) return [];
  const total = (rect.bottom - rect.top + 1) * (rect.right - rect.left + 1);
  if (total > 5000) return [];
  const values = [];
  const seen = new Set();
  for (let r = rect.top; r <= rect.bottom; r++) {
    for (let c = rect.left; c <= rect.right; c++) {
      const cell = targetSheet.cells?.[address(r, c)];
      if (!cell || cell.v == null || cell.v === '') continue;
      const text = String(cell.v).trim();
      if (text && !seen.has(text)) { seen.add(text); values.push(text); }
    }
  }
  return values;
}

export function readValidations(sheet, xml) {
  const extensionList = [...xml.documentElement.children].find(n => n.localName === 'extLst');
  const extensions = [...(extensionList?.children || [])].filter(ext => [...ext.children].some(node => node.localName === 'dataValidations'));
  if (extensions.length) sheet.validationExtensions = extensions.map(ext => new XMLSerializer().serializeToString(ext));
  const group = [...xml.documentElement.children].find(n => n.localName === 'dataValidations');
  if (!group) return;
  const metadata = {};
  for (const name of ['disablePrompts', 'xWindow', 'yWindow']) if (group.hasAttribute(name)) metadata[name] = group.getAttribute(name);
  if (Object.keys(metadata).length) sheet.validationSettings = metadata;
  const rules = [];
  for (const item of group.children) {
    if (item.localName !== 'dataValidation') continue;
    const ranges = (item.getAttribute('sqref') || '').trim().split(/\s+/).map(rectangle).filter(Boolean);
    if (!ranges.length) continue;
    const attributes = {};
    for (const attr of item.attributes) {
      if (!attr.namespaceURI && attr.name !== 'sqref') attributes[attr.name] = attr.value;
    }
    const rule = {ranges, attributes, xml: new XMLSerializer().serializeToString(item)};
    for (const el of item.children) if (['formula1', 'formula2'].includes(el.localName)) rule[el.localName] = el.textContent;
    rules.push(rule);
  }
  if (rules.length) sheet.validations = rules;
}
export function writeValidations(sheet, xml) {
  const parse = raw => xml.importNode(new DOMParser().parseFromString(raw, 'application/xml').documentElement, true);
  if (sheet.validationExtensions?.length) {
    const root = xml.documentElement;
    const list = [...root.children].find(el => el.localName === 'extLst') || xml.createElementNS(root.namespaceURI, 'extLst');
    for (const value of sheet.validationExtensions) list.append(parse(value));
    if (!list.parentNode) root.append(list);
  }
  if (!sheet.validations?.length) return;
  const root = xml.documentElement, element = name => xml.createElementNS(root.namespaceURI, name);
  const group = element('dataValidations');
  for (const name of ['disablePrompts', 'xWindow', 'yWindow']) if (sheet.validationSettings?.[name] != null) group.setAttribute(name, sheet.validationSettings[name]);
  // These worksheet elements must follow dataValidations in SpreadsheetML.
  const after = ['hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'];
  root.insertBefore(group, [...root.children].find(n => after.includes(n.localName)) || null);
  for (const rule of sheet.validations) {
    if (rule.xml) {
      const item = parse(rule.xml);
      if (item.localName !== 'dataValidation') continue;
      item.setAttribute('sqref', rule.ranges.map(refFor).join(' '));
      group.append(item); continue;
    }
    const item = element('dataValidation');
    const allowed = ['type', 'allowBlank', 'operator', 'errorStyle', 'imeMode', 'showDropDown', 'showInputMessage', 'showErrorMessage', 'errorTitle', 'error', 'promptTitle', 'prompt'];
    for (const name of allowed) if (Object.hasOwn(rule.attributes, name)) item.setAttribute(name, rule.attributes[name]);
    item.setAttribute('sqref', rule.ranges.map(refFor).join(' '));
    for (const name of ['formula1', 'formula2']) if (rule[name] != null) {
      const formula = element(name); formula.textContent = rule[name]; item.append(formula);
    }
    group.append(item);
  }
  group.setAttribute('count', String(group.childElementCount));
}

export function dropdownMetaAt(sheet, p, allSheets = null) {
  for (const rule of sheet.validations || []) {
    if (rule.attributes?.type !== 'list' || ['1', 'true'].includes(rule.attributes.showDropDown)) continue;
    if (!rule.ranges.some(r => p.row >= r.top && p.row <= r.bottom && p.column >= r.left && p.column <= r.right)) continue;
    const literal = /^"([^"]*)"$/.exec(rule.formula1 || '');
    const options = literal
      ? literal[1].split(',').filter(v => v !== '')
      : resolveDropdownRange(sheet, rule.sourceRange || rule.formula1, allSheets);
    return {
      options,
      multiSelect: Boolean(rule.multiSelect),
      optionColors: rule.optionColors || null,
      sourceRange: rule.sourceRange || (!literal && rule.formula1 ? rule.formula1 : ''),
      allowInvalid: rule.attributes.showErrorMessage !== '1',
      prompt: rule.attributes.prompt || ''
    };
  }
  return null;
}

export function dropdownAt(sheet, p, allSheets = null) {
  return dropdownMetaAt(sheet, p, allSheets)?.options || [];
}

export function setDropdown(sheet, areas, values, extra = {}) {
  const sourceRange = String(extra.sourceRange || '').trim().replace(/^=/, '');
  const hasList = Boolean(sourceRange || values.length);
  const attrs = {
    type: 'list',
    allowBlank: '1',
    showErrorMessage: extra.allowInvalid === false ? '1' : '0'
  };
  if (extra.prompt) { attrs.showInputMessage = '1'; attrs.prompt = String(extra.prompt); }
  const rule = hasList ? {
    attributes: attrs,
    formula1: sourceRange || ('"' + values.join(',') + '"'),
    ...(sourceRange ? {sourceRange} : {}),
    ...(extra.multiSelect ? {multiSelect: true} : {}),
    ...(extra.optionColors && Object.keys(extra.optionColors).length ? {optionColors: {...extra.optionColors}} : {})
  } : null;
  replaceValidations(sheet, areas, rule, existing => hasList || existing.attributes?.type === 'list');
}

export function replaceValidations(sheet, areas, replacement, remove = () => true) {
  if (!areas.length) return;
  const rules = [];
  for (const rule of sheet.validations || []) {
    if (!remove(rule)) { rules.push(rule); continue; }
    const ranges = areas.reduce((rects, cut) => rects.flatMap(r => subtract(r, cut)), rule.ranges);
    if (ranges.length) rules.push({...rule, ranges});
  }
  if (replacement) rules.push({...replacement, ranges: areas});
  if (rules.length) sheet.validations = rules;
  else delete sheet.validations;
}

export function shiftValidations(sheet, axis, index, delta) {
  if (!sheet.validations) return;
  const [low, high, max] = axis === 'row' ? ['top', 'bottom', rowLimit - 1] : ['left', 'right', columnLimit - 1];
  for (const rule of sheet.validations) {
    rule.ranges = rule.ranges.filter(r => {
      if (delta < 0 && r[low] === index && r[high] === index) return false;
      if (r[low] > index || (r[low] === index && delta > 0)) r[low] += delta;
      if (r[high] >= index) r[high] = Math.min(max, r[high] + delta);
      return r[low] <= r[high];
    });
  }
  sheet.validations = sheet.validations.filter(rule => rule.ranges.length);
  if (!sheet.validations.length) delete sheet.validations;
}
