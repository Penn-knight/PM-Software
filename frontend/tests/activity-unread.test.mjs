import test from 'node:test';
import assert from 'node:assert/strict';
import { createActivityUnreadTracker } from '../activity-unread.js';

const log = (id, kind = 'task', project = 3) => ({ id, target_type: kind, project_id: project });
function storage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

for (const kind of ['task', 'bug']) {
  test(`${kind}: first load baselines history, new events count, opening clears and reload preserves read state`, () => {
    const store = storage();
    const options = { kind, userID: 4, projectID: 3, logs: [] };
    let unread = createActivityUnreadTracker(() => store);
    assert.equal(unread(options), 0);
    assert.equal(unread({ ...options, logs: [log(10, kind)], loaded: true }), 0);
    const logs = [log(12, kind), log(11, `${kind}_group`), log(10, kind), log(12, kind),
      log(90, kind, 8), log(91, kind === 'task' ? 'bug' : 'task')];
    assert.equal(unread({ ...options, logs, loaded: true }), 2);
    unread = createActivityUnreadTracker(() => store);
    assert.equal(unread({ ...options, logs }), 2, 'unread survives browser reload');
    assert.equal(unread({ ...options, logs, opened: true }), 0);
    unread = createActivityUnreadTracker(() => store);
    assert.equal(unread({ ...options, logs, loaded: true }), 0);
    assert.equal(unread({ ...options, logs: [log(13, kind), ...logs], loaded: true }), 1);
    assert.equal(unread({ ...options, logs: [log(14, kind), ...logs], opened: true, loaded: true }), 0);
    assert.equal(unread({ ...options, logs: [log(14, kind), ...logs] }), 0, 'visible feed updates are read');
    unread({ ...options, logs: [log(10, kind)], opened: true, loaded: true });
    assert.equal(unread({ ...options, logs: [log(14, kind)] }), 0, 'stale response cannot lower cursor');
  });
}

test('read cursors are isolated by account, project and module; empty response is a valid baseline', () => {
  const store = storage();
  const unread = createActivityUnreadTracker(() => store);
  const scopes = [
    { kind: 'task', userID: 1, projectID: 3 }, { kind: 'bug', userID: 1, projectID: 3 },
    { kind: 'task', userID: 2, projectID: 3 }, { kind: 'task', userID: 1, projectID: 8 },
  ];
  for (const scope of scopes) unread({ ...scope, logs: [], loaded: true });
  for (const scope of scopes) assert.equal(unread({ ...scope, logs: [log(1, scope.kind, scope.projectID)] }), 1);
  unread({ ...scopes[0], logs: [log(1)], opened: true });
  assert.equal(unread({ ...scopes[0], logs: [log(1)] }), 0);
  for (const scope of scopes.slice(1)) assert.equal(unread({ ...scope, logs: [log(1, scope.kind, scope.projectID)] }), 1);
  assert.equal(unread({ ...scopes[0], userID: 0, logs: [log(2)] }), 0);
});

test('cached history does not initialize baseline; unavailable storage retains session read state', () => {
  const unread = createActivityUnreadTracker(() => { throw new Error('denied'); });
  const scope = { kind: 'bug', userID: 1, projectID: 3 };
  assert.equal(unread({ ...scope, logs: [log(10, 'bug')] }), 0);
  assert.equal(unread({ ...scope, logs: [log(11, 'bug')], loaded: true }), 0);
  assert.equal(unread({ ...scope, logs: [log(12, 'bug')], loaded: true }), 1);
  assert.equal(unread({ ...scope, logs: [log(12, 'bug')], opened: true }), 0);
  assert.equal(unread({ ...scope, logs: [log(12, 'bug')] }), 0);
});
