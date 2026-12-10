import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf('async function hydrateBugListAttachmentPreviews(');
const end = source.indexOf('\nasync function reconcileBugListAttachmentPreviews(', start);
const hydrate = new Function(`${source.slice(start, end)}; return hydrateBugListAttachmentPreviews;`)();
const schedulerStart = source.indexOf('function createBugListAttachmentScheduler(');
const schedulerEnd = source.indexOf('\nconst scheduleBugListAttachmentPreview =', schedulerStart);
const scheduler = new Function(`${source.slice(schedulerStart, schedulerEnd)}; return createBugListAttachmentScheduler;`)();
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  const pending = new Map(), urls = new Map(), gates = new Map();
  const requested = [], applied = [], revoked = [];
  let current = true, desired;
  return {
    requested, applied, revoked, pending, urls,
    stale() { current = false; },
    show(ids) { desired = new Set(ids); },
    complete(id, ok = true) { gates.get(id)({ ok, blob: async () => id }); },
    dependencies: {
      schedule: scheduler(),
      isCurrent: (_, id) => current && (!desired || desired.has(id)),
      getPending: id => pending.get(id),
      setPending: (id, promise) => pending.set(id, promise),
      deletePending: (id, promise) => { if (pending.get(id) === promise) pending.delete(id); },
      fetchAttachment: id => { requested.push(id); return new Promise(resolve => gates.set(id, resolve)); },
      createObjectURL: blob => `blob:${blob}`,
      validateObjectURL: async () => true,
      getURL: id => urls.get(id),
      setURL: (id, url) => urls.set(id, url),
      apply: (id, url) => applied.push([id, url]),
      revokeObjectURL: url => revoked.push(url),
    },
  };
}

test('thumbnail queue limits concurrency and skips obsolete queued work after navigation', async () => {
  const f = fixture();
  const work = hydrate([1, 1, 2, 3, 4, 5, 6, 7, 0, -1], {}, f.dependencies);
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4]);
  f.complete(1);
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4, 5]);
  f.stale();
  [2, 3, 4, 5].forEach(id => f.complete(id));
  await work;
  assert.deepEqual(f.requested, [1, 2, 3, 4, 5], 'remaining offscreen images must not start');
  assert.deepEqual(f.applied, [[1, 'blob:1']]);
  assert.deepEqual(f.revoked.sort(), ['blob:2', 'blob:3', 'blob:4', 'blob:5']);
  assert.equal(f.pending.size, 0);
});

test('overlapping renders share requests and cached images', async () => {
  const f = fixture();
  const first = hydrate([1, 2, 3, 4, 5], {}, f.dependencies);
  const second = hydrate([1, 2, 3, 4, 5], {}, f.dependencies);
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4]);
  f.complete(1);
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4, 5]);
  [2, 3, 4, 5].forEach(id => f.complete(id));
  await Promise.all([first, second]);
  assert.equal(f.pending.size, 0);
  assert.deepEqual([...f.urls.keys()].sort(), [1, 2, 3, 4, 5]);
  assert.equal(f.revoked.length, 0);
});

test('failed downloads release their slots so the remaining thumbnails still load', async () => {
  const f = fixture();
  const work = hydrate([1, 2, 3, 4, 5], {}, f.dependencies);
  await tick();
  f.complete(1, false);
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4, 5]);
  [2, 3, 4, 5].forEach(id => f.complete(id));
  await work;
  assert.equal(f.pending.size, 0);
  assert.deepEqual([...f.urls.keys()], [2, 3, 4, 5]);
});

test('reversing order during hydration shares the limit and never redownloads cached images', async () => {
  const f = fixture();
  const first = hydrate([1, 2, 3, 4, 5, 6, 7, 8], {}, f.dependencies);
  const second = hydrate([8, 7, 6, 5, 4, 3, 2, 1], {}, f.dependencies);
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4]);
  [1, 2, 3, 4].forEach(id => f.complete(id));
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4, 8, 7, 6, 5]);
  [5, 6, 7, 8].forEach(id => f.complete(id));
  await Promise.all([first, second]);
  assert.equal(f.requested.length, 8);
  assert.equal(f.urls.size, 8);
});

test('a page change before downloads finish skips old queued images and retains four slots', async () => {
  const f = fixture();
  const first = hydrate([1, 2, 3, 4, 5, 6, 7, 8], {}, f.dependencies);
  await tick();
  f.show([9, 10, 11, 12]);
  const second = hydrate([9, 10, 11, 12], {}, f.dependencies);
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4], 'new page waits for the existing four requests');
  [1, 2, 3, 4].forEach(id => f.complete(id));
  await tick();
  assert.deepEqual(f.requested, [1, 2, 3, 4, 9, 10, 11, 12]);
  [9, 10, 11, 12].forEach(id => f.complete(id));
  await Promise.all([first, second]);
  assert.equal(f.requested.length, 8);
  assert.deepEqual([...f.urls.keys()], [9, 10, 11, 12]);
  assert.deepEqual(f.revoked.sort(), ['blob:1', 'blob:2', 'blob:3', 'blob:4']);
});
