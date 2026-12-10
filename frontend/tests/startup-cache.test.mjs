import test from 'node:test';
import assert from 'node:assert/strict';
import {compactSnapshotValue, readStartupSnapshot, readNewestStartupSnapshot, writeStartupSnapshot, renderedImageSource, clearRenderedImageSources} from '../startup-cache.js';

const storage = () => {
  const entries = new Map();
  return {getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value)};
};

test('large inline photos cannot prevent real project data being cached', () => {
  const store = storage();
  const photo = 'data:image/png;base64,' + 'A'.repeat(100000);
  writeStartupSnapshot(store, 'account:1/project:3', {projects:[{id:3,name:'真实项目',members:[{id:6,avatar_url:photo},{id:7,avatar_url:''}]}],grants:{member:false}});
  assert.ok(store.getItem('account:1/project:3').length < 500);
  const result = readStartupSnapshot(store, 'account:1/project:3');
  assert.equal(result.projects[0].name, '真实项目');
  assert.equal(Object.hasOwn(result.projects[0].members[0], 'avatar_url'), false);
  assert.equal(result.projects[0].members[1].avatar_url, '');
  assert.equal(result.grants.member, false);
  assert.equal(readStartupSnapshot(store, 'account:2/project:3'), null);
  assert.equal(readStartupSnapshot(store, 'account:1/project:4'), null);
  assert.equal(compactSnapshotValue('url', '/uploads/photo.png'), '/uploads/photo.png');
});

test('expired or malformed snapshots fall back to authoritative reads', () => {
  const store = storage();
  store.setItem('expired', JSON.stringify({savedAt: Date.now()-10000, data:{}}));
  store.setItem('broken', '{');
  assert.equal(readStartupSnapshot(store, 'expired', 100), null);
  assert.equal(readStartupSnapshot(store, 'broken'), null);
  assert.doesNotThrow(() => writeStartupSnapshot({setItem(){throw Error('quota');}}, 'full', {}));
});

test('newest snapshot follows timestamps across session and local storage', t => {
  t.mock.method(Date, 'now', () => 1000);
  const session = storage(), local = storage(), key = 'account:1/project:3';
  const put = (store, savedAt, version) => store.setItem(key, JSON.stringify({ savedAt, data: { version } }));
  put(local, 800, 'old-local');
  put(session, 900, 'new-session');
  assert.deepEqual(readNewestStartupSnapshot([session, local], key), { version: 'new-session' });
  put(local, 950, 'new-local');
  assert.deepEqual(readNewestStartupSnapshot([session, local], key), { version: 'new-local' });
  assert.equal(readNewestStartupSnapshot([session, local], 'account:2/project:3'), null);
  assert.equal(readNewestStartupSnapshot([session, local], 'account:1/project:4'), null);
});

test('equal snapshot timestamps prefer the first supplied storage', t => {
  t.mock.method(Date, 'now', () => 1000);
  const session = storage(), local = storage(), key = 'settings';
  session.setItem(key, JSON.stringify({ savedAt: 900, data: 'session' }));
  local.setItem(key, JSON.stringify({ savedAt: 900, data: 'local' }));
  assert.equal(readNewestStartupSnapshot([session, local], key), 'session');
  assert.equal(readNewestStartupSnapshot([local, session], key), 'local');
});

test('a failed local write cannot hide the newer session snapshot', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const session = storage(), local = storage(), key = 'workflow';
  writeStartupSnapshot(local, key, { version: 1, color: 'red' });
  writeStartupSnapshot(session, key, { version: 1, color: 'red' });
  local.setItem = () => { throw Error('quota'); };
  now = 1100;
  writeStartupSnapshot(session, key, { version: 2, color: 'blue' });
  writeStartupSnapshot(local, key, { version: 2, color: 'blue' });
  assert.deepEqual(readStartupSnapshot(local, key), { version: 1, color: 'red' });
  assert.deepEqual(readNewestStartupSnapshot([session, local], key), { version: 2, color: 'blue' });
});

test('unavailable, malformed, expired and future snapshots do not win selection', t => {
  t.mock.method(Date, 'now', () => 1000);
  const key = 'settings';
  const valid = storage();
  valid.setItem(key, JSON.stringify({ savedAt: 901, data: { version: 'valid' } }));
  const unavailable = { getItem() { throw Error('storage disabled'); } };
  const invalidStores = [unavailable, null, ...[
    '{', 'null', '[]', JSON.stringify({ savedAt: 999 }),
    JSON.stringify({ savedAt: 900, data: 'expired' }),
    JSON.stringify({ savedAt: 1001, data: 'future' }),
    JSON.stringify({ savedAt: '999', data: 'string timestamp' }),
    JSON.stringify({ savedAt: -1, data: 'negative timestamp' }),
    JSON.stringify({ savedAt: 999.5, data: 'fractional timestamp' }),
    JSON.stringify({ savedAt: null, data: 'null timestamp' }),
    JSON.stringify({ savedAt: Number.MAX_SAFE_INTEGER + 1, data: 'unsafe timestamp' }),
  ].map(raw => ({ getItem: () => raw }))];
  for (const invalid of invalidStores) {
    assert.equal(readStartupSnapshot(invalid, key, 100), null);
    assert.deepEqual(readNewestStartupSnapshot([invalid, valid], key, 100), { version: 'valid' });
  }
  assert.equal(readNewestStartupSnapshot(invalidStores, key, 100), null);
  assert.equal(readNewestStartupSnapshot([], key, 100), null);
});

test('newest valid snapshot preserves intentionally empty values', t => {
  t.mock.method(Date, 'now', () => 1000);
  const old = storage(), latest = storage(), key = 'settings';
  old.setItem(key, JSON.stringify({ savedAt: 800, data: { stale: true } }));
  for (const data of [null, false, 0, '', []]) {
    latest.setItem(key, JSON.stringify({ savedAt: 900, data }));
    assert.deepEqual(readStartupSnapshot(latest, key), data);
    assert.deepEqual(readNewestStartupSnapshot([old, latest], key), data);
  }
});

test('repeated inline images reuse one blob without changing image bytes', async () => {
  const bytes = Buffer.alloc(4000, 20);
  const source = 'data:image/png;base64,' + bytes.toString('base64');
  const url = renderedImageSource(source);
  assert.ok(url.startsWith('blob:'));
  assert.equal(renderedImageSource(source), url);
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes);
  clearRenderedImageSources();
  await assert.rejects(fetch(url));
  const renewed = renderedImageSource(source);
  assert.notEqual(renewed, url);
  clearRenderedImageSources();
});
