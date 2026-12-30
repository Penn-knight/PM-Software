import test from 'node:test';
import assert from 'node:assert/strict';
import { createActivityChangeMonitor, readActivityChanges } from '../activity-change-monitor.js';
import { createActivityFeedLoader } from '../activity-feed.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const context = { key: 'user-1/project-3/task', kind: 'task', projectID: 3, token: 'test-token' };

test('long poll refreshes immediately on changes, skips idle results and uses one connection', async () => {
  const requests = [], refreshed = [];
  const monitor = createActivityChangeMonitor({
    read: (ctx, cursor, signal) => new Promise(resolve => requests.push({ ctx, cursor, signal, resolve })),
    refresh: async ctx => refreshed.push(ctx.key),
  });
  monitor.sync(context);
  monitor.sync(context);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].cursor, null);
  requests[0].resolve({ latest_id: 4 }); await tick();
  assert.equal(refreshed.length, 1);
  assert.equal(requests[1].cursor, 4);
  requests[1].resolve({ latest_id: 4 }); await tick();
  assert.equal(refreshed.length, 1, 'idle long-poll timeouts do not download history');
  requests[2].resolve({ latest_id: 5 }); await tick();
  assert.equal(refreshed.length, 2, 'notification refreshes without a timer');
  assert.equal(requests[3].cursor, 5);
  monitor.stop();
  assert.equal(requests[3].signal.aborted, true);
});

test('switching account/project/module or hiding cancels waits and ignores stale replies', async () => {
  const requests = [], refreshed = [];
  const monitor = createActivityChangeMonitor({
    read: (ctx, cursor, signal) => new Promise(resolve => requests.push({ ctx, signal, resolve })),
    refresh: async ctx => refreshed.push(ctx.key),
  });
  monitor.sync(context);
  const next = { ...context, key: 'user-2/project-8/bug', projectID: 8, kind: 'bug', token: 'other-token' };
  monitor.sync(next);
  assert.equal(requests[0].signal.aborted, true);
  requests[0].resolve({ latest_id: 99 }); await tick();
  assert.deepEqual(refreshed, []);
  requests[1].resolve({ latest_id: 12 }); await tick();
  assert.deepEqual(refreshed, [next.key]);
  monitor.sync(null);
  assert.equal(requests[2].signal.aborted, true);
  requests[2].resolve({ latest_id: 13 }); await tick();
  assert.deepEqual(refreshed, [next.key]);
});

test('network errors retry with backoff and denied requests stop; failed refresh is retried', async () => {
  const timers = [], cursors = [];
  let failures = 0;
  const monitor = createActivityChangeMonitor({
    read: async (_, cursor) => { cursors.push(cursor); return { latest_id: 2 }; },
    refresh: async () => { throw Object.assign(new Error('offline'), { status: ++failures === 3 ? 403 : 500 }); },
    setTimer: (callback, delay) => { timers.push({ callback, delay }); return timers.length; }, clearTimer: () => {},
  });
  monitor.sync(context); await tick();
  assert.equal(timers[0].delay, 1000);
  timers[0].callback(); await tick();
  assert.equal(timers[1].delay, 2000);
  timers[1].callback(); await tick();
  assert.equal(timers.length, 2);
  assert.deepEqual(cursors, [null, null, null], 'failed refresh never acknowledges a notification');
  monitor.stop();
});

test('change-triggered refresh bypasses fresh cache and a read started before the write', async () => {
  const requests = [], accepted = [];
  const load = createActivityFeedLoader({ getKey: () => 'project',
    request: () => new Promise(resolve => requests.push(resolve)), accept: value => accepted.push(value) });
  const old = load(); await tick();
  const fresh = load({ force: true });
  requests[0]('old'); await old; await tick();
  assert.equal(requests.length, 2);
  requests[1]('new'); await fresh;
  const newer = load({ force: true, maxAgeMs: 15000 }); await tick();
  assert.equal(requests.length, 3);
  requests[2]('newer'); await newer;
  assert.deepEqual(accepted, ['old', 'new', 'newer']);
});

test('long-poll requests keep authentication out of URLs and pass cancellation through', async t => {
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }; return { ok: true, json: async () => ({ latest_id: 8 }) };
  });
  const controller = new AbortController();
  assert.deepEqual(await readActivityChanges(context, 7, controller.signal), { latest_id: 8 });
  assert.equal(request.url, '/api/v1/projects/3/activity-changes?kind=task&after_id=7');
  assert.equal(request.options.headers.Authorization, 'Bearer test-token');
  assert.equal(request.options.signal, controller.signal);
  assert.equal(request.options.cache, 'no-store');
});

test('additional tabs check the latest cursor without holding a connection and can cancel when switching', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return Response.json({latest_id: 13});
  });
  const locks = {
    async request(name, options, use) {
      assert.equal(options.ifAvailable, true);
      return use(null);
    },
  };
  const controller = new AbortController();
  const pending = readActivityChanges(context, 11, controller.signal, locks);
  await tick();
  assert.deepEqual(calls, []);
  t.mock.timers.tick(3000);
  assert.deepEqual(await pending, {latest_id: 13});
  assert.deepEqual(calls, ['/api/v1/projects/3/activity-changes?kind=task']);

  const stale = readActivityChanges(context, 13, controller.signal, locks);
  await tick();
  controller.abort();
  await assert.rejects(stale, {name: 'AbortError'});
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 1);
});

test('using the remaining long-poll slot preserves the cursor and membership errors', async t => {
  const slots = [];
  const locks = {
    async request(name, options, use) {
      slots.push(name);
      return use(slots.length === 1 ? null : {name});
    },
  };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.match(url, /after_id=9$/);
    return Response.json({error: 'project membership required'}, {status: 403});
  });
  await assert.rejects(readActivityChanges(context, 9, new AbortController().signal, locks),
    {status: 403, projectAccessLost: true});
  assert.equal(new Set(slots).size, 2);
});
