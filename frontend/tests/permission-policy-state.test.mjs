import test from 'node:test';
import assert from 'node:assert/strict';
import { permissionPolicyState } from '../permission-policy-state.js';

test('legacy responses retain the fixed administrator and owner permissions', () => {
  const editor = {matrix:{grants:{member:{'task:create':true}, guest:{'task:create':false}}}};
  assert.equal(permissionPolicyState('policy:project-create','super_admin',editor),'granted');
  assert.equal(permissionPolicyState('policy:project-create','member',editor),'denied');
  assert.equal(permissionPolicyState('policy:project-members','admin',editor),'granted');
  assert.equal(permissionPolicyState('policy:project-members','guest',editor),'denied');
  for(const role of ['super_admin','admin','project_admin','member','guest']) assert.equal(permissionPolicyState('policy:project-view',role,editor),'granted');
  assert.equal(permissionPolicyState('policy:deadline','super_admin',editor),'granted');
  assert.equal(permissionPolicyState('policy:deadline','member',editor),'conditional');
  assert.equal(permissionPolicyState('policy:deadline','guest',editor),'denied');
  assert.equal(permissionPolicyState('policy:task-list-delete','member',editor),'conditional');
  assert.equal(permissionPolicyState('policy:task-list-delete','guest',editor),'denied');
});

test('server states take precedence and unknown data does not imply permission', () => {
  const editor={policy_states:{'policy:project-view':{member:'denied'}}};
  assert.equal(permissionPolicyState('policy:project-view','member',editor),'denied');
  assert.equal(permissionPolicyState('policy:unknown','member',editor),'unknown');
  assert.equal(permissionPolicyState('policy:task-list-delete','member',editor),'unknown');
});
