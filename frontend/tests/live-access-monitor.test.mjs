import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createActivityChangeMonitor, readActivityChanges } from '../activity-change-monitor.js';

const projectA = { key: 'user-7/project-1/task', projectID: 1, kind: 'task', token: 'fixture' };
const projectB = { ...projectA, key: 'user-7/project-2/task', projectID: 2 };
const membershipError = 'project membership required';

for (const [name, status, body, expected] of [
  ['membership revoked', 403, {error: membershipError}, true],
  ['operation denied', 403, {error: 'project owner or admin role required'}, undefined],
  ['partial match', 403, {error: membershipError + ' for editing'}, undefined],
  ['unrelated field', 403, {message: membershipError}, undefined],
  ['expired session', 401, {error: membershipError}, undefined],
  ['non-JSON response', 403, '<html>Forbidden</html>', undefined],
]) {
  test(`activity poll projectAccessLost classification for ${name}`, async t => {
    t.mock.method(globalThis, 'fetch', async () => typeof body === 'string'
      ? new Response(body, {status}) : Response.json(body, {status}));
    await assert.rejects(readActivityChanges(projectA, 10, new AbortController().signal), error => {
      assert.equal(error.status, status);
      assert.equal(error.projectAccessLost, expected);
      return true;
    });
  });
}

function setupMonitor(t) {
  const reads = [], errors = [], refreshes = [], retries = [];
  const monitor = createActivityChangeMonitor({
    read(context, cursor, signal) {
      const request = Promise.withResolvers();
      reads.push({context, cursor, signal, ...request});
      return request.promise;
    },
    refresh: context => refreshes.push(context),
    onError: (error, context) => errors.push({error, context}),
    setTimer: (_, delay) => retries.push(delay),
    clearTimer: () => {},
  });
  t.after(() => monitor.stop());
  return {monitor, reads, errors, refreshes, retries};
}

const revoked = () => Object.assign(new Error(membershipError), {status: 403, projectAccessLost: true});

test('a late membership rejection from A cannot evict or interrupt B', async t => {
  const {monitor, reads, errors, refreshes, retries} = setupMonitor(t);
  monitor.sync(projectA);
  monitor.sync(projectB);
  assert.equal(reads[0].signal.aborted, true);
  reads[0].reject(revoked());
  await tick();
  assert.deepEqual(errors, []);
  assert.deepEqual(retries, []);
  assert.equal(reads[1].signal.aborted, false);
  reads[1].resolve({latest_id: 7});
  await tick();
  assert.deepEqual(refreshes, [projectB]);
  assert.equal(reads[2].context, projectB);
  assert.equal(reads[2].cursor, 7);
});

test('a current rejection identifies A and monitoring resumes on B with a fresh cursor', async t => {
  const {monitor, reads, errors, refreshes, retries} = setupMonitor(t);
  monitor.sync(projectA);
  reads[0].resolve({latest_id: 10});
  await tick();
  const error = revoked();
  reads[1].reject(error);
  await tick();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error, error);
  assert.equal(errors[0].context, projectA);
  assert.deepEqual(retries, []);
  assert.equal(reads.length, 2);

  monitor.sync(projectB);
  assert.equal(reads[2].context, projectB);
  assert.equal(reads[2].cursor, null);
  reads[2].resolve({latest_id: 10});
  await tick();
  assert.deepEqual(refreshes, [projectA, projectB]);
  assert.equal(reads[3].context, projectB);
  assert.equal(reads[3].cursor, 10);
});
