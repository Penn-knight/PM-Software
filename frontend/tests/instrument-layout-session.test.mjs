import test from 'node:test';
import assert from 'node:assert/strict';
import {createInstrumentLayoutSession} from '../instrument-layout-session.js';

const defaults = [{id:'risk', type:'risk', x:0, y:0, w:3, h:2}];
const saved = [{...defaults[0], title:'风险汇总', w:6}];

test('historical cards stay read-only even if an older server grants editing', async () => {
  const requests = [], remembered = [];
  const session = createInstrumentLayoutSession({
    defaults, changed() {}, remember:cards => remembered.push(cards),
    request:async (...args) => {
      requests.push(args);
      return {version:3, cards:saved, can_edit:true};
    },
  });
  assert.equal(session.hasPreview, false);
  await session.refresh();
  assert.equal(session.hasPreview, true);
  assert.equal(session.cards, saved);
  assert.equal(session.save, undefined);
  assert.deepEqual(requests, [[]]);
  assert.deepEqual(remembered, [saved]);
});

test('missing and empty layouts show the default cards without overwriting stored data', async () => {
  for (const cards of [null, []]) {
    const remembered = [];
    const session = createInstrumentLayoutSession({
      defaults, initialCards:cards, changed() {}, remember:value => remembered.push(value),
      request:async () => ({version:1, cards, can_edit:false}),
    });
    assert.equal(session.hasPreview, true);
    assert.equal(session.cards, defaults);
    await session.refresh();
    assert.equal(session.cards, defaults);
    assert.deepEqual(remembered, [cards]);
  }
});

test('access denial discards cached cards while older servers can still show the default dashboard', async () => {
  const remembered = [], errors = [];
  let status = 403;
  const session = createInstrumentLayoutSession({
    defaults, initialCards:saved, remember:cards => remembered.push(cards),
    changed:error => errors.push(error.status),
    request:async () => { throw Object.assign(new Error(), {status}); },
  });
  assert.equal(session.cards, saved);
  await session.refresh();
  assert.equal(session.hasPreview, false);
  assert.deepEqual(remembered, [undefined]);
  status = 404;
  await session.refresh();
  assert.equal(session.hasPreview, true);
  assert.equal(session.cards, defaults);
  assert.deepEqual(errors, [403, 404]);
});

test('concurrent reads are shared and late results cannot update a disposed dashboard', async () => {
  const pending = Promise.withResolvers();
  let reads = 0, changes = 0;
  const session = createInstrumentLayoutSession({
    defaults, request() { reads++; return pending.promise; },
    changed() { changes++; }, remember() { changes++; },
  });
  const first = session.refresh();
  const second = session.refresh();
  assert.equal(reads, 1);
  session.dispose();
  pending.resolve({version:1, cards:saved, can_edit:false});
  await Promise.all([first, second]);
  assert.equal(changes, 0);
  assert.equal(session.hasPreview, false);
});

test('transient errors keep the last layout available until a retry succeeds', async () => {
  const notifications = [];
  let attempts = 0;
  const session = createInstrumentLayoutSession({
    defaults, initialCards:saved, changed:error => notifications.push(error?.status),
    request:async () => {
      if (!attempts++) throw Object.assign(new Error(), {status:503});
      return {version:0, cards:null, can_edit:false};
    },
  });
  await session.refresh();
  assert.equal(session.cards, saved);
  await session.refresh();
  assert.equal(session.cards, defaults);
  assert.deepEqual(notifications, [503, undefined]);
});
