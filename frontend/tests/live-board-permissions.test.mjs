import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {mountWorkBoardDrag} from '../work-board-drag.js';
import {setupTaskGroupActions} from '../task-group-actions.js';
import {setupBugGroupActions} from '../bug-group-actions.js';
import {openTaskGroupCreate, syncGroupDialogPermissions} from '../task-group-create.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const noop = () => {};
const classes = () => ({add: noop, remove: noop});
function useDOM(t, globals) {
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  t.after(() => Object.assign(globalThis, previous));
}

test('revocation cancels the captured pointer and pending paint and blocks a stale board handle', t => {
  const board = new EventTarget(), window = new EventTarget(), document = new EventTarget();
  let editable = true, captured = false, preview, handle, paint = 0, opened = 0;
  const moves = [];
  const target = {parentElement: board, dataset: {macBoardCol: 'fixed'}, classList: classes()};
  const card = {
    dataset: {macBoardId: '2'}, classList: classes(), isConnected: true,
    closest: () => null, getBoundingClientRect: () => ({left: 0, top: 0, width: 48, height: 48}),
    cloneNode: () => ({style: {}, classList: classes(), removeAttribute: noop, setAttribute: noop,
      remove() { preview = null; }}),
  };
  Object.assign(board, {
    classList: classes(), closest: selector => selector === '.board-card' ? card : handle,
    hasPointerCapture: () => captured, setPointerCapture() { captured = true; },
    releasePointerCapture() { captured = false; }, append(node) { preview = node; }, getClientRects: () => [{}],
  });
  document.elementFromPoint = () => ({closest: () => target});
  useDOM(t, {window, document, requestAnimationFrame: () => 1, cancelAnimationFrame: noop});
  const drag = mountWorkBoardDrag(board, {
    getScope: () => 'task/1', canMove: () => editable,
    move: (...args) => moves.push(args), chooseStatus: () => opened++,
  });
  const pointer = (node, type, clientX) => node.dispatchEvent(Object.assign(new Event(type),
    {pointerId: 4, isPrimary: true, button: 0, clientX, clientY: 10}));
  pointer(board, 'pointerdown', 2);
  pointer(window, 'pointermove', 100);
  assert.ok(preview && captured);
  assert.equal(drag.deferPaint(() => paint++), true);
  editable = false;
  drag.cancel();
  assert.equal(preview, null);
  assert.equal(captured, false);
  assert.equal(paint, 0);
  handle = {closest: () => card};
  board.dispatchEvent(new Event('click'));
  assert.equal(opened, 0);
  editable = true;
  pointer(window, 'pointerup', 100);
  assert.deepEqual(moves, []);
  board.dispatchEvent(new Event('click'));
  assert.equal(opened, 1);
  pointer(board, 'pointerdown', 2);
  pointer(window, 'pointermove', 100);
  pointer(window, 'pointerup', 100);
  assert.deepEqual(moves, [[2, 'fixed']]);
});

test('dropping edit permission invalidates a queued bug move even if permission returns before dispatch', async () => {
  let editable = true;
  const sent = [], cancelled = [];
  const boardDragControllers = new Map(['taskInlineBoardPane','bugInlineBoardPane','task','bug']
    .map(key => [key, {cancel: () => cancelled.push(key)}]));
  const state = {token: 'account', bugs: [{id: 2, project_id: 9, status: 'new'}], bugBoard: []};
  const ctx = vm.createContext({
    state, boardDragControllers, canEditFieldValues: () => editable, createProjectRequestContext: () => ({projectID: 9, isCurrent: () => true}),
    elements: {taskBoardColumns: 'task', bugBoardColumns: 'bug'}, document: {getElementById: key => key},
    workItemStatusLookup: () => item => item.status, renderBugs: noop, renderBugBoard: noop, boardStatusRevision: {bug: 0},
    commitBugListWrite(bugs) { state.bugs = bugs; }, saveWorkspaceBootstrapCache: noop, refreshProjectWork: async () => {},
    bugMutationQueues: new Map(), showAppToast: noop, api: async (path, {body}) => {
      sent.push([path, body.status]);
      return {bug: {...state.bugs[0], ...body}};
    },
  });
  const queue = app.indexOf('function enqueueBugMutation(');
  vm.runInContext(app.slice(queue, app.indexOf('\n}', queue) + 2), ctx);
  vm.runInContext(app.slice(app.indexOf('const boardMoves ='), app.indexOf('function boardViewScope(')), ctx);
  const oldMove = ctx.moveBoardWorkItem('bug', 2, 'fixed');
  assert.equal(ctx.pendingBoardMove('bug', 2), 'fixed');
  editable = false;
  ctx.syncBoardPermissions();
  assert.equal(cancelled.length, 4);
  assert.equal(ctx.pendingBoardMove('bug', 2), '');
  const blocked = ctx.moveBoardWorkItem('bug', 2, 'closed');
  editable = true;
  const newMove = ctx.moveBoardWorkItem('bug', 2, 'in_progress');
  assert.deepEqual(await Promise.all([oldMove, blocked, newMove]), [false, false, true]);
  assert.deepEqual(sent, [['/api/v1/bugs/2/status', 'in_progress']]);
  assert.equal(state.bugs[0].status, 'in_progress');
});

for (const [kind, setup] of [['task', setupTaskGroupActions], ['bug', setupBugGroupActions]]) {
  test(kind + ' group controls withdraw an open menu and a drag and guard keyboard reorder', async t => {
    let editable = true, removed = false;
    const listeners = {}, writes = [], actions = {'[data-delete]': {}, '[data-rename]': {}, button: {focus: noop}};
    const menu = {style: {}, setAttribute: noop, querySelector: key => actions[key], remove() { removed = true; }};
    const document = {
      addEventListener(name, handler) { listeners[name] = handler; }, createElement: () => menu,
      querySelectorAll: () => [], body: {append: noop}, activeElement: null,
    };
    useDOM(t, {document, window: new EventTarget(), innerWidth: 900, innerHeight: 640});
    const groups = [1, 2].map(id => ({id, [kind + '_list_id']: 5}));
    const group = setup({
      context: () => ({userID: 8, projectID: 9, listID: 5, groups, tasks: [], bugs: [], editable}),
      api: async (path, options) => { writes.push([path, options.body?.ids]); return {}; },
      updated: noop, toast: assert.fail,
    });
    const target = {closest: () => target, classList: classes(), setAttribute: noop, getAttribute: noop,
      getBoundingClientRect: () => ({}), dataset: {[kind+'GroupMore']: 1, [kind+'GroupDrag']: 1, [kind+'GroupHeading']: 2}};
    const event = {target, preventDefault: noop, dataTransfer: {setData: noop}, altKey: true, key: 'ArrowDown'};
    listeners.click(event);
    editable = false;
    group.syncPermissions();
    assert.equal(removed, true);
    assert.equal(group.controls(groups[0]).handle, '');
    await actions['[data-delete]'].onclick();
    listeners.keydown(event);
    editable = true;
    listeners.dragstart(event);
    editable = false;
    group.syncPermissions();
    editable = true;
    listeners.drop(event);
    assert.deepEqual(writes, []);
    assert.match(group.controls(groups[0]).handle, /draggable="true"/);
    listeners.keydown(event);
    assert.deepEqual(writes, [[`/api/v1/projects/9/${kind}-groups/order`, [2, 1]]]);
  });
}

test('an open group dialog preserves its draft but cannot submit after revocation', async t => {
  let editable = true;
  const saved = [], input = {focus: noop}, submit = {}, form = {}, error = {};
  const fields = {input, form, '[type="submit"]': submit, '[role="alert"]': error};
  const dialog = {querySelector: key => fields[key], querySelectorAll: () => [], setAttribute: noop, remove: noop,
    addEventListener(event, fn) { if (event === 'close') this.close = fn; }, showModal: noop};
  useDOM(t, {document: {querySelector: noop, createElement: () => dialog, body: {append: noop}}});
  openTaskGroupCreate({canEdit: () => editable, onSave: name => saved.push(name)});
  input.value = 'QA';
  editable = false;
  syncGroupDialogPermissions();
  assert.ok(input.disabled && submit.disabled);
  await form.onsubmit({preventDefault: noop});
  assert.deepEqual(saved, []);
  editable = true;
  syncGroupDialogPermissions();
  assert.equal(submit.disabled, false);
  await form.onsubmit({preventDefault: noop});
  assert.deepEqual(saved, ['QA']);
});
