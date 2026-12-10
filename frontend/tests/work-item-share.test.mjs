import test from 'node:test';
import assert from 'node:assert/strict';
import {workItemShareURL, copyShareLink} from '../work-item-share.js';

test('share URLs contain only one validated identity and no auth parameters', () => {
  assert.equal(workItemShareURL('http://192.168.1.2:8080/?token=secret&bug=2#invite', 'task', 41), 'http://192.168.1.2:8080/?task=41');
  for (const id of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.equal(workItemShareURL('https://example.test/', 'bug', id), '');
  assert.equal(workItemShareURL('https://example.test/', 'other', 41), '');
});

test('copy uses the clipboard and falls back to selection copying on HTTP or denial', async () => {
  const originalDocument = globalThis.document;
  const calls = [];
  const input = {value: 'http://example.test/?bug=51', focus: () => calls.push('focus'), select: () => calls.push('select')};
  globalThis.document = {execCommand: command => { calls.push(command); return true; }};
  try {
    await copyShareLink(input, {writeText: async value => calls.push(value)});
    assert.deepEqual(calls, [input.value]);
    calls.length = 0;
    await copyShareLink(input, null);
    assert.deepEqual(calls, ['focus', 'select', 'copy']);
    calls.length = 0;
    await copyShareLink(input, {writeText: async () => { throw Error('denied'); }});
    assert.deepEqual(calls, ['focus', 'select', 'copy']);
    globalThis.document.execCommand = () => false;
    await assert.rejects(copyShareLink(input, null), /手动复制/);
  } finally { globalThis.document = originalDocument; }
});
