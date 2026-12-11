import { pinyin } from './vendor/pinyin-pro.js?v=3.29.5';

const prefixes = new Map();

export function moduleSerialPrefix(name) {
  const text = String(name || '').trim();
  if (!prefixes.has(text)) {
    const firstTwo = Array.from(text).filter(char => /[\p{L}\p{N}]/u.test(char)).slice(0, 2).join('');
    const prefix = pinyin(firstTwo, { pattern: 'first', toneType: 'none', type: 'array' })
      .join('').toUpperCase().replace(/[^A-Z0-9]/g, '');
    prefixes.set(text, prefix || 'WF');
  }
  return prefixes.get(text);
}

// Display ordinals are independent of database IDs and saved case codes.
// Count the entire category before selecting a module so both views agree.
export function caseLibrarySerials(items, moduleName, visible = items) {
  const counters = new Map();
  const serials = new Map();
  for (const item of [...items].sort((a, b) => Number(a.id) - Number(b.id))) {
    const name = moduleName(item);
    const number = (counters.get(name) || 0) + 1;
    counters.set(name, number);
    serials.set(item.id, `${moduleSerialPrefix(name)}-${String(number).padStart(4, '0')}`);
  }
  let aiOrdinal = 0;
  for (const item of visible) {
    if (item.source === 'ai') serials.set(item.id, ++aiOrdinal);
  }
  return serials;
}
