import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const fn = name => {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\nfunction ', start + 10));
};
const clickStart = source.indexOf('on(elements.bugColumnMenu, "click"');
const clickSource = source.slice(clickStart, source.indexOf('\non(elements.bugColumnMenu, "pointerdown"', clickStart));

for (const previouslyDeleted of [false, true]) test(`actual version toggle preserves the last click on refresh and fresh login (previously deleted: ${previouslyDeleted})`, () => {
  const data = new Map();
  const create = () => {
    const ctx = vm.createContext({linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, 
      state: { user: { id: 7 }, activeProjectId: 9 },
      canManageFields: () => true,
      localStorage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) },
      document: { getElementById: () => null },
      bugColumnDefinitions: { name: {}, version: {} }, bugDefaultColumnKeys: ['name', 'version'],
      bugColumnOrder: ['name', 'version'], bugColumnVisibility: new Set(['name']), bugDeletedColumns: new Set(),
      elements: {}, applyBugColumnVisibility() {}, initializeGlobalColumnResizers() {}, syncBugColumnMenuFromHeaders() {},
      on(_element, _type, callback) { this.click = callback; },
    });
    for (const name of ['persistFieldLayout', 'bugFieldConfigurationStorageKey', 'normalizeBugFieldConfiguration', 'normalizeBugColumnOrder', 'saveBugFieldConfiguration', 'loadBugFieldConfiguration']) vm.runInContext(fn(name), ctx);
    // Capture the same delegated event handler used by the page.
    ctx.on = (_element, _type, callback) => { ctx.click = callback; };
    vm.runInContext(clickSource, ctx);
    return ctx;
  };
  const event = {
    target: { closest: selector => selector.includes('visibility') ? { closest: () => ({ dataset: { bugColumnKey: 'version' } }) } : null },
    preventDefault() {}, stopPropagation() {},
  };
  let current = create();
  if (previouslyDeleted) {
    current.bugDeletedColumns.add('version');
    current.saveBugFieldConfiguration();
    current.loadBugFieldConfiguration();
  }
  for (const visible of [true, false, true]) {
    current.click(event);
    current = create(); current.loadBugFieldConfiguration();
    assert.equal(current.bugColumnVisibility.has('version'), visible);
    assert.equal(current.bugDeletedColumns.has('version'), false);
    current.state.user = null; current.loadBugFieldConfiguration();
    current.state.user = { id: 7 }; current.loadBugFieldConfiguration();
    assert.equal(current.bugColumnVisibility.has('version'), visible);
  }
});

test('a previously saved explicit show overrides the obsolete deletion marker', () => {
  const configuration = { order: ['name', 'version'], visibleKeys: ['name', 'version'], deletedKeys: ['version'] };
  const ctx = vm.createContext({linkedBugVersionFields:()=>[], projectFieldNameConflict:()=>false, 
    state: { user: { id: 7 }, activeProjectId: 9 },
    localStorage: { getItem: () => JSON.stringify(configuration) },
    bugColumnDefinitions: { name: {}, version: {} }, bugDefaultColumnKeys: ['name', 'version'],
    bugColumnOrder: [], bugColumnVisibility: new Set(), bugDeletedColumns: new Set(),
    saveBugFieldConfiguration() { configuration.deletedKeys = [...ctx.bugDeletedColumns]; },
  });
  for (const name of ['bugFieldConfigurationStorageKey', 'normalizeBugFieldConfiguration', 'loadBugFieldConfiguration']) vm.runInContext(fn(name), ctx);
  ctx.loadBugFieldConfiguration();
  assert.equal(ctx.bugColumnVisibility.has('version'), true);
  assert.equal(ctx.bugDeletedColumns.has('version'), false);
  assert.deepEqual(configuration.deletedKeys, []);
  // A deleted field without an explicit show must stay deleted.
  configuration.visibleKeys = ['name'];
  configuration.deletedKeys = ['version'];
  ctx.loadBugFieldConfiguration();
  assert.equal(ctx.bugColumnVisibility.has('version'), false);
  assert.equal(ctx.bugDeletedColumns.has('version'), true);
  // Newly introduced default visibility also must not revive deleted columns.
  configuration.order = ['name'];
  ctx.loadBugFieldConfiguration();
  assert.equal(ctx.bugColumnVisibility.has('version'), false);
});

test('field visibility cannot be changed without field management permission', () => {
  let click;
  const visible = new Set(['name']);
  const context = vm.createContext({
    on: (_element, _type, callback) => { click = callback; }, elements: {},
    canManageFields: () => false, bugColumnVisibility: visible,
  });
  vm.runInContext(clickSource, context);
  click({target: {closest() { throw new Error('unauthorized click reached field mutation'); }}});
  assert.deepEqual([...visible], ['name']);
});

test('confirming the current field layout persists selection before a layout refresh failure', async () => {
  let saved = false;
  let picker;
  const events = [];
  const ctx = vm.createContext({
    elements: {}, state: {bugs: []}, canManageFields: () => true, canReorderFields: () => true,
    closeTaskFieldConfig() {}, closeBugColumnMenu() {},
    createProjectRequestContext: () => ({projectID: 9, isCurrent: () => true}),
    openFieldLayoutPicker: options => { picker = options; },
    taskCreatedFields: [{id: 'release', title: '发布批次', bugCenterAttached: false}],
    bugColumnOrder: ['name', 'version'], bugColumnVisibility: new Set(['name']),
    registerAttachedTaskCustomFields() {}, registerAttachedBugCustomFields() {}, saveTaskCustomFields() {},
    saveBugFieldConfiguration: () => { saved = true; events.push('persist'); },
    renderBugs: () => events.push('render'), applyBugColumnVisibility() {}, syncBugColumnMenuFromHeaders() {},
    initializeGlobalColumnResizers() { throw new Error('layout failed'); },
  });
  vm.runInContext(fn('openWorkItemFieldLayout'), ctx);
  ctx.openWorkItemFieldLayout('bug', 'list', null);
  await assert.rejects(picker.save(['name', 'version', 'custom:release']), /layout failed/);
  assert.equal(saved, true, 'last operation must be stored before rendering');
  assert.deepEqual(events, ['persist', 'render']);
  assert.equal(ctx.bugColumnVisibility.has('version'), true);
  assert.equal(ctx.bugColumnVisibility.has('custom:release'), true);
  assert.equal(ctx.taskCreatedFields[0].bugCenterAttached, true);
});
