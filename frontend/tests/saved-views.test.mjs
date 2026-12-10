import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesWorkItemKeyword, loadSavedViews, saveSavedView, deleteSavedView } from '../saved-views.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

test('matchesWorkItemKeyword matches ID, title, member name, and multi-word queries', () => {
  const bug = { id: 42, bug_code: '100228', title: '支付流程崩溃阻断', assignee_id: 7, severity: 'blocker' };
  const opts = { resolveUser: id => (id === 7 ? '惠光奇' : ''), displayID: b => b.bug_code, resolveLabel: v => (v === 'blocker' ? '致命' : v) };
  assert.equal(matchesWorkItemKeyword(bug, '', opts), true);
  assert.equal(matchesWorkItemKeyword(bug, '100228', opts), true);
  assert.equal(matchesWorkItemKeyword(bug, '崩溃 惠光奇', opts), true);
  assert.equal(matchesWorkItemKeyword(bug, '致命', opts), true);
  assert.equal(matchesWorkItemKeyword(bug, '不存在', opts), false);
});

test('saveSavedView, loadSavedViews, and deleteSavedView isolate presets per scope and project', () => {
  const storage = memoryStorage();
  const saved = saveSavedView('bug', 5, { name: '本版本致命缺陷', statusScope: 'open', query: '支付', conditions: [{ field: 'severity', value: 'blocker' }] }, storage);
  assert.equal(saved.length, 1);
  assert.equal(loadSavedViews('bug', 5, storage)[0].name, '本版本致命缺陷');
  assert.equal(loadSavedViews('bug', 6, storage).length, 0);
  assert.equal(loadSavedViews('task', 5, storage).length, 0);
  const after = deleteSavedView('bug', 5, saved[0].id, storage);
  assert.equal(after.length, 0);
});
