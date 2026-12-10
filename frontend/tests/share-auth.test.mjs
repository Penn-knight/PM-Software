import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedWorkItemPath, shareRegistrationPath, enterpriseInvitationToken} from '../share-auth.js';

test('registration and login preserve only a valid shared work item, not redirect or credentials', () => {
  assert.equal(shareRegistrationPath('https://app.test/?task=41&token=secret#invite'), '/join-enterprise.html?task=41');
  assert.equal(sharedWorkItemPath('https://app.test/join-enterprise.html?bug=51&next=https://evil.test'), '/?bug=51');
  for (const query of ['next=https://evil.test', 'task=-1', 'bug=1.5', 'task=0', 'task=9007199254740992', 'task=1e2']) {
    assert.equal(sharedWorkItemPath(`/?${query}`), '/');
  }
});

test('existing hash invitations and pasted invitation URLs produce the same token', () => {
  assert.equal(enterpriseInvitationToken('#signed.token'), 'signed.token');
  assert.equal(enterpriseInvitationToken(' signed.token '), 'signed.token');
  assert.equal(enterpriseInvitationToken('http://192.168.1.2:8080/join-enterprise.html#signed.token'), 'signed.token');
  assert.equal(enterpriseInvitationToken('https://app.test/join-enterprise.html'), '');
  assert.equal(enterpriseInvitationToken('http://['), '');
});
