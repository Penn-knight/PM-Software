import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {dateBucket} from '../dashboard-todo.js';
import {dashboardModel} from '../project-dashboard.js';
import {deadlineBucket, deadlineDay, deadlineTime} from '../work-deadline.js';

test('the board, to-do filters and risk list use the same Shanghai cutoff', () => {
  const today = '2026-12-17';
  const now = new Date('2026-12-17T00:01:00+08:00');
  const cases = [
    ['2026-12-16', 'overdue'],
    ['2026-12-17', 'today'],
    ['2026-12-18', 'future'],
    ['2026-12-17T00:00:59+08:00', 'overdue'],
    ['2026-12-17 00:01:00', 'today'],
    ['2026-12-16T16:01:00Z', 'today'],
    ['2026-12-16T16:02:00Z', 'today'],
    ['', 'undated'],
  ];
  const tasks = cases.map(([due_date], id) => ({id: id+1, due_date, status:'fixed', assignee_id:2}));
  const model = dashboardModel({tasks}, today, today, today, undefined, now.getTime());
  assert.deepEqual(model.risks.map(row => row.id), [1, 4]);
  cases.forEach(([value, expected], i) => {
    assert.equal(dateBucket(value, now), expected);
    assert.equal(deadlineBucket(value, now.getTime(), today), expected);
    assert.equal(model.overdue(model.tasks[i]), expected === 'overdue');
  });
  assert.equal(deadlineDay('2026-12-16T16:02:00Z'), today);
});

test('list and board colors change at the deadline and clear after rescheduling', () => {
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const refresh = src.slice(src.indexOf('const reminderSelector ='), src.indexOf('let reminderRefreshFrame'));
  const controls = ['deadlineDate', 'boardDueDate'].map(key => {
    const classes = new Set();
    return {
      dataset: {[key]:'2026-12-17'}, classes,
      classList: { toggle: (name, value) => value ? classes.add(name) : classes.delete(name) },
    };
  });
  let now = Date.parse('2026-12-17T23:59:59+08:00'), delay;
  const ctx = vm.createContext({
    deadlineBucket, deadlineTime, lastBoardDate:'2026-12-17',
    reminderDayFormatter:new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'}),
    document:{querySelectorAll: s => s.includes('[data-deadline-date]') ? controls : []},
    setTimeout: (_, ms) => { delay = ms; }, clearTimeout() {}, scheduleReminderRefresh() {},
  });
  vm.runInContext(refresh, ctx);
  const check = overdue => {
    vm.runInContext('Date.now = () => ' + now + '; refreshReminderBells()', ctx);
    for (const cell of controls) assert.equal(cell.classes.has('is-overdue'), overdue);
    assert.equal(controls[1].classes.has('is-scheduled'), !overdue);
  };
  check(false);
  assert.equal(delay, 1000);
  now += delay;
  check(true);
  controls[0].dataset.deadlineDate = controls[1].dataset.boardDueDate = new Date(now + 1500).toISOString();
  check(false);
  assert.equal(delay, 1501);
  now += delay;
  check(true);
});
