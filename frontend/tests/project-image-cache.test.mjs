import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../project-image-cache.js', import.meta.url), 'utf8');
let moduleID = 0;
async function fixture(t, { hold = new Set(), initial = {} } = {}) {
  const storage = new Map(Object.entries(initial));
  const writes = [], decodes = [], waiting = new Map();
  const globals = {
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => { writes.push([key, value]); storage.set(key, value); },
    },
    Image: class {
      naturalWidth = 128;
      naturalHeight = 64;
      decode() {
        decodes.push(this.src);
        return hold.has(this.src) ? new Promise(resolve => waiting.set(this.src, resolve)) : Promise.resolve();
      }
    },
    document: {
      createElement: () => {
        let image;
        return { getContext: () => ({drawImage: value => {image = value;}}), toDataURL: () => `preview:${image.src.slice(0, 100)}` };
      },
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, writable: true, configurable: true});
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  const api = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${moduleID++}`);
  return {...api, writes, decodes, waiting, storage};
}
const turn = () => new Promise(resolve => setImmediate(resolve));
const photo = name => `data:image/png;base64,${name}`;

test('unchanged project images avoid decoding and synchronous storage writes', async t => {
  const f = await fixture(t);
  const projects = [{id: 1, image_data: photo('one')}];
  assert.equal(await f.cacheProjectImages(projects, 10), true);
  assert.equal(await f.cacheProjectImages(projects, 10), false);
  assert.equal(f.decodes.length, 1);
  assert.equal(f.writes.length, 1);
  assert.equal(f.projectImageSource(projects[0], 10), `preview:${photo('one')}`);
});

test('overlapping scopes share pending thumbnails without dropping other projects', async t => {
  const one = photo('one');
  const f = await fixture(t, {hold: new Set([one])});
  const broad = f.cacheProjectImages([{id: 1, image_data: one}, {id: 2, image_data: photo('two')}], 10);
  await turn();
  const narrow = f.cacheProjectImages([{id: 1, image_data: one}], 10);
  await turn();
  assert.equal(f.decodes.filter(value => value === one).length, 1);
  f.waiting.get(one)();
  await Promise.all([broad, narrow]);
  assert.equal(f.projectImageSource({id: 2}, 10), `preview:${photo('two')}`);
});

test('a newer project image wins even when the older batch has not reached it yet', async t => {
  const blocked = photo('blocked');
  const f = await fixture(t, {hold: new Set([blocked])});
  const old = f.cacheProjectImages([{id: 1, image_data: blocked}, {id: 2, image_data: photo('old')}], 10);
  await turn();
  const fresh = f.cacheProjectImages([{id: 2, image_data: photo('fresh')}], 10);
  f.waiting.get(blocked)();
  await Promise.all([old, fresh]);
  assert.equal(f.projectImageSource({id: 1}, 10), `preview:${blocked}`);
  assert.equal(f.projectImageSource({id: 2}, 10), `preview:${photo('fresh')}`);
});

test('account caches are isolated and explicit image removal clears the preview', async t => {
  const f = await fixture(t);
  await f.cacheProjectImages([{id: 1, image_data: photo('first')}], 10);
  await f.cacheProjectImages([{id: 1, image_data: photo('second')}], 20);
  await f.cacheProjectImages([{id: 1, image_data: ''}], 10);
  assert.equal(f.projectImageSource({id: 1}, 10), '');
  assert.equal(f.projectImageSource({id: 1}, 20), `preview:${photo('second')}`);
  assert.deepEqual(JSON.parse(f.storage.get('project-image-previews:10:v1')), {});
});

test('empty or image-free directories do not write empty caches', async t => {
  const f = await fixture(t);
  await f.cacheProjectImages([], 10);
  await f.cacheProjectImages([{id: 1}], 10);
  assert.equal(f.writes.length, 0);
});

test('evicted sources can be regenerated and then replaced without showing old images', async t => {
  const f = await fixture(t);
  const projects = Array.from({length: 101}, (_, index) => ({id: index + 1, image_data: photo(String(index))}));
  await f.cacheProjectImages(projects, 10);
  assert.equal(Object.keys(JSON.parse(f.storage.get('project-image-previews:10:v1'))).length, 100);
  await f.cacheProjectImages([projects[100]], 10);
  assert.equal(f.decodes.length, 101);
  await f.cacheProjectImages([projects[0]], 10);
  assert.equal(f.decodes.filter(value => value === projects[0].image_data).length, 2);
  await f.cacheProjectImages([{id: 1, image_data: photo('replacement')}], 10);
  assert.equal(f.projectImageSource({id: 1}, 10), `preview:${photo('replacement')}`);
});

test('large originals are evicted by the source budget even below the count limit', async t => {
  const f = await fixture(t);
  const projects = ['one', 'two'].map((name, index) => ({id: index + 1, image_data: photo(name + 'A'.repeat(16 * 1024 * 1024))}));
  await f.cacheProjectImages(projects, 10);
  await f.cacheProjectImages([projects[1]], 10);
  assert.equal(f.decodes.length, 2);
  await f.cacheProjectImages([projects[0]], 10);
  assert.equal(f.decodes.length, 3);
  assert.equal(f.projectImageSource({id: 1}, 10), `preview:${projects[0].image_data.slice(0, 100)}`);
});

test('cache trimming preserves pending work and newer image ownership across batches', async t => {
  const blocked = photo('blocked');
  const f = await fixture(t, {hold: new Set([blocked])});
  const broad = f.cacheProjectImages([{id: 500, image_data: blocked}, {id: 501, image_data: photo('old')}], 10);
  await turn();
  await f.cacheProjectImages(Array.from({length: 101}, (_, index) => ({id: index + 1, image_data: photo(String(index))})), 10);
  const narrow = f.cacheProjectImages([{id: 500, image_data: blocked}], 10);
  await f.cacheProjectImages([{id: 501, image_data: photo('fresh')}], 10);
  f.waiting.get(blocked)();
  await Promise.all([broad, narrow]);
  assert.equal(f.decodes.filter(value => value === blocked).length, 1);
  assert.equal(f.projectImageSource({id: 500}, 10), `preview:${blocked}`);
  assert.equal(f.projectImageSource({id: 501}, 10), `preview:${photo('fresh')}`);
});

test('preview eviction also expires a completed source when cache orders differ', async t => {
  const f = await fixture(t);
  const projects = Array.from({length: 100}, (_, index) => ({id: index + 1, image_data: photo(String(index))}));
  await f.cacheProjectImages(projects, 10);
  await f.cacheProjectImages([{id: 1, image_data: photo('updated-first')}], 10);
  await f.cacheProjectImages([{id: 101, image_data: photo('new-last')}], 10);
  assert.equal(f.projectImageSource({id: 2}, 10), '');
  assert.equal(await f.cacheProjectImages([projects[1]], 10), true);
  assert.equal(f.decodes.filter(value => value === projects[1].image_data).length, 2);
  assert.equal(f.projectImageSource({id: 2}, 10), `preview:${projects[1].image_data}`);
});

test('preview eviction preserves a pending replacement and shares its decoding', async t => {
  const replacement = photo('pending-replacement');
  const f = await fixture(t, {hold: new Set([replacement])});
  await f.cacheProjectImages(Array.from({length: 100}, (_, index) => ({id: index + 1, image_data: photo(String(index))})), 10);
  await f.cacheProjectImages([{id: 1, image_data: photo('updated-first')}], 10);
  const first = f.cacheProjectImages([{id: 2, image_data: replacement}], 10);
  await turn();
  await f.cacheProjectImages([{id: 101, image_data: photo('new-last')}], 10);
  assert.equal(f.projectImageSource({id: 2}, 10), '');
  const shared = f.cacheProjectImages([{id: 2, image_data: replacement}], 10);
  await turn();
  assert.equal(f.decodes.filter(value => value === replacement).length, 1);
  f.waiting.get(replacement)();
  await Promise.all([first, shared]);
  assert.equal(f.projectImageSource({id: 2}, 10), `preview:${replacement}`);
});
