import test from 'node:test';
import assert from 'node:assert/strict';
import { workItemSortFields, workItemSortChoices, normalizeWorkItemSortMode, sortWorkItems } from '../work-item-toolbar-sort.js';

const ids = items => items.map(item => item.id);

test('both centers offer meaningful field-specific directions and preserve legacy date modes', () => {
  for (const target of ['task', 'bug']) {
    const fields = workItemSortFields(target);
    const choices = workItemSortChoices(fields);
    for (const key of ['number', 'status', 'priority', 'assignee', 'creator', 'start-at', 'due-at']) {
      assert(fields.some(field => field.key === key), `${target}: ${key}`);
    }
    assert.equal(choices.find(choice => choice.mode === 'priority:asc').label, '紧急优先');
    assert.equal(choices.find(choice => choice.mode === 'status:desc').label, '已关闭在前');
    assert.equal(normalizeWorkItemSortMode('created-at', fields), 'created-at:desc');
    assert.equal(normalizeWorkItemSortMode('removed:asc', fields), 'manual');
  }
});

test('removed lifecycle sorts reset safely without changing records', () => {
  for (const target of ['task', 'bug']) {
    const fields = workItemSortFields(target);
    const rows = [{ id: 2, updated_at: '2026-01-01' }, { id: 1, updated_at: '2026-02-01' }];
    for (const key of target === 'bug' ? ['updated-at', 'fixed-at', 'verified-at', 'closed-at'] : ['updated-at']) {
      assert(!fields.some(field => field.key === key));
      for (const mode of [key, `${key}:asc`, `${key}:desc`]) {
        assert.equal(normalizeWorkItemSortMode(mode, fields), 'manual');
        assert.equal(sortWorkItems(rows, mode, fields), rows);
      }
    }
  }
});

test('priority sorting is semantic, stable, nonmutating and always puts missing values last', () => {
  const fields = workItemSortFields('task');
  const rows = [{ id: 1, priority: 'P2' }, { id: 2 }, { id: 3, priority: 'P0' }, { id: 4, priority: 'P2' }];
  assert.deepEqual(ids(sortWorkItems(rows, 'priority:asc', fields)), [3, 1, 4, 2]);
  assert.deepEqual(ids(sortWorkItems(rows, 'priority:desc', fields)), [1, 4, 3, 2]);
  assert.deepEqual(ids(rows), [1, 2, 3, 4]);
  assert.equal(sortWorkItems(rows, 'manual', fields), rows);
});

test('IDs, titles and versions compare naturally rather than lexicographically', () => {
  const fields = workItemSortFields('bug', { versions: [{ id: 1, name: '1.10.0' }, { id: 2, name: '1.2.0' }] });
  const rows = [{ id: 10, title: '问题10', found_version_id: 1 }, { id: 2, title: '问题2', found_version_id: 2 }, { id: 3 }];
  assert.deepEqual(ids(sortWorkItems(rows, 'number:asc', fields)), [2, 3, 10]);
  assert.deepEqual(ids(sortWorkItems(rows, 'name:asc', fields)), [2, 10, 3]);
  assert.deepEqual(ids(sortWorkItems(rows, 'version:desc', fields)), [10, 2, 3]);
});

test('dates compare timestamps and invalid or absent dates remain last in both directions', () => {
  const fields = workItemSortFields('task');
  const rows = [{ id: 1, due_date: '2026-02-01' }, { id: 2, due_date: 'invalid' }, { id: 3, due_date: '2026-01-01' }, { id: 4, due_date: '' }];
  assert.deepEqual(ids(sortWorkItems(rows, 'due-at:asc', fields)), [3, 1, 2, 4]);
  assert.deepEqual(ids(sortWorkItems(rows, 'due-at:desc', fields)), [1, 3, 2, 4]);
});

test('custom numeric and version fields use typed values; removed fields are unavailable', () => {
  const definitions = {
    effort: { label: '工时', customField: { id: 1, type: 'number' } },
    release: { label: '版本', customField: { id: 2, type: 'single-select' } },
    obsolete: { label: '旧字段', customField: { id: 3, type: 'text' } },
  };
  const fields = workItemSortFields('task', { definitions, deleted: new Set(['obsolete']) });
  assert(!fields.some(field => field.key === 'obsolete'));
  const rows = [{ id: 1, custom_fields: { 1: '10', 2: '1.10.0' } }, { id: 2, custom_fields: { 1: '2', 2: '1.2.0' } }, { id: 3 }];
  assert.deepEqual(ids(sortWorkItems(rows, 'effort:asc', fields)), [2, 1, 3]);
  assert.deepEqual(ids(sortWorkItems(rows, 'release:desc', fields)), [1, 2, 3]);
});

test('people and configured bug options sort by displayed names', () => {
  const fields = workItemSortFields('bug', {
    userName: id => ({ 1: 'Beta', 2: 'Alpha' })[id],
    options: key => key === 'type' ? [{ value: 'a', label: 'Zulu' }, { value: 'b', label: 'Alpha' }] : [],
  });
  const rows = [{ id: 1, assignee_id: 1, type: 'a', severity: 'minor' }, { id: 2, assignee_id: 2, type: 'b', severity: 'critical' }, { id: 3 }];
  assert.deepEqual(ids(sortWorkItems(rows, 'assignee:asc', fields)), [2, 1, 3]);
  assert.deepEqual(ids(sortWorkItems(rows, 'type:asc', fields)), [2, 1, 3]);
  assert.deepEqual(ids(sortWorkItems(rows, 'severity:asc', fields)), [2, 1, 3]);
});

test('status sorting follows the owning group instead of stale stored status', () => {
  for (const target of ['task', 'bug']) {
    const groups = [
      { id: 1, project_id: 1, [`${target}_list_id`]: 2, name: '待开始' },
      { id: 2, project_id: 1, [`${target}_list_id`]: 2, name: '已关闭' },
    ];
    const fields = workItemSortFields(target, { groups });
    const rows = [
      { id: 1, project_id: 1, [`${target}_list_id`]: 2, [`${target}_group_id`]: 2, status: 'new' },
      { id: 2, project_id: 1, [`${target}_list_id`]: 2, [`${target}_group_id`]: 1, status: 'closed' },
    ];
    assert.deepEqual(ids(sortWorkItems(rows, 'status:asc', fields)), [2, 1]);
    assert.deepEqual(ids(sortWorkItems(rows, 'status:desc', fields)), [1, 2]);
  }
});
