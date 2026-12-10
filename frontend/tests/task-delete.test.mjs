import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteTaskAndVerify } from '../task-delete.mjs';

const failure = status => Object.assign(new Error('delete failed'), { status });
test('successful delete needs no verification', async () => {
  let calls = 0;
  await deleteTaskAndVerify(async () => { calls++; return {}; }, 42);
  assert.equal(calls, 1);
});
test('committed delete with 500 or lost response is confirmed by fresh 404', async () => {
  for (const status of [500, undefined, 404]) {
    const calls = [];
    const result = await deleteTaskAndVerify(async (url, options) => {
      calls.push(url);
      if (options.method === 'DELETE') throw failure(status);
      assert.ok(options.signal instanceof AbortSignal);
      throw failure(404);
    }, 42);
    assert.equal(result.deleted, true);
    assert.deepEqual(calls, ['/api/v1/tasks/42', '/api/v1/tasks/42']);
  }
});
test('existing task or failed verification preserves original failure', async () => {
  for (const verificationStatus of [null, 403, 500, undefined]) {
    const original = failure(500);
    await assert.rejects(deleteTaskAndVerify(async (_, options) => {
      if (options.method === 'DELETE') throw original;
      if (verificationStatus !== null) throw failure(verificationStatus);
      return { task: { id: 42 } };
    }, 42), error => error === original);
  }
});
test('permission and validation failures are never treated as successful deletion', async () => {
  for (const status of [400, 401, 403, 409]) {
    let calls = 0;
    await assert.rejects(deleteTaskAndVerify(async () => { calls++; throw failure(status); }, 42));
    assert.equal(calls, 1);
  }
});
