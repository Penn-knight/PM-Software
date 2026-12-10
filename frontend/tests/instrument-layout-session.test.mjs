import test from 'node:test';
import assert from 'node:assert/strict';
import {createInstrumentLayoutSession} from '../instrument-layout-session.js';

const defaults = [{id:'risk', type:'risk', x:0, y:0, w:3, h:2}];
const response = (version, cards, can_edit = true) => ({version, cards, can_edit});
function fixture() {
  const requests = [], messages = [];
  const session = createInstrumentLayoutSession({
    defaults, changed() {}, report:message => messages.push(message),
    request(options) {
      const pending = Promise.withResolvers();
      requests.push({...pending, options});
      return pending.promise;
    },
  });
  return {session, requests, messages};
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('a recent empty layout is read-only until confirmed and is discarded on loss of access', async () => {
  const remembered = [];
  let status = 403;
  const session = createInstrumentLayoutSession({
    defaults, initialCards:[], remember:cards => remembered.push(cards),
    changed() {}, report() {}, request:async () => { throw Object.assign(new Error(), {status}); },
  });
  assert.equal(session.hasPreview, true);
  assert.equal(session.canEdit, false);
  assert.deepEqual(session.cards, []);
  await session.refresh();
  assert.equal(session.hasPreview, false);
  assert.equal(remembered[0], undefined);
  status = 404;
  await session.refresh();
  assert.equal(session.hasPreview, true);
  assert.equal(session.canEdit, false);
  assert.equal(session.cards, defaults);
});

test('layout permissions come from the project, including after revocation', async () => {
  const {session, requests} = fixture();
  assert.equal(session.canEdit, false);
  const first = session.refresh();
  requests[0].resolve(response(0, null));
  await first;
  assert.equal(session.cards, defaults);
  const next = session.refresh();
  requests[1].resolve(response(1, [], false));
  await next;
  assert.deepEqual(session.cards, []);
  assert.equal(session.canEdit, false);
  await session.save(defaults);
  assert.equal(requests.length, 2);
});

test('successive gestures serialize against the saved version even when the view is closed', async () => {
  const {session, requests} = fixture();
  const first = session.refresh();
  requests[0].resolve(response(0, null));
  await first;
  const oldRead = session.refresh();
  const moved = [{...defaults[0], x:2}];
  const resized = [{...moved[0], h:3}];
  const saving = session.save(moved);
  await session.save(resized);
  requests[1].resolve(response(0, null));
  await oldRead;
  assert.equal(session.cards, resized);
  assert.equal(requests[2].options.body.expected_version, 0);
  session.dispose();
  requests[2].resolve(response(1, moved));
  await tick();
  assert.deepEqual(requests[3].options.body, {expected_version:1, cards:resized});
  requests[3].resolve(response(2, resized));
  await saving;
  assert.equal(session.canEdit, false);
});

test('a conflicting write re-reads the winning layout and the current permission', async () => {
  const {session, requests, messages} = fixture();
  const reading = session.refresh();
  requests[0].resolve(response(2, defaults));
  await reading;
  const saving = session.save([]);
  requests[1].reject(Object.assign(new Error(), {status:409}));
  await tick();
  assert.equal(session.canEdit, false);
  assert.equal(requests[2].options, undefined);
  const other = [{...defaults[0], w:4}];
  requests[2].resolve(response(3, other, false));
  await saving;
  assert.equal(session.cards, other);
  assert.equal(session.canEdit, false);
  assert.equal(messages.length, 1);
});
