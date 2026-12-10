import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../attachment-thumbnail-cache.js', import.meta.url), 'utf8');
const { createAttachmentThumbnailCache: create } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const png = `data:image/png;base64,${Buffer.from('\x89PNG\r\n\x1a\nthumbnail', 'latin1').toString('base64')}`;
const jpeg = `data:image/jpeg;base64,${Buffer.from('\xff\xd8\xffthumbnail', 'latin1').toString('base64')}`;
function storage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
const remember = (cache, account = 1, project = 2, attachment = 3, options) => cache.rememberFromObjectURL(account, project, attachment, 'blob:download', options);

test('reload restores raster thumbnails scoped by account, project and attachment ID', async () => {
  const s = storage();
  const cache = create({ storage: s, now: () => 1000, createThumbnail: async () => png });
  assert.equal(await remember(cache), true);
  const reloaded = create({ storage: s, now: () => 1001 });
  assert.equal(reloaded.get(1, 2, 3), png);
  assert.equal(reloaded.get(2, 2, 3), '');
  assert.equal(reloaded.get(1, 3, 3), '');
  assert.equal(reloaded.get(1, 2, 4), '');
  const stored = JSON.parse([...s.values.values()][0]);
  assert.equal(stored.entries[0].savedAt, 1000);
  assert.equal([...s.values.values()][0].includes('blob:'), false);
});

test('fifty synchronous reads reuse validation while expiry and external changes remain visible', async () => {
  const s = storage(); let time = 1000;
  const writer = create({ storage: s, now: () => time, createThumbnail: async () => png });
  await remember(writer);
  const reader = create({ storage: s, now: () => time, ttlMs: 100 });
  const parse = JSON.parse, decode = globalThis.atob;
  let parses = 0, decodes = 0;
  JSON.parse = (...args) => { parses++; return parse(...args); };
  globalThis.atob = (...args) => { decodes++; return decode(...args); };
  try {
    for (let i = 0; i < 50; i++) assert.equal(reader.get(1, 2, 3), png);
    assert.equal(parses, 1); assert.equal(decodes, 1);
    time = 1100; assert.equal(reader.get(1, 2, 3), '');
    assert.equal(parses, 1); assert.equal(decodes, 1);
    const key = [...s.values.keys()][0];
    const changed = parse(s.getItem(key)); changed.entries[0].savedAt = 1100; changed.entries[0].source = jpeg;
    s.setItem(key, JSON.stringify(changed));
    assert.equal(reader.get(1, 2, 3), jpeg);
    assert.equal(parses, 2); assert.equal(decodes, 2);
    reader.remove(1, 2, 3); assert.equal(reader.get(1, 2, 3), '');
  } finally { JSON.parse = parse; globalThis.atob = decode; }
});

test('changed metadata invalidates an old version and version-specific removal preserves newer work', async () => {
  const s = storage(); const gates = [];
  const cache = create({ storage: s, createThumbnail: () => new Promise(done => gates.push(done)) });
  const old = remember(cache, 1, 2, 3, { fingerprint: 'version:1' });
  gates[0](png); assert.equal(await old, true);
  assert.equal(cache.get(1, 2, 3, { fingerprint: 'version:1' }), png);
  assert.equal(cache.get(1, 2, 3, { fingerprint: 'version:2' }), '');
  assert.equal(s.values.size, 0, 'mismatching persisted version is removed');
  const newer = remember(cache, 1, 2, 3, { fingerprint: 'version:2' });
  cache.remove(1, 2, 3, { fingerprint: 'version:1' });
  gates[1](jpeg); assert.equal(await newer, true);
  assert.equal(cache.get(1, 2, 3, { fingerprint: 'version:2' }), jpeg);
  cache.remove(1, 2, 3, { fingerprint: 'version:2' });
  assert.equal(cache.get(1, 2, 3, { fingerprint: 'version:2' }), '');
  const deleted = remember(cache, 1, 2, 3, { fingerprint: 'version:3' });
  cache.remove(1, 2, 3, { fingerprint: 'version:3' });
  gates[2](png); assert.equal(await deleted, false);
  const replaced = remember(cache, 1, 2, 3, { fingerprint: 'version:4' });
  assert.equal(cache.get(1, 2, 3, { fingerprint: 'version:5' }), '');
  gates[3](png); assert.equal(await replaced, false, 'a new metadata version also invalidates unfinished older work');
});

test('entry and serialized-character budgets apply across every account and project', async () => {
  const s = storage(); let time = 0;
  const cache = create({ storage: s, maxEntries: 2, now: () => ++time, createThumbnail: async () => png });
  await remember(cache, 1, 1, 1); await remember(cache, 1, 2, 2); await remember(cache, 2, 2, 3);
  assert.equal(cache.get(1, 1, 1), '');
  assert.equal(cache.get(1, 2, 2), png);
  assert.equal(cache.get(2, 2, 3), png);
  const limited = create({ storage: storage(), maxCharacters: 250, now: () => ++time, createThumbnail: async () => png });
  await remember(limited, 1, 1, 1); await remember(limited, 2, 2, 2);
  assert.equal(limited.get(1, 1, 1), '');
  assert.equal(limited.get(2, 2, 2), png);
  const tiny = create({ storage: storage(), maxCharacters: 20, createThumbnail: async () => png });
  assert.equal(await remember(tiny), false);
});

test('expired, future-dated, malformed and oversized stored data is never restored', async () => {
  const s = storage(); let time = 1000;
  const cache = create({ storage: s, now: () => time, ttlMs: 100, createThumbnail: async () => png });
  await remember(cache);
  time = 1099; assert.equal(cache.get(1, 2, 3), png);
  time = 1100; assert.equal(cache.get(1, 2, 3), '');
  time = 999; assert.equal(cache.get(1, 2, 3), '');
  const key = [...s.values.keys()][0];
  s.setItem(key, 'broken'); assert.equal(cache.get(1, 2, 3), '');
  s.setItem(key, 'x'.repeat(1024 * 1024 + 1)); assert.equal(cache.get(1, 2, 3), '');
});

test('rejects SVG, arbitrary data, fake raster MIME, URLs and oversized previews', async () => {
  for (const invalid of ['data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,PHN2Zy8+', 'blob:other', 'https://example.test/a.png', png + '!']) {
    const cache = create({ storage: storage(), createThumbnail: async () => invalid });
    assert.equal(await remember(cache), false, invalid);
  }
  const cache = create({ storage: storage(), maxEntryCharacters: 30, createThumbnail: async () => png });
  assert.equal(await remember(cache), false);
  assert.equal(await cache.rememberFromObjectURL(1, 2, 3, 'data:image/png;base64,AAAA'), false);
  const valid = create({ storage: storage(), createThumbnail: async () => jpeg });
  assert.equal(await remember(valid), true);
});

test('stale generation, remove and logout each suppress asynchronous writeback', async () => {
  for (const invalidate of ['caller', 'remove', 'logout']) {
    let resolve, current = true;
    const cache = create({ storage: storage(), createThumbnail: () => new Promise(done => { resolve = done; }) });
    const pending = remember(cache, 1, 2, 3, { isCurrent: () => current });
    if (invalidate === 'caller') current = false;
    if (invalidate === 'remove') cache.remove(1, 2, 3);
    if (invalidate === 'logout') cache.clearAccount(1);
    resolve(png);
    assert.equal(await pending, false, invalidate);
    assert.equal(cache.get(1, 2, 3), '');
  }
});

test('a newer operation owns its result and account cleanup preserves other accounts', async () => {
  const gates = [];
  const cache = create({ storage: storage(), createThumbnail: () => new Promise(done => gates.push(done)) });
  const old = remember(cache), newer = remember(cache);
  gates[1](jpeg); assert.equal(await newer, true);
  gates[0](png); assert.equal(await old, false);
  assert.equal(cache.get(1, 2, 3), jpeg);
  const other = remember(cache, 2); gates[2](png); await other;
  cache.clearAccount(1);
  assert.equal(cache.get(1, 2, 3), ''); assert.equal(cache.get(2, 2, 3), png);
});

test('storage, decoder and caller failures are silent cache misses', async () => {
  const unavailable = { getItem() { throw Error('disabled'); }, setItem() { throw Error('quota'); }, removeItem() { throw Error('disabled'); } };
  const cache = create({ storage: unavailable, createThumbnail: async () => png });
  assert.equal(cache.get(1, 2, 3), ''); assert.equal(await remember(cache), false);
  assert.doesNotThrow(() => cache.remove(1, 2, 3)); assert.doesNotThrow(() => cache.clearAccount(1));
  assert.equal(await remember(create({ storage: storage(), createThumbnail: async () => { throw Error('decode'); } })), false);
  assert.equal(await remember(cache, 1, 2, 3, { isCurrent: () => { throw Error('stale'); } }), false);
  assert.equal(await remember(cache, 0), false);
});
