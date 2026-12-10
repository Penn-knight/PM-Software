import {position} from './document-sheet-address.js?v=1';

export const scaleSets = {
  traffic: {label: '红 · 黄 · 绿', colors: ['#f58b86', '#fff3ae', '#79c89a']},
  reverse: {label: '绿 · 黄 · 红', colors: ['#79c89a', '#fff3ae', '#f58b86']},
  blue: {label: '浅蓝 · 深蓝', colors: ['#eef5ff', '#6da4de']},
  green: {label: '浅绿 · 深绿', colors: ['#eef8ed', '#78c292']},
  orange: {label: '浅橙 · 深橙', colors: ['#fff4e6', '#f2994a']},
  redWhite: {label: '浅红 · 深红', colors: ['#fff0f0', '#e55353']}
};

export const iconSets = {
  arrows: {
    label: '方向箭头 (↑ → ↓)',
    icons: [
      {symbol: '↓', color: '#d83931'},
      {symbol: '→', color: '#de7802'},
      {symbol: '↑', color: '#2ea121'}
    ]
  },
  traffic: {
    label: '信号灯 (🔴 🟡 🟢)',
    icons: [
      {symbol: '●', color: '#d83931'},
      {symbol: '●', color: '#eab308'},
      {symbol: '●', color: '#2ea121'}
    ]
  },
  symbols: {
    label: '标记 (✕ ! ✓)',
    icons: [
      {symbol: '✕', color: '#d83931'},
      {symbol: '!', color: '#de7802'},
      {symbol: '✓', color: '#2ea121'}
    ]
  },
  stars: {
    label: '星级 (☆ ◐ ★)',
    icons: [
      {symbol: '☆', color: '#8f959e'},
      {symbol: '◐', color: '#eab308'},
      {symbol: '★', color: '#de7802'}
    ]
  }
};

const cached = new WeakMap();
function statistics(group, computed) {
  let cachedGroup = cached.get(group);
  if (cachedGroup?.source === computed) return cachedGroup;
  const numbers = [];
  let sum = 0;
  for (const [key, cell] of Object.entries(computed || {})) {
    if (cell.t !== 'n' || !Number.isFinite(cell.v)) continue;
    const p = position(key);
    if (!p || !group.ranges.some(r => r.top <= p.row && p.row <= r.bottom && r.left <= p.column && p.column <= r.right)) continue;
    numbers.push(cell.v); sum += cell.v;
  }
  numbers.sort((a, b) => a - b);
  cachedGroup = {source: computed, numbers, avg: numbers.length ? sum / numbers.length : 0};
  cached.set(group, cachedGroup); return cachedGroup;
}

const fraction = n => Math.max(0, Math.min(1, n));
function threshold(point, sorted) {
  const min = sorted[0], max = sorted.at(-1), n = Number(point.value);
  if (point.type === 'min') return min;
  if (point.type === 'max') return max;
  if (point.type === 'num') return n;
  if (point.type === 'percent') return min + (max - min) * fraction(n / 100);
  if (point.type === 'percentile') {
    const i = fraction(n / 100) * (sorted.length - 1), lower = Math.floor(i);
    return sorted[lower] + (sorted[Math.ceil(i)] - sorted[lower]) * (i - lower);
  }
  return NaN;
}

function blend(a, b, t) {
  const channels = [];
  for (let i = 1; i < 7; i += 2) {
    const start = parseInt(a.slice(i, i + 2), 16), end = parseInt(b.slice(i, i + 2), 16);
    channels.push(Math.round(start + (end - start) * fraction(t)));
  }
  return 'rgb(' + channels.join(', ') + ')';
}

export function advancedAppearance(group, rule, cell, computed) {
  if (!['top', 'bottom', 'aboveAverage', 'belowAverage', 'colorScale', 'dataBar', 'iconSet'].includes(rule.op)) return undefined;
  if (!cell || cell.t !== 'n' || !Number.isFinite(cell.v)) return null;
  const {numbers, avg} = statistics(group, computed);
  if (!numbers.length) return null;
  const n = cell.v;
  if (rule.op === 'top' || rule.op === 'bottom') {
    const count = Math.max(1, Math.min(numbers.length, rule.percent ? Math.ceil(numbers.length * rule.value / 100) : Number(rule.value)));
    return (rule.op === 'top' ? n >= numbers[numbers.length - count] : n <= numbers[count - 1]) ? rule : null;
  }
  if (rule.op === 'aboveAverage') return (rule.equalAverage ? n >= avg : n > avg) ? rule : null;
  if (rule.op === 'belowAverage') return (rule.equalAverage ? n <= avg : n < avg) ? rule : null;
  if (rule.op === 'iconSet') {
    const family = iconSets[rule.iconSet] || iconSets.arrows;
    const min = numbers[0], max = numbers.at(-1);
    const ratio = max > min ? (n - min) / (max - min) : 1;
    const idx = ratio < 1 / 3 ? 0 : ratio < 2 / 3 ? 1 : 2;
    return {icon: family.icons[idx]};
  }
  const points = rule.thresholds.map(x => threshold(x, numbers));
  if (!points.every(Number.isFinite)) return null;
  if (rule.op === 'colorScale') {
    const colors = rule.colors;
    if (n <= points[0]) return {fill: colors[0]};
    for (let i = 1; i < points.length; i++) if (n < points[i]) {
      return {fill: blend(colors[i - 1], colors[i], (n - points[i - 1]) / (points[i] - points[i - 1]))};
    }
    return {fill: colors.at(-1)};
  }
  const [min, max] = points;
  const axis = min >= 0 ? 0 : max <= 0 ? 1 : -min / (max - min);
  const lower = rule.minLength ?? 10, upper = rule.maxLength ?? 90;
  let proportion;
  if (n >= 0) {
    const start = Math.max(0, min);
    proportion = max > start ? fraction((n - start) / (max - start)) : 1;
  } else {
    const end = Math.min(0, max);
    proportion = end > min ? fraction((end - n) / (end - min)) : 1;
  }
  const length = n === 0 ? 0 : (lower + (upper - lower) * proportion) / 100;
  const left = n < 0 ? axis * (1 - length) : axis, right = n < 0 ? axis : axis + (1 - axis) * length;
  return {bar: {left: left * 100, right: right * 100, color: rule.color, gradient: rule.gradient !== false}};
}

export function readAdvanced(item, children, child, rgb) {
  const type = item.getAttribute('type');
  if (type === 'top10') {
    const rank = Number(item.getAttribute('rank'));
    if (!Number.isInteger(rank) || rank < 1) return null;
    return {op: ['1', 'true'].includes(item.getAttribute('bottom')) ? 'bottom' : 'top', value: rank, percent: ['1', 'true'].includes(item.getAttribute('percent'))};
  }
  if (type === 'aboveAverage' && !Number(item.getAttribute('stdDev'))) return {
    op: ['0', 'false'].includes(item.getAttribute('aboveAverage')) ? 'belowAverage' : 'aboveAverage',
    equalAverage: ['1', 'true'].includes(item.getAttribute('equalAverage'))
  };
  if (type === 'iconSet') {
    const layer = child(item, 'iconSet');
    const styleName = layer?.getAttribute('iconSet') || '3Arrows';
    const mapped = /Traffic|Light/i.test(styleName) ? 'traffic' : /Symbol|Sign/i.test(styleName) ? 'symbols' : /Star|Rating/i.test(styleName) ? 'stars' : 'arrows';
    return {op: 'iconSet', iconSet: mapped};
  }
  if (type !== 'colorScale' && type !== 'dataBar') return null;
  const layer = child(item, type);
  const thresholds = children(layer, 'cfvo').map(node => ({type: node.getAttribute('type'), value: node.getAttribute('val')}));
  if (thresholds.length < 2 || thresholds.length > (type === 'dataBar' ? 2 : 3) ||
    thresholds.some(p => !['min', 'max'].includes(p.type) && (!['num', 'percent', 'percentile'].includes(p.type) || p.value == null || !Number.isFinite(Number(p.value))))) return null;
  const colors = children(layer, 'color').map(rgb);
  if (colors.some(c => !c)) return null;
  if (type === 'colorScale') return colors.length === thresholds.length ? {op: type, thresholds, colors} : null;
  if (colors.length !== 1) return null;
  return {op: type, thresholds, color: colors[0], minLength: Number(layer.getAttribute('minLength') ?? 10), maxLength: Number(layer.getAttribute('maxLength') ?? 90)};
}

export function writeAdvanced(rule, node, xml, dxfFor) {
  const elem = name => xml.createElementNS(node.namespaceURI, name);
  if (['top', 'bottom', 'aboveAverage', 'belowAverage'].includes(rule.op)) {
    node.setAttribute('dxfId', dxfFor(rule.ink, rule.fill));
    if (rule.op === 'top' || rule.op === 'bottom') {
      node.setAttribute('type', 'top10'); node.setAttribute('rank', rule.value);
      if (rule.op === 'bottom') node.setAttribute('bottom', '1');
      if (rule.percent) node.setAttribute('percent', '1');
    } else {
      node.setAttribute('type', 'aboveAverage');
      if (rule.op === 'belowAverage') node.setAttribute('aboveAverage', '0');
      if (rule.equalAverage) node.setAttribute('equalAverage', '1');
    }
    return true;
  }
  if (rule.op === 'iconSet') {
    node.setAttribute('type', 'iconSet');
    const layer = elem('iconSet');
    const ooName = {arrows: '3Arrows', traffic: '3TrafficLights1', symbols: '3Symbols', stars: '3Stars'}[rule.iconSet] || '3Arrows';
    layer.setAttribute('iconSet', ooName);
    for (const v of [0, 33, 67]) {
      const marker = elem('cfvo'); marker.setAttribute('type', 'percent'); marker.setAttribute('val', String(v));
      layer.append(marker);
    }
    node.append(layer);
    return true;
  }
  if (rule.op !== 'colorScale' && rule.op !== 'dataBar') return false;
  node.setAttribute('type', rule.op);
  const layer = elem(rule.op);
  for (const point of rule.thresholds) {
    const marker = elem('cfvo'); marker.setAttribute('type', point.type);
    if (point.value != null) marker.setAttribute('val', point.value);
    layer.append(marker);
  }
  if (rule.op === 'dataBar') {
    layer.setAttribute('minLength', rule.minLength ?? 10); layer.setAttribute('maxLength', rule.maxLength ?? 90);
  }
  for (const hex of rule.colors || [rule.color]) {
    const color = elem('color'); color.setAttribute('rgb', 'FF' + hex.slice(1).toUpperCase()); layer.append(color);
  }
  node.append(layer); return true;
}
