import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractStatusMentionToken,
  filterStatusMentionMembers,
  applyStatusMentionSelection,
  openStatusTransition,
  refreshStatusTransitionPermissions,
} from '../status-transition.js';

const sampleMembers = [
  { id: 1, name: '唐硕林', username: 'tangshuolin' },
  { id: 2, name: '惠光奇', username: 'huiguangqi' },
  { id: 3, name: '周晓媛', username: 'zhouxiaoyuan' },
  { id: 4, name: '未绑用户名成员', username: '' },
];

test('extractStatusMentionToken detects @ at start, after space, and mid-text while ignoring emails', () => {
  assert.deepEqual(extractStatusMentionToken('@', 1), { start: 0, end: 1, query: '' });
  assert.deepEqual(extractStatusMentionToken('请核对 @唐', 6), { start: 4, end: 6, query: '唐' });
  assert.deepEqual(extractStatusMentionToken('你好 @tang 请处理', 8), { start: 3, end: 8, query: 'tang' });
  assert.equal(extractStatusMentionToken('test@example.com', 16), null);
  assert.equal(extractStatusMentionToken('@tangshuolin 已完成', 16), null);
  assert.equal(extractStatusMentionToken('普通评论', 4), null);
});

test('filterStatusMentionMembers filters project members by display name or username', () => {
  assert.equal(filterStatusMentionMembers(sampleMembers, '').length, 4);
  assert.deepEqual(
    filterStatusMentionMembers(sampleMembers, '唐').map(m => m.id),
    [1],
  );
  assert.deepEqual(
    filterStatusMentionMembers(sampleMembers, 'HUI').map(m => m.id),
    [2],
  );
  assert.deepEqual(filterStatusMentionMembers(sampleMembers, '不存在'), []);
});

test('applyStatusMentionSelection replaces @query with @displayName and places caret cleanly', () => {
  const token = extractStatusMentionToken('请处理 @唐', 6);
  const next = applyStatusMentionSelection('请处理 @唐', token, sampleMembers[0]);
  assert.equal(next.value, '请处理 @唐硕林 ');
  assert.equal(next.caret, '请处理 @唐硕林 '.length);

  const midText = '请 @hui 看看这里';
  const midToken = extractStatusMentionToken(midText, 6);
  const midNext = applyStatusMentionSelection(midText, midToken, sampleMembers[1]);
  assert.equal(midNext.value, '请 @惠光奇 看看这里');
  assert.equal(midNext.caret, '请 @惠光奇 '.length);

  const fallbackToken = extractStatusMentionToken('@', 1);
  const fallbackNext = applyStatusMentionSelection('@', fallbackToken, sampleMembers[3]);
  assert.equal(fallbackNext.value, '@未绑用户名成员 ');
  assert.equal(fallbackNext.caret, '@未绑用户名成员 '.length);
});

function transitionFixture(t, overrides = {}) {
  const {document, window} = globalThis;
  const owner = {expanded: false, getAttribute: key => key === 'aria-expanded' ? String(owner.expanded) : null};
  const comment = {value: '', addEventListener() {}};
  const status = {value: 'new'};
  const controls = {
    fieldset: {}, '[role="alert"]': {dataset: {}}, '[type="submit"]': {}, '[data-cancel]': {},
    '[name="status"]:checked': status,
  };
  const form = {elements: {assignee: owner, comment}, querySelector: key => controls[key]};
  const rect = () => ({width: 200, height: 100, left: 10, top: 20, bottom: 120});
  const panel = {
    style: {}, setAttribute() {}, querySelector: () => form, addEventListener() {}, append() {},
    getBoundingClientRect: rect, showModal() {this.open = true;}, remove() {},
    close() {this.open = false; this.onclose();},
  };
  const picker = {
    open({onSelect}) {owner.expanded = true; this.select = onSelect;},
    close() {owner.expanded = false;},
  };
  globalThis.document = {
    body: {append() {}},
    createElement: tag => tag === 'dialog' ? panel : {setAttribute() {}, replaceChildren() {}},
  };
  globalThis.window = {innerWidth: 800, innerHeight: 600, addEventListener() {}, removeEventListener() {}};
  t.after(() => {
    if (panel.open) panel.close();
    if (document === undefined) delete globalThis.document;
    else globalThis.document = document;
    if (window === undefined) delete globalThis.window;
    else globalThis.window = window;
  });
  const grants = {task: true, bug: true};
  const writes = [], comments = [];
  openStatusTransition({
    anchor: {querySelector() {}, getBoundingClientRect: rect}, current: 'new', options: [],
    members: sampleMembers, assignee: 1, renderAssignee: member => member?.name || '未分配',
    assigneePicker: picker, readPermissions: () => ({editable: true, canAssign: grants.task}),
    save: async payload => {writes.push(payload);},
    postComment: async text => {comments.push(text);},
    ...overrides,
  });
  return {owner, comment, picker, grants, writes, comments, status, submit: () => form.onsubmit({preventDefault() {}})};
}

test('revoking assignment rolls back only the unsaved owner and still submits status and comment', async t => {
  const {owner, comment, picker, grants, status, writes, comments, submit} = transitionFixture(t);
  status.value = 'in_progress';
  comment.value = '请确认';
  owner.onclick();
  picker.select(2);
  grants.bug = false;
  refreshStatusTransitionPermissions();
  assert.equal(owner.expanded, true);
  assert.equal(owner.value, '2');
  grants.task = false;
  refreshStatusTransitionPermissions();
  assert.equal(owner.expanded, false);
  assert.equal(owner.disabled, true);
  assert.equal(owner.value, '1');
  assert.equal(owner.innerHTML, sampleMembers[0].name);
  assert.equal(comment.disabled, false);
  await submit();
  assert.deepEqual(writes, [{status: 'in_progress'}]);
  assert.deepEqual(comments, ['请确认']);
});

test('re-granting assignment allows a fresh picker without reactivating old callbacks', async t => {
  const {owner, picker, grants, writes, submit} = transitionFixture(t);
  owner.onclick();
  const stale = picker.select;
  grants.task = false;
  refreshStatusTransitionPermissions();
  grants.task = true;
  refreshStatusTransitionPermissions();
  assert.equal(owner.disabled, false);
  owner.onclick();
  assert.equal(stale(2), false);
  assert.equal(picker.select(0), true);
  await submit();
  assert.deepEqual(writes, [{assignee_id: 0}]);
});

test('a queued assignment stays cancelled through re-grant while a comment can still be sent', async t => {
  let isCurrent, finish;
  const {owner, picker, grants, comment, comments, submit} = transitionFixture(t, {
    save(_, guard) {
      isCurrent = guard;
      return new Promise(resolve => {finish = resolve;});
    },
  });
  owner.onclick();
  picker.select(2);
  comment.value = '记录进展';
  const pending = submit();
  assert.equal(isCurrent(), true);
  grants.task = false;
  refreshStatusTransitionPermissions();
  grants.task = true;
  refreshStatusTransitionPermissions();
  assert.equal(isCurrent(), false);
  finish(false);
  await pending;
  assert.deepEqual(comments, ['记录进展']);
});

test('a comment retry preserves an already saved assignment after permission changes', async t => {
  let count = 0;
  const {owner, picker, grants, comment, writes, submit} = transitionFixture(t, {
    async postComment() {if (++count === 1) throw new Error('请重试');},
  });
  owner.onclick();
  picker.select(2);
  comment.value = '请确认';
  await submit();
  grants.task = false;
  refreshStatusTransitionPermissions();
  assert.equal(owner.value, '2');
  await submit();
  assert.equal(count, 2);
  assert.deepEqual(writes, [{assignee_id: 2}]);
});
