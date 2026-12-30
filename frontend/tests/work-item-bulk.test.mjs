import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRangeSelection, createWorkItemBulkController } from '../work-item-bulk.js';

test('computeRangeSelection selects and deselects inclusive ranges cleanly', () => {
  const order = [10, 20, 30, 40, 50];
  const r1 = computeRangeSelection(order, 20, 40, true, new Set([20]));
  assert.deepEqual([...r1].sort((a, b) => a - b), [20, 30, 40]);

  const r2 = computeRangeSelection(order, 40, 10, true, new Set([40]));
  assert.deepEqual([...r2].sort((a, b) => a - b), [10, 20, 30, 40]);

  const r3 = computeRangeSelection(order, 20, 30, false, new Set([10, 20, 30, 40]));
  assert.deepEqual([...r3].sort((a, b) => a - b), [10, 40]);
});

// Exercise the controller through actual checkbox and menu handlers without a browser dependency.
function bulkFixture(kind, getOptions, onApply, options = {}) {
  const panels = {};
  function element(dataset = {}) {
    return {
      dataset, style: {}, classList: { add() {}, remove() {}, toggle() {} },
      setAttribute() {}, replaceChildren() { this.innerHTML = ''; },
      addEventListener(event, handler) { this['on' + event] = handler; },
      getBoundingClientRect: () => ({ left: 80, right: 256, top: 60, bottom: 90 }),
      querySelector(selector) {
        if (selector === '[data-bulk-export]') return this.exportButton;
        if (selector === '[data-bulk-delete]') return this.deleteButton;
        return selector === '.mac-bulk-trigger' ? this.trigger : null;
      },
      querySelectorAll(selector) {
        if (selector.includes('[data-bulk-sub]')) return this.actions;
        if (selector.includes('[data-sub-action]')) return this.options;
        return [];
      },
      set innerHTML(html) {
        this.html = html;
        this.trigger = html.includes('mac-bulk-trigger') ? element() : null;
        this.exportButton = html.includes('data-bulk-export') ? element() : null;
        this.deleteButton = html.includes('data-bulk-delete') ? element() : null;
        this.actions = [...html.matchAll(/data-bulk-sub="(\w+)"/g)].map(([, bulkSub]) => element({ bulkSub }));
        this.options = [...html.matchAll(/data-sub-action="(\w+)" data-sub-value="([^"]+)"( disabled)?/g)]
          .map(([, subAction, subValue, disabled]) => ({ ...element({ subAction, subValue }), disabled: !!disabled }));
      },
    };
  }
  const doc = {
    body: { append(node) { panels[node.className] = node; node.isConnected = true; } },
    addEventListener() {}, createElement: () => element(),
  };
  const rows = [10, 20, 30].map(id => {
    const row = element({ [kind + 'Id']: String(id) });
    const cell = element();
    row.querySelector = () => cell;
    cell.querySelector = () => row.box;
    cell.prepend = box => { row.box = box; box.closest = () => row; };
    return row;
  });
  const table = element();
  const header = element();
  header.prepend = box => { header.box = box; };
  header.querySelector = () => header.box;
  table.querySelector = selector => selector.startsWith('thead th') ? header : header.box;
  table.querySelectorAll = selector => selector.includes('input') ? rows.map(row => row.box) : rows;
  doc.querySelectorAll = selector => selector.startsWith('input') ? [header.box, ...rows.map(row => row.box)] : rows;
  const controller = createWorkItemBulkController({ doc, kind, getOptions, onApply, ...options });
  controller.syncTable(table);
  const bar = panels['mac-bulk-dropdown'], menu = panels['mac-bulk-menu'], sub = panels['mac-bulk-submenu'];
  const event = { stopPropagation() {} };
  function check(index) {
    const box = rows[index].box;
    box.checked = true;
    box.onclick(event);
  }
  check(0);
  return {
    bar, menu, sub, rows, header, check, selected: controller.selectedIDs, syncPermissions: controller.syncPermissions,
    open: () => bar.trigger.onclick(event),
    submenu: action => menu.actions.find(button => button.dataset.bulkSub === action).onclick(event),
    move: () => menu.actions.find(button => button.dataset.bulkSub === 'move').onclick(event),
  };
}

test('live revocation closes active bulk submenus and disables selection until access returns', async () => {
  for (const kind of ['task', 'bug']) {
    let editable = true;
    const calls = [];
    const ui = bulkFixture(kind, () => ({
      canEdit: editable, canDelete: false, priorities: [{ value: 'high', label: '高' }],
    }), (...args) => calls.push(args), { getSelectableIDs: () => editable ? null : new Set() });
    ui.open();
    ui.submenu('priority');
    const stale = ui.sub.options[0];
    editable = false;
    ui.syncPermissions();
    assert.equal(ui.menu.hidden && ui.sub.hidden && ui.bar.hidden, true);
    assert.equal(ui.header.box.disabled, true);
    assert.ok(ui.rows.every(row => row.box.disabled && !row.box.checked));
    assert.deepEqual(ui.selected(), []);
    editable = true;
    ui.syncPermissions();
    assert.equal(ui.header.box.disabled, false);
    ui.check(1);
    await stale.onclick();
    assert.deepEqual(calls, []);
    ui.open();
    ui.submenu('priority');
    await ui.sub.options[0].onclick();
    assert.deepEqual(calls, [['priority', 'high', [20]]]);
  }
});

test('delete-only access restricts select-all and shift ranges to eligible rows and rechecks stale actions', async () => {
  let eligible = null;
  const calls = [];
  const ui = bulkFixture('bug', () => ({ canEdit: !eligible, canDelete: true }), null, {
    getSelectableIDs: () => eligible,
    onDelete: ids => calls.push(ids),
  });
  ui.check(1);
  ui.open();
  const stale = ui.menu.deleteButton;
  eligible = new Set([10, 30]);
  ui.syncPermissions();
  await stale.onclick({ currentTarget: stale });
  assert.deepEqual(calls, []);
  assert.deepEqual(ui.selected(), [10]);
  assert.equal(ui.rows[1].box.disabled, true);
  ui.check(0);
  ui.rows[2].box.checked = true;
  ui.rows[2].box.onclick({ shiftKey: true, stopPropagation() {} });
  assert.deepEqual(ui.selected(), [10, 30]);
  ui.header.box.checked = true;
  ui.header.box.onchange();
  assert.deepEqual(ui.selected(), [10, 30]);
  ui.open();
  await ui.menu.deleteButton.onclick({ currentTarget: ui.menu.deleteButton });
  assert.deepEqual(calls, [[10, 30]]);
});

test('withdrawn assignment cannot be triggered from a stale submenu before re-render', async () => {
  for (const kind of ['task', 'bug']) {
    const opts = { canAssign: true, members: [{ value: '7', label: '张三' }] };
    const calls = [];
    const ui = bulkFixture(kind, () => opts, (...args) => calls.push(args));
    ui.open();
    ui.submenu('assignee');
    opts.canAssign = false;
    await ui.sub.options[0].onclick();
    ui.open();
    assert.doesNotMatch(ui.menu.html, /批量指派/);
    assert.deepEqual(calls, []);
  }
});

test('bulk move is opt-in, task-only, and sits between assignment and deletion', () => {
  for (const [kind, canMove] of [['bug', true], ['task', false], ['task', undefined], ['task', true]]) {
    const ui = bulkFixture(kind, () => ({ canMove, members: [{ value: '1', label: '成员' }] }));
    ui.open();
    if (kind === 'task' && canMove) assert.match(ui.menu.html, /批量指派.*批量移动.*批量删除/);
    else assert.doesNotMatch(ui.menu.html, /批量移动/);
  }
});

test('move-only permissions show an empty menu, then fresh, escaped folder paths and disabled current lists', async () => {
  const opts = { canEdit: false, canDelete: false, canMove: true, moveLists: [] };
  const calls = [];
  const ui = bulkFixture('task', ids => {
    assert.deepEqual(ids, [10]);
    return opts;
  }, (...args) => calls.push(args));
  ui.open();
  ui.move();
  assert.match(ui.sub.html, /暂无可移动到的任务清单/);
  assert.equal(ui.sub.options.length, 0);
  opts.moveLists = [{ value: '9', group: '2025', label: '版本 <A>', disabled: true }];
  ui.move();
  assert.match(ui.sub.html, /暂无其他清单/);
  opts.moveLists = [
    { value: '9', group: '2025', label: '版本 <A>', disabled: true },
    { value: '10', group: '2026 & 以后', label: '版本 <A>' },
  ];
  ui.move();
  assert.match(ui.sub.html, /2025.*版本 &lt;A>.*已在此清单.*2026 &amp; 以后.*版本 &lt;A>/);
  assert.equal(ui.sub.options[0].disabled, true);
  await ui.sub.options[0].onclick();
  opts.moveLists = [];
  await ui.sub.options[1].onclick();
  assert.deepEqual(calls, []);
  assert.deepEqual(ui.selected(), [10]);
});

test('a move submits all IDs once, preserves failed selections and clears only submitted IDs on success', async () => {
  const pending = Promise.withResolvers();
  const calls = [];
  const ui = bulkFixture('task', () => ({ canMove: true, moveLists: [{ value: '17', label: '发布' }] }),
    (...args) => { calls.push(args); return calls.length === 1 ? false : pending.promise; });
  ui.check(1);
  ui.open();
  ui.move();
  await ui.sub.options[0].onclick();
  assert.deepEqual(ui.selected(), [10, 20]);
  ui.open();
  ui.move();
  const submitted = ui.sub.options[0].onclick();
  ui.check(2);
  pending.resolve(true);
  await submitted;
  assert.deepEqual(calls, [['move', '17', [10, 20]], ['move', '17', [10, 20]]]);
  assert.deepEqual(ui.selected(), [30]);
  assert.deepEqual(ui.rows.map(row => row.box.checked), [false, false, true]);
});

test('bulk export is opt-in, sits above the delete separator, preserves selection, and rechecks live access', async () => {
  for (const kind of ['task', 'bug']) {
    let allowExport = true;
    const exported = [];
    const ui = bulkFixture(kind, () => ({
      canEdit: true,
      canAssign: true,
      canMove: kind === 'task',
      canExport: allowExport,
      canDelete: true,
      members: [{ value: '1', label: '成员' }],
    }), null, {
      onExport: async ids => { exported.push(ids); return true; },
    });
    ui.check(1);
    ui.open();
    if (kind === 'task') assert.match(ui.menu.html, /批量指派.*批量移动.*批量导出.*mac-bulk-menu-sep.*批量删除/s);
    else assert.match(ui.menu.html, /批量指派.*批量导出.*mac-bulk-menu-sep.*批量删除/s);

    const btn = ui.menu.exportButton;
    await btn.onclick({ currentTarget: btn });
    assert.deepEqual(exported, [[10, 20]]);
    assert.deepEqual(ui.selected(), [10, 20], 'non-destructive export must keep selection intact');

    // Stale button after scope change must not export
    ui.open();
    const stale = ui.menu.exportButton;
    allowExport = false;
    await stale.onclick({ currentTarget: stale });
    assert.deepEqual(exported, [[10, 20]]);
    ui.open();
    assert.doesNotMatch(ui.menu.html, /批量导出/);
  }
});

test('export-only view permissions allow opening the bulk menu and exporting without edit rights', async () => {
  const exported = [];
  const ui = bulkFixture('bug', () => ({
    canEdit: false,
    canAssign: false,
    canDelete: false,
    canExport: true,
  }), null, {
    onExport: async ids => { exported.push(ids); return true; },
  });
  assert.equal(ui.bar.hidden, false);
  ui.open();
  assert.match(ui.menu.html, /批量导出/);
  assert.doesNotMatch(ui.menu.html, /批量删除|批量改状态/);
  await ui.menu.exportButton.onclick({ currentTarget: ui.menu.exportButton });
  assert.deepEqual(exported, [[10]]);
});
