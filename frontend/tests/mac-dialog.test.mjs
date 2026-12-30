import test from 'node:test';
import assert from 'node:assert/strict';
import { openMacConfirm, openMacPrompt, openMacCopyLink } from '../mac-dialog.js';

function createFakeDocument() {
  const created = [];
  const makeNode = tag => {
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      attributes: {},
      children: [],
      textContent: '',
      value: '',
      hidden: false,
      disabled: false,
      returnValue: '',
      isConnected: true,
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] ?? null; },
      append(...items) { this.children.push(...items); },
      remove() { this.isConnected = false; },
      focus() { this.focused = true; },
      select() { this.selected = true; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, event = {}) {
        (listeners.get(type) || []).forEach(fn => fn(event));
      },
      showModal() { this.open = true; },
      close(val = '') {
        this.returnValue = val;
        this.open = false;
        this.dispatch('close', {});
      },
    };
    return node;
  };
  const body = makeNode('body');
  const doc = {
    activeElement: { isConnected: true, focus() { this.restored = true; } },
    body,
    querySelector: () => null,
    createElement(tag) {
      const node = makeNode(tag);
      created.push(node);
      return node;
    },
    execCommand: () => true,
  };
  return { doc, created };
}

test('openMacConfirm renders a modal sheet and resolves true on submit, false on cancel', async () => {
  const { doc, created } = createFakeDocument();
  const p1 = openMacConfirm({ title: '删除任务', message: '确认删除？', confirmText: '删除', tone: 'danger', doc });
  const form1 = created.find(n => n.tagName === 'FORM');
  form1.onsubmit({ preventDefault() {} });
  assert.equal(await p1, true);
  assert.equal(doc.activeElement.restored, true);

  const { doc: doc2, created: created2 } = createFakeDocument();
  const p2 = openMacConfirm({ title: '删除任务', message: '确认删除？', doc: doc2 });
  const cancelBtn = created2.find(n => n.className.includes('mac-sheet-cancel'));
  cancelBtn.onclick();
  assert.equal(await p2, false);
});

test('a revoked confirmation closes immediately and cannot submit', async () => {
  const { doc, created } = createFakeDocument();
  const controller = new AbortController();
  const pending = openMacConfirm({ title: '批量删除', doc, signal: controller.signal });
  const dialog = created.find(n => n.tagName === 'DIALOG' && n.open);
  controller.abort();
  assert.equal(dialog.open, false);
  assert.equal(dialog.isConnected, false);
  assert.equal(await pending, false);
  assert.equal(await openMacConfirm({ doc, signal: controller.signal }), false);
});

test('openMacPrompt validates input before resolving trimmed or raw value', async () => {
  const { doc, created } = createFakeDocument();
  const p = openMacPrompt({
    title: '重命名',
    defaultValue: '旧名称',
    validate: v => (!v.trim() || v.includes('/')) ? '无效名称' : '',
    doc,
  });
  const form = created.find(n => n.tagName === 'FORM');
  const input = created.find(n => n.tagName === 'INPUT');
  const err = created.find(n => n.className.includes('mac-sheet-error'));
  input.value = 'bad/name';
  form.onsubmit({ preventDefault() {} });
  assert.equal(err.hidden, false);
  assert.equal(err.textContent, '无效名称');
  input.value = '新名称';
  form.onsubmit({ preventDefault() {} });
  assert.equal(await p, '新名称');
});

test('openMacCopyLink returns true after copying URL', async () => {
  const { doc, created } = createFakeDocument();
  const p = openMacCopyLink({ title: '邀请链接', url: 'http://192.168.1.10:8080/join-enterprise.html#abc', doc });
  const form = created.find(n => n.tagName === 'FORM');
  await form.onsubmit({ preventDefault() {} });
  assert.equal(await p, true);
});
