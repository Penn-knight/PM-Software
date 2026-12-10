import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {createActivityFeedLoader, readActivityProjects, mapActivityProjects, sortedActivityItems} = await import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(new URL('../activity-feed.js', import.meta.url))).toString('base64'));

test('one slow project does not delay visible results or remove cached history', async () => {
  let resolveSlow;
  const published = [];
  const cached = {id: 20, project_id: 2};
  const pending = readActivityProjects([1, 2], id => id === 2 ? new Promise(resolve => {resolveSlow = resolve;}) : Promise.resolve({activity_logs: [{id: 10, project_id: 1}]}), [cached], logs => published.push(logs));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(published[0].map(log => log.id), [10, 20]);
  resolveSlow({activity_logs: []});
  assert.deepEqual((await pending).map(log => log.id), [10]);
});

test('a failed project retains its cached history while other results update', async () => {
  const published = [];
  await assert.rejects(readActivityProjects([1, 2], async id => {if (id === 2) throw Error('offline'); return {activity_logs:[{id: 10, project_id: 1}]};}, [{id: 20, project_id: 2}], logs => published.push(logs)));
  assert.deepEqual(published.at(-1).map(log => log.id), [10, 20]);
});

test('incremental results from an obsolete request cannot overwrite a newer scope', async () => {
  let key = 'old', oldPublish, resolveOld;
  const accepted = [];
  const load = createActivityFeedLoader({getKey: () => key, request: publish => key === 'old' ? new Promise(resolve => {oldPublish = publish; resolveOld = resolve;}) : Promise.resolve('new'), accept: value => accepted.push(value)});
  const old = load(); await Promise.resolve();
  key = 'new'; await load();
  oldPublish('stale-partial'); resolveOld('stale-final'); await old;
  assert.deepEqual(accepted, ['new']);
});

test('feed reuses fresh/inflight reads, expiry and explicit refresh fetch again', async () => {
  let time = 100, calls = 0;
  const accepted = [];
  const load = createActivityFeedLoader({getKey: () => 'user/project/revision', now: () => time, request: async () => ++calls, accept: value => accepted.push(value)});
  const pending = load();
  assert.equal(load(), pending);
  await pending;
  await load({maxAgeMs: 15000});
  assert.equal(calls, 1);
  time += 15001;
  await load({maxAgeMs: 15000});
  await load();
  assert.deepEqual(accepted, [1, 2, 3]);
});

test('switching project/user or writing discards stale responses', async () => {
  let scope = 'first', resolveOld;
  const accepted = [];
  const load = createActivityFeedLoader({getKey: () => scope, request: () => scope === 'first' ? new Promise(resolve => {resolveOld = resolve;}) : Promise.resolve(scope), accept: value => accepted.push(value)});
  const old = load();
  await Promise.resolve();
  scope = 'new';
  await load({maxAgeMs: 15000});
  resolveOld('stale');
  await old;
  assert.deepEqual(accepted, ['new']);
  scope = 'after-write';
  await load({maxAgeMs: 15000});
  assert.deepEqual(accepted, ['new', 'after-write']);
});

test('failed refresh can be retried immediately', async () => {
  let fail = true, accepted;
  const load = createActivityFeedLoader({getKey: () => 'key', request: async () => {if (fail) throw Error('offline'); return 1;}, accept: value => {accepted = value;}});
  await assert.rejects(load());
  fail = false;
  await load({maxAgeMs: 15000});
  assert.equal(accepted, 1);
});

test('many projects have bounded parallelism without losing ordering or entries', async () => {
  let active = 0, peak = 0;
  const ids = Array.from({length: 19}, (_, i) => i);
  const results = await mapActivityProjects(ids, async id => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, id % 3));
    active--; return id;
  });
  assert.equal(peak, 4);
  assert.deepEqual(results, ids);
  assert.deepEqual(await mapActivityProjects([], () => assert.fail()), []);
});

test('activity sort is stable by timestamp/id and retains all history', () => {
  const logs = [{id: 1, target_type: 'task', created_at: '2026-10-20'}, {id: 2, target_type: 'task', created_at: '2026-10-20'}, {id: 3, target_type: 'bug', created_at: '2026-10-21'}, {id: 4, target_type: 'task', created_at: 'bad-date'}];
  assert.deepEqual(sortedActivityItems(logs, 'task').map(log => log.id), [2, 1, 4]);
  assert(!('_activityTimestamp' in logs[0]));
});

test('task and defect timelines isolate both project and module for overlapping IDs', () => {
  const kinds = ['task', 'task_list', 'task_group', 'task_field', 'task_view', 'bug'];
  const logs = [1, 2].flatMap(project_id => kinds.map(target_type => ({id: 1, project_id, target_type})));
  assert.deepEqual(sortedActivityItems(logs, 'bug', 1).map(log => [log.project_id, log.target_type]), [[1, 'bug']]);
  assert.deepEqual(sortedActivityItems(logs, 'task', 2).map(log => [log.project_id, log.target_type]), kinds.slice(0, -1).map(kind => [2, kind]));
  assert.deepEqual(sortedActivityItems(logs, 'bug', 3), []);
});


test('defect list and group operations remain isolated from task activity', () => {
 const logs=[1,2].flatMap(project_id=>['task_list','task_group','bug','bug_list','bug_group'].map((target_type,id)=>({id,project_id,target_type})));
 assert.deepEqual(sortedActivityItems(logs,'bug',1).map(l=>l.target_type),['bug_group','bug_list','bug']);
 assert.deepEqual(sortedActivityItems(logs,'task',1).map(l=>l.target_type),['task_group','task_list']);
});
