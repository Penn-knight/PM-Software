import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { enterpriseInvitationURL } = await import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(new URL('../enterprise-invitation.js', import.meta.url))).toString('base64'));

test('local invitations use the LAN host and preserve the browser port and token', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]', '0.0.0.0']) {
    assert.equal(enterpriseInvitationURL(`http://${host}:8080`, {token:'signed.token',lan_hosts:['192.168.26.31']}, () => assert.fail('unexpected prompt')),
      'http://192.168.26.31:8080/join-enterprise.html#signed.token');
  }
});
test('a remotely accessible origin is preserved even behind a proxy', () => {
  assert.equal(enterpriseInvitationURL('https://pm.example.test:8443', {token:'signed.token',lan_hosts:['172.17.0.2']}, () => assert.fail('unexpected prompt')),
    'https://pm.example.test:8443/join-enterprise.html#signed.token');
});
test('ambiguous or unavailable discovery asks for an accessible address; cancel creates no link', () => {
  assert.equal(enterpriseInvitationURL('http://localhost:8080', {token:'x',lan_hosts:['10.1.1.1','192.168.26.31']}, () => 'http://192.168.26.31:8080'), 'http://192.168.26.31:8080/join-enterprise.html#x');
  assert.equal(enterpriseInvitationURL('http://localhost:8080', {token:'x'}, () => null), null);
  for (const invalid of ['http://localhost:8080','http://127.0.0.2:8080','javascript:alert(1)','http://user:password@example.test','']) {
    assert.throws(() => enterpriseInvitationURL('http://localhost:8080', {token:'x'}, () => invalid));
  }
});
