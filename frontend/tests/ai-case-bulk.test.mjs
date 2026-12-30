import test from 'node:test';
import assert from 'node:assert/strict';
import { createAICaseBulkController, createCaseBulkController } from '../ai-case-bulk.js';

function createFakeEl(tag) {
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    hidden: false,
    dataset: {},
    style: {},
    attrs: {},
    children: [],
    parentElement: null,
    isConnected: true,
    offsetWidth: 176,
    offsetHeight: 132,
    _html: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] ?? null; },
    append(...nodes) {
      for (const n of nodes) {
        n.parentElement = this;
        this.children.push(n);
      }
    },
    insertBefore(node, ref) {
      node.parentElement = this;
      const idx = this.children.indexOf(ref);
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
      return node;
    },
    contains(target) {
      return target === this || this.children.some(c => c.contains?.(target));
    },
    getBoundingClientRect() {
      return { left: 1000, right: 1120, top: 72, bottom: 100, width: 120, height: 28 };
    },
    focus() {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of (listeners.get(type) || [])) fn({ stopPropagation() {}, preventDefault() {}, ...ev });
    },
    querySelector(sel) {
      return this._buttons?.get(sel) || null;
    },
    get innerHTML() { return this._html; },
    set innerHTML(html) {
      this._html = String(html);
      this._buttons = new Map();
      if (this._html.includes('mac-bulk-trigger')) {
        const trigger = createFakeEl('button');
        trigger.attrs['aria-expanded'] = this._html.includes('aria-expanded="true"') ? 'true' : 'false';
        this._buttons.set('.mac-bulk-trigger', trigger);
      }
      for (const prefix of ['ai', 'review', 'library']) {
        for (const action of ['clear', 'move', 'assign', 'export', 'complete', 'delete']) {
          const attr = `data-${prefix}-bulk-${action}`;
          if (this._html.includes(attr)) this._buttons.set(`[${attr}]`, createFakeEl('button'));
        }
      }
    },
  };
  return el;
}

function createFakeDoc() {
  const docListeners = new Map();
  const body = createFakeEl('body');
  return {
    body,
    documentElement: { clientWidth: 1440, clientHeight: 900 },
    defaultView: { innerWidth: 1440, innerHeight: 900, addEventListener() {} },
    createElement: tag => createFakeEl(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of (docListeners.get(type) || [])) fn({ preventDefault() {}, ...ev });
    },
  };
}

test('AI case bulk dropdown shows only when all cases are selected and respects delete permission', async () => {
  const doc = createFakeDoc();
  const hostEl = createFakeEl('div');
  let allowDelete = true;
  let cleared = 0, moved = 0, deleted = 0;

  const ctrl = createAICaseBulkController({
    hostEl,
    canDelete: () => allowDelete,
    onClear: () => { cleared++; },
    onMove: () => { moved++; },
    onDelete: async () => { deleted++; },
    doc,
  });

  // Partial selection keeps dropdown hidden
  ctrl.sync({ count: 3, allSelected: false });
  assert.equal(ctrl.dropdown.hidden, true);

  // Full selection reveals trigger with exact badge count
  ctrl.sync({ count: 31, allSelected: true });
  assert.equal(ctrl.dropdown.hidden, false);
  assert.match(ctrl.dropdown.innerHTML, /批量操作/);
  assert.match(ctrl.dropdown.innerHTML, /<strong>31<\/strong>/);

  // Open menu with delete permission: shows 已选 31 项, 取消选择, 批量移动, and 批量删除
  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  assert.equal(ctrl.isOpen, true);
  assert.equal(ctrl.menu.hidden, false);
  assert.match(ctrl.menu.innerHTML, /已选 <strong>31<\/strong> 项/);
  assert.match(ctrl.menu.innerHTML, /取消选择/);
  assert.match(ctrl.menu.innerHTML, /批量移动/);
  assert.match(ctrl.menu.innerHTML, /批量删除/);

  // Clicking 批量移动 closes menu and invokes onMove
  ctrl.menu.querySelector('[data-ai-bulk-move]').dispatch('click');
  assert.equal(moved, 1);
  assert.equal(ctrl.isOpen, false);

  // Clicking 批量删除 invokes onDelete when permitted
  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  await ctrl.menu.querySelector('[data-ai-bulk-delete]').dispatch('click');
  assert.equal(deleted, 1);

  // Revoking delete permission hides 批量删除 immediately on refreshPermissions
  allowDelete = false;
  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  assert.doesNotMatch(ctrl.menu.innerHTML, /批量删除/);
  assert.doesNotMatch(ctrl.menu.innerHTML, /mac-bulk-menu-sep/);
  assert.match(ctrl.menu.innerHTML, /批量移动/);

  // Clicking 取消选择 invokes onClear and closes menu
  ctrl.menu.querySelector('[data-ai-bulk-clear]').dispatch('click');
  assert.equal(cleared, 1);
  assert.equal(ctrl.isOpen, false);

  // Clearing selection hides dropdown
  ctrl.sync({ count: 0, allSelected: false });
  assert.equal(ctrl.dropdown.hidden, true);
});

test('Case review bulk dropdown mounts before Import button, exposes move action only, and hides on partial selection', () => {
  const doc = createFakeDoc();
  const hostEl = createFakeEl('div');
  const importBtn = createFakeEl('button');
  importBtn.id = 'importReviewCases';
  hostEl.append(importBtn);

  let cleared = 0, moved = 0;
  const ctrl = createCaseBulkController({
    hostEl,
    beforeEl: importBtn,
    idPrefix: 'review',
    datasetKey: 'review-cases',
    ariaLabel: '评审用例批量操作',
    moveLabel: '批量移动',
    canDelete: () => false,
    onClear: () => { cleared++; },
    onMove: () => { moved++; },
    doc,
  });

  ctrl.sync({ count: 2, allSelected: false });
  assert.equal(ctrl.dropdown.hidden, true);
  assert.equal(hostEl.children[0], ctrl.dropdown);
  assert.equal(hostEl.children[1], importBtn);

  ctrl.sync({ count: 31, allSelected: true });
  assert.equal(ctrl.dropdown.hidden, false);
  assert.equal(ctrl.dropdown.id, 'reviewBulkDropdown');
  assert.match(ctrl.dropdown.innerHTML, /id="reviewBulkTrigger"/);

  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  assert.equal(ctrl.isOpen, true);
  assert.equal(ctrl.menu.id, 'reviewBulkMenu');
  assert.match(ctrl.menu.innerHTML, /已选 <strong>31<\/strong> 项/);
  assert.match(ctrl.menu.innerHTML, /批量移动/);
  assert.doesNotMatch(ctrl.menu.innerHTML, /批量删除/);
  assert.doesNotMatch(ctrl.menu.innerHTML, /mac-bulk-menu-sep/);

  ctrl.menu.querySelector('[data-review-bulk-move]').dispatch('click');
  assert.equal(moved, 1);
  assert.equal(ctrl.isOpen, false);

  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  ctrl.menu.querySelector('[data-review-bulk-clear]').dispatch('click');
  assert.equal(cleared, 1);
  assert.equal(ctrl.isOpen, false);
});

test('Case library bulk dropdown shows assign, export, and delete only when all cases are selected and enforces permissions', async () => {
  const doc = createFakeDoc();
  const hostEl = createFakeEl('div');
  const completeBtn = createFakeEl('button');
  completeBtn.id = 'completeLibraryCases';
  hostEl.append(completeBtn);

  let canAssign = true, canDelete = true;
  let cleared = 0, assigned = 0, exported = 0, deleted = 0;

  const ctrl = createCaseBulkController({
    hostEl,
    beforeEl: completeBtn,
    idPrefix: 'library',
    datasetKey: 'library-cases',
    ariaLabel: '测试用例批量操作',
    onClear: () => { cleared++; },
    getItems: () => [
      { key: 'assign', label: '批量分配', icon: 'assign', visible: canAssign, onClick: async () => { assigned++; } },
      { key: 'export', label: '批量导出', icon: 'export', visible: true, onClick: async () => { exported++; } },
      { key: 'delete', label: '批量删除', icon: 'trash', danger: true, visible: canDelete, onClick: async () => { deleted++; } },
    ],
    doc,
  });

  // Zero or partial selection keeps bulk dropdown hidden
  ctrl.sync({ count: 0, allSelected: false });
  assert.equal(ctrl.dropdown.hidden, true);
  ctrl.sync({ count: 5, allSelected: false });
  assert.equal(ctrl.dropdown.hidden, true);

  // Full selection reveals trigger and menu with assign, export, separator, delete
  ctrl.sync({ count: 31, allSelected: true });
  assert.equal(ctrl.dropdown.hidden, false);
  assert.equal(hostEl.children[0], ctrl.dropdown);
  assert.equal(hostEl.children[1], completeBtn);

  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  assert.equal(ctrl.isOpen, true);
  assert.match(ctrl.menu.innerHTML, /已选 <strong>31<\/strong> 项/);
  assert.match(ctrl.menu.innerHTML, /取消选择/);
  assert.match(ctrl.menu.innerHTML, /批量分配/);
  assert.match(ctrl.menu.innerHTML, /批量导出/);
  assert.match(ctrl.menu.innerHTML, /mac-bulk-menu-sep/);
  assert.match(ctrl.menu.innerHTML, /批量删除/);

  await ctrl.menu.querySelector('[data-library-bulk-assign]').dispatch('click');
  assert.equal(assigned, 1);
  assert.equal(ctrl.isOpen, false);

  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  await ctrl.menu.querySelector('[data-library-bulk-export]').dispatch('click');
  assert.equal(exported, 1);

  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  await ctrl.menu.querySelector('[data-library-bulk-delete]').dispatch('click');
  assert.equal(deleted, 1);

  // Revoking assign & delete leaves only export with no separator
  canAssign = false;
  canDelete = false;
  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  assert.doesNotMatch(ctrl.menu.innerHTML, /批量分配/);
  assert.doesNotMatch(ctrl.menu.innerHTML, /批量删除/);
  assert.doesNotMatch(ctrl.menu.innerHTML, /mac-bulk-menu-sep/);
  assert.match(ctrl.menu.innerHTML, /批量导出/);

  ctrl.menu.querySelector('[data-library-bulk-clear]').dispatch('click');
  assert.equal(cleared, 1);
  assert.equal(ctrl.isOpen, false);
});

test('Case library responsible tab bulk dropdown shows complete action only when all cases are selected and permitted', () => {
  const doc = createFakeDoc();
  const hostEl = createFakeEl('div');
  let canExecute = true;
  let completed = 0, cleared = 0;

  const ctrl = createCaseBulkController({
    hostEl,
    idPrefix: 'library',
    datasetKey: 'library-cases',
    ariaLabel: '测试用例批量操作',
    onClear: () => { cleared++; },
    getItems: () => [
      { key: 'complete', label: '批量完成', icon: 'complete', visible: canExecute, onClick: () => { completed++; } },
    ],
    doc,
  });

  ctrl.sync({ count: 2, allSelected: false });
  assert.equal(ctrl.dropdown.hidden, true);

  ctrl.sync({ count: 164, allSelected: true });
  assert.equal(ctrl.dropdown.hidden, false);
  assert.match(ctrl.dropdown.innerHTML, /<strong>164<\/strong>/);

  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  assert.equal(ctrl.isOpen, true);
  assert.match(ctrl.menu.innerHTML, /已选 <strong>164<\/strong> 项/);
  assert.match(ctrl.menu.innerHTML, /批量完成/);
  assert.doesNotMatch(ctrl.menu.innerHTML, /mac-bulk-menu-sep/);

  ctrl.menu.querySelector('[data-library-bulk-complete]').dispatch('click');
  assert.equal(completed, 1);
  assert.equal(ctrl.isOpen, false);

  canExecute = false;
  ctrl.refreshPermissions();
  assert.equal(ctrl.dropdown.hidden, true);

  canExecute = true;
  ctrl.refreshPermissions();
  ctrl.dropdown.querySelector('.mac-bulk-trigger').dispatch('click');
  ctrl.menu.querySelector('[data-library-bulk-clear]').dispatch('click');
  assert.equal(cleared, 1);
});
