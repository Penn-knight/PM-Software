import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {dateBucket} from '../dashboard-todo.js';

test('todo dates preserve Shanghai midnight and timestamp boundaries', () => {
  const beforeMidnight = new Date('2026-10-28T15:59:59Z');
  const afterMidnight = new Date('2026-10-28T16:00:00Z');
  assert.equal(dateBucket('2026-10-28', beforeMidnight), 'today');
  assert.equal(dateBucket('2026-10-28', afterMidnight), 'overdue');
  assert.equal(dateBucket('2026-10-29', beforeMidnight), 'future');
  assert.equal(dateBucket('2026-10-29', afterMidnight), 'today');
  assert.equal(dateBucket('2026-10-29T00:00:00+08:00', afterMidnight), 'today');
  assert.equal(dateBucket('2026-10-29T00:00:00+08:00', new Date('2026-10-28T16:00:01Z')), 'overdue');
  assert.equal(dateBucket('', afterMidnight), 'undated');
  assert.equal(dateBucket(null, afterMidnight), 'undated');
});

test('repeated date checks reuse the timezone formatter', async t => {
  const DateTimeFormat = Intl.DateTimeFormat;
  let constructions = 0;
  t.mock.method(Intl, 'DateTimeFormat', function (...args) {
    constructions++;
    return new DateTimeFormat(...args);
  });
  const source = fs.readFileSync(new URL('../dashboard-todo.js', import.meta.url));
  const {dateBucket: check} = await import('data:text/javascript;base64,' + source.toString('base64'));
  const now = new Date('2026-10-28T16:00:00Z');
  for (let i = 0; i < 4000; i++) assert.equal(check('2026-10-29', now), 'today');
  assert.equal(constructions, 1);
});
