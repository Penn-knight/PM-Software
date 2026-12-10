import assert from 'node:assert/strict';
import test from 'node:test';
import { mountDetailFollowers } from '../detail-followers.js';

// The component only needs element creation, selectors and scoped listeners.
// Keep the DOM fixture local; requests and the component itself remain real.
class Element {
  constructor(tagName = 'div') {
    this.tagName = tagName; this.children = []; this.dataset = {};
    this.attributes = new Map(); this.style = {}; this.listeners = [];
    this.className = ''; this.value = ''; this.isConnected = true;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'class') this.className = String(value);
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = String(value);
  }
  getAttribute(name) { return this.attributes.get(name); }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
  focus() {}
  set innerHTML(markup) {
    this.children = [];
    const stack = [this];
    for (const match of markup.matchAll(/<\/?([\w-]+)([^>]*)>/g)) {
      if (match[0].startsWith('</')) { stack.pop(); continue; }
      const node = new Element(match[1]);
      for (const attribute of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) node.setAttribute(attribute[1], attribute[2] || '');
      stack.at(-1).append(node);
      if (!['input', 'img', 'br'].includes(node.tagName) && !match[0].endsWith('/>')) stack.push(node);
    }
  }
  querySelector(selector) {
    const matches = node => {
      if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1));
      const data = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
      if (data) {
        const key = data[1].replace(/-([a-z])/g, (_, char) => char.toUpperCase());
        return key in node.dataset && (data[2] === undefined || String(node.dataset[key]) === data[2]);
      }
      return node.tagName === selector;
    };
    for (const child of this.children) {
      if (matches(child)) return child;
      const nested = child.querySelector(selector); if (nested) return nested;
    }
    return null;
  }
  addEventListener(type, listener, options = {}) {
    const entry = { type, listener }; this.listeners.push(entry);
    options.signal?.addEventListener('abort', () => { this.listeners = this.listeners.filter(item => item !== entry); }, { once: true });
  }
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const flush = async () => { for (let count = 0; count < 8; count++) await Promise.resolve(); };
const users = [{ id: 1, display_name: '创建者' }, { id: 2, display_name: '甲' }, { id: 3, display_name: '乙' }];
const response = follower_ids => ({ follower_ids, automatic_ids: [1], candidate_ids: [1, 2, 3], can_edit: true });

function mountFixture(kind, api, onSaved, root = new Element()) {
  const controller = mountDetailFollowers(root, {
    kind, item: { id: 42, created_by: 1, follower_ids: [1] }, api,
    getUsers: () => users, imageSource: value => value, onSaved,
  });
  return { controller, root };
}

function selectAndSave(root, userID) {
  root.querySelector('.detail-followers-add').onclick();
  root.querySelector(`[data-follower-id="${userID}"]`).onclick();
  root.querySelector('.detail-followers-add').onclick();
}

for (const kind of ['task', 'bug']) {
  test(`${kind} followers ignore a retired panel's late PATCH after the replacement saves`, async t => {
    const document = new Element(); document.createElement = name => new Element(name);
    const previousDocument = globalThis.document; globalThis.document = document;
    t.after(() => { globalThis.document = previousDocument; });
    const oldRequest = deferred(), newRequest = deferred(), writes = [], saved = [];
    const api = async (url, options) => {
      assert.equal(url, `/api/v1/work-item-followers?type=${kind}&id=42`);
      if (!options) return response([1]);
      assert.equal(options.method, 'PATCH'); writes.push(options.body.follower_ids);
      return writes.length === 1 ? oldRequest.promise : newRequest.promise;
    };
    const old = mountFixture(kind, api, ids => saved.push(ids));
    await flush(); selectAndSave(old.root, 2);
    assert.deepEqual(writes, [[1, 2]]);
    old.controller.destroy();
    // Reuse the connected host exactly as a same-item detail rerender does.
    const current = mountFixture(kind, api, ids => saved.push(ids), old.root);
    t.after(() => current.controller.destroy());
    await flush(); selectAndSave(current.root, 3);
    newRequest.resolve(response([1, 3])); await flush();
    assert.deepEqual(saved, [[1, 3]]);
    assert.equal(current.root.querySelector('[data-followers-count]').textContent, '2');
    oldRequest.resolve(response([1, 2])); await flush();
    assert.deepEqual(saved, [[1, 3]], 'a destroyed panel must never overwrite current list/detail state');
    assert.equal(current.root.querySelector('[data-followers-count]').textContent, '2');
  });
}

test('followers preserve drafts after a current PATCH failure and retry without duplicate no-op writes', async t => {
  const document = new Element(); document.createElement = name => new Element(name);
  const previousDocument = globalThis.document; globalThis.document = document;
  t.after(() => { globalThis.document = previousDocument; });
  const writes = [], saved = [];
  const fixture = mountFixture('task', async (_url, options) => {
    if (!options) return response([1]);
    writes.push(options.body.follower_ids);
    if (writes.length === 1) throw new Error('临时失败');
    return response(options.body.follower_ids);
  }, ids => saved.push(ids));
  t.after(() => fixture.controller.destroy());
  await flush(); selectAndSave(fixture.root, 2); await flush();
  assert.deepEqual(saved, []);
  assert.match(fixture.root.querySelector('[data-followers-error]').textContent, /临时失败/);
  fixture.root.querySelector('.detail-followers-add').onclick();
  assert.equal(fixture.root.querySelector('[data-follower-id="2"]').getAttribute('aria-selected'), 'true');
  assert.equal(fixture.root.querySelector('[data-follower-id="1"]').disabled, true);
  fixture.root.querySelector('.ghost-button').onclick(); await flush();
  assert.deepEqual(saved, [[1, 2]]);
  assert.deepEqual(writes, [[1, 2], [1, 2]]);
  fixture.root.querySelector('.detail-followers-add').onclick();
  fixture.root.querySelector('.detail-followers-add').onclick(); await flush();
  assert.equal(writes.length, 2, 'closing an unchanged selection must not issue another PATCH');
});
