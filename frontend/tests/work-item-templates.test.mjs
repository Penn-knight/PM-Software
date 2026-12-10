import test from 'node:test';
import assert from 'node:assert/strict';
import { BUG_TEMPLATES, TASK_TEMPLATES, tasksToCSV, parseTasksCSV } from '../work-item-templates.js';

test('preset bug and task templates expose structured defaults', () => {
  assert.ok(BUG_TEMPLATES.some(t => t.id === 'crash' && t.severity === 'blocker'));
  assert.ok(TASK_TEMPLATES.some(t => t.id === 'release' && t.priority === 'P0'));
});

test('tasksToCSV and parseTasksCSV round-trip titles, priorities, dates, and neutralize formula cells', () => {
  const csv = tasksToCSV([
    { id: 101, title: '=CMD|calc', status: 'in_progress', priority: 'P0', start_date: '2026-11-20', due_date: '2026-11-28', description: '含逗号,与"引号"' },
    { id: 102, title: '普通研发任务', status: 'new', priority: 'P2', description: '说明' },
  ], { statusLabel: s => s, priorityLabel: p => p });
  assert.ok(csv.startsWith('\ufeff'));
  assert.match(csv, /'=CMD\|calc/);
  const parsed = parseTasksCSV(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, '=CMD|calc');
  assert.equal(parsed[0].priority, 'P0');
  assert.equal(parsed[0].due_date, '2026-11-28');
  assert.equal(parsed[0].description, '含逗号,与"引号"');
  assert.equal(parsed[1].title, '普通研发任务');
  assert.equal(parsed[1].priority, 'P2');
});
