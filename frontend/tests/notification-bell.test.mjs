import test from 'node:test';
import assert from 'node:assert/strict';

import {
  bellNotificationKindMeta,
  classifyBellNotification,
  collapseBellNotifications,
  computeBellUnreadCount,
  filterBellNotifications,
  formatBellBadge,
  isBellCountableNotification,
} from '../notification-bell.js';

const sample = [
  { id: 101, target_type: 'task', title: '任务指派', content: '你被指派任务：新手引导', read_at: null },
  { id: 102, target_type: 'bug', title: 'BUG 指派', content: '你被指派 BUG：登录闪退', read_at: null },
  { id: 103, target_type: 'test_case', title: '用例指派', content: '你被分配测试用例：魔印解锁', read_at: null },
  { id: 104, target_type: 'bug', title: '评论提到了你', target_title: '装备置灰', comment_content: '@huiguangqi 请复测', read_at: null },
  { id: 105, target_type: 'bug', title: 'BUG 待验证', content: '其他状态通知', read_at: null },
  { id: 106, target_type: 'task', title: '任务指派', content: '已读任务', read_at: '2026-12-08T10:00:00Z' },
];

test('classifies @mention and task/bug/test_case assignment notifications accurately', () => {
  assert.equal(classifyBellNotification(sample[0]), 'task_assigned');
  assert.equal(classifyBellNotification(sample[1]), 'bug_assigned');
  assert.equal(classifyBellNotification(sample[2]), 'case_assigned');
  assert.equal(classifyBellNotification(sample[3]), 'mention');
  assert.equal(classifyBellNotification(sample[4]), 'other');
  assert.equal(isBellCountableNotification(sample[3]), true);
  assert.equal(isBellCountableNotification(sample[4]), false);
});

test('computes unread badge count and clears to 0 once bell is opened (seenMaxID updated)', () => {
  assert.equal(computeBellUnreadCount(sample, 0), 4);
  assert.equal(computeBellUnreadCount(sample, 102), 2);
  assert.equal(computeBellUnreadCount(sample, 104), 0);
  assert.equal(formatBellBadge(0), '');
  assert.equal(formatBellBadge(4), '4');
  assert.equal(formatBellBadge(128), '99+');
});

test('filters popover tabs for all, mentions, and assigned items', () => {
  assert.deepEqual(filterBellNotifications(sample, 'mentions').map(i => i.id), [104]);
  assert.deepEqual(filterBellNotifications(sample, 'assigned').map(i => i.id), [101, 102, 103, 106]);
  assert.deepEqual(filterBellNotifications(sample, 'all').map(i => i.id), [101, 102, 103, 104, 106]);
  assert.deepEqual(bellNotificationKindMeta(sample[3]), { label: '@我', tone: 'blue' });
  assert.deepEqual(bellNotificationKindMeta(sample[1]), { label: '缺陷', tone: 'red' });
});

test('collapses batch test_case assignment notifications by feature name into one entry and badge count 1', () => {
  const batch = [
    { id: 203, actor_id: 2, target_type: 'test_case', target_id: 30, title: '用例指派', content: '你被分配测试用例：弱网测试点3', created_at: '2026-12-08T14:27:04Z', read_at: null },
    { id: 202, actor_id: 2, target_type: 'test_case', target_id: 29, title: '用例指派', content: '你被分配测试用例：弱网测试点2', created_at: '2026-12-08T14:27:03Z', read_at: null },
    { id: 201, actor_id: 2, target_type: 'test_case', target_id: 28, title: '用例指派', content: '你被分配测试用例：弱网测试点1', created_at: '2026-12-08T14:27:02Z', read_at: null },
  ];
  const resolveFeature = () => '魔印系统';
  const collapsed = collapseBellNotifications(batch, resolveFeature);
  assert.equal(collapsed.length, 1);
  assert.equal(collapsed[0].content, '你被分配测试用例：魔印系统（共 3 条）');
  assert.equal(collapsed[0]._bellFeature, '魔印系统');
  assert.equal(computeBellUnreadCount(batch, 0, resolveFeature), 1);
  assert.equal(computeBellUnreadCount(batch, 203, resolveFeature), 0);
});
