import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractStatusMentionToken,
  filterStatusMentionMembers,
  applyStatusMentionSelection,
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
