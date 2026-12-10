import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaseLibraryGroupResolver, libraryCases } from '../test-case-library.js';

test('library originals and execution copies are isolated by project, user and lifecycle', () => {
  const cases = [
    { id: 1, project_id: 1, status: 'in_library', created_by: 1, assignee_id: 1 },
    { id: 2, project_id: 1, status: 'in_library', created_by: 2 },
    { id: 3, project_id: 1, source_case_id: 1, status: 'execution_pending', assigned_by: 2, assignee_id: 1 },
    { id: 4, project_id: 1, source_case_id: 1, status: 'execution_pending', assigned_by: 1, assignee_id: 2 },
    { id: 5, project_id: 1, source_case_id: 1, status: 'execution_completed', assigned_by: 2, assignee_id: 1 },
    { id: 6, project_id: 1, source_case_id: 1, status: 'execution_completed', assigned_by: 1, assignee_id: 2 },
    { id: 7, project_id: 1, source_case_id: 1, status: 'execution_completed', assigned_by: 2, assignee_id: 3 },
    { id: 8, project_id: 2, status: 'in_library', created_by: 1 },
    { id: 9, project_id: 2, source_case_id: 8, status: 'execution_pending', assigned_by: 1, assignee_id: 1 },
  ];
  for (const [filter, expected] of Object.entries({ all: [1, 2], created: [1], responsible: [3], assigned: [4, 6], completed: [5, 6] })) {
    assert.deepEqual(libraryCases({ cases, filter, projectID: 1, userID: 1 }).map(item => item.id), expected, filter);
  }
});

test('completing an execution preserves the assigner history while clearing executor pending work', () => {
  const cases = [{ id: 11, project_id: 1, source_case_id: 1, assigned_by: 2, assignee_id: 3, status: 'execution_pending' }];
  const ids = (filter, userID) => libraryCases({ cases, projectID: 1, userID, filter }).map(item => item.id);
  assert.deepEqual(ids('assigned', 2), [11]);
  assert.deepEqual(ids('responsible', 3), [11]);
  cases[0].status = 'execution_completed';
  assert.deepEqual(ids('assigned', 2), [11]);
  assert.deepEqual(ids('responsible', 3), []);
  assert.deepEqual(ids('completed', 3), [11]);
  assert.deepEqual(ids('assigned', 3), []);
  assert.deepEqual(ids('assigned', 4), []);
});

test('case library sidebar groups promoted review cases by feature name and falls back to module for legacy cases', () => {
  const resolveGroup = createCaseLibraryGroupResolver(
    [{ id: 1, name: '绩效' }],
    [{ id: 9, prompt_input: JSON.stringify({ feature_name: '魔印系统', module_name: '系统入口与解锁' }) }],
  );
  // Cases moved from review with import_feature group under the same feature despite distinct sub-modules
  assert.equal(resolveGroup({ id: 101, import_feature: '魔印系统', import_module: '系统入口与解锁' }), '魔印系统');
  assert.equal(resolveGroup({ id: 102, import_feature: '魔印系统', import_module: '魔印强化' }), '魔印系统');
  // Older AI-generated cases without import_feature fall back to the AI job feature_name
  assert.equal(resolveGroup({ id: 103, ai_job_id: 9, import_module: '界面基础' }), '魔印系统');
  // Legacy/manual cases without feature_name fall back to module name
  assert.equal(resolveGroup({ id: 104, module_id: 1 }), '绩效');
  assert.equal(resolveGroup({ id: 105, import_module: '画质' }), '画质');
  assert.equal(resolveGroup({ id: 106 }), '未分类');
});
