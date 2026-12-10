# Defect List Title Editing and Toolbar More Menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the defect-list title directly editable while preserving the adjacent detail hit area, and replace the defect rich-text toolbar scrollbar with a fixed More menu containing task-list and alignment commands.

**Architecture:** Reuse the existing defect-table inline-edit state and save pipeline for the title instead of creating a second editor. Extend the shared `createBugRichTextEditor` picker lifecycle with one More picker so create, edit, and detail editors all receive identical behavior, then update the shared UI stylesheet and regression contracts.

**Tech Stack:** Vanilla JavaScript ES modules, DOM APIs, CSS, Node.js built-in test runner.

---

### Task 1: Make the defect-list title use the existing inline-edit pipeline

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:29985-30110`
- Modify: `frontend/app.js:11364-11393`
- Modify: `frontend/app.js:11677-11716`
- Modify: `frontend/styles-ui-system.css:10928-10958`

- [ ] **Step 1: Write the failing title interaction tests**

Replace the old non-editable-name assertions and add the click-routing contract:

```js
test("defect title text edits inline while the trailing blank area opens detail", async () => {
  const cellBody = extractFunctionBody(appJs, /function\s+renderBugFixedFieldCell\s*\([^)]*\)\s*\{/);
  const renderCell = new Function(`return function renderBugFixedFieldCell(key, row, bug, dependencies = {}) {${cellBody}}`)();
  const identity = value => String(value ?? "");
  const markup = renderCell("name", { number: "100000", name: "标题" }, { id: 1 }, {
    escapeHTML: identity,
    escapeAttribute: identity,
  });
  assert.match(markup, /data-bug-inline-field="name"/);
  assert.match(markup, /data-bug-detail-trigger/);

  const clickBody = extractFunctionBody(appJs, /async\s+function\s+handleBugRowsClick\s*\([^)]*\)\s*\{/);
  const handleClick = new Function(`return async function handleBugRowsClick(event, dependencies = {}) {${clickBody}}`)();
  const calls = [];
  const rows = { contains: () => true };
  const eventFor = target => ({
    target,
    button: 0,
    defaultPrevented: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() {},
    stopPropagation() {},
  });
  await handleClick(eventFor({ closest: selector => selector === "[data-bug-inline-field]" ? { dataset: { bugId: "1", bugInlineField: "name" } } : null }), {
    rows,
    contextMenu: { contains: () => false },
    startInline: trigger => calls.push(["edit", trigger.dataset.bugId]),
    openDetail: id => calls.push(["detail", id]),
  });
  assert.deepEqual(calls, [["edit", "1"]]);
});
```

- [ ] **Step 2: Run the focused UI contract and verify it fails**

Run:

```powershell
node --test --test-name-pattern="defect title text edits inline" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the name markup does not contain `data-bug-inline-field="name"`.

- [ ] **Step 3: Render the title text as an edit button beside the existing detail hit area**

Change the `key === "name"` branch in `renderBugFixedFieldCell` to:

```js
if (key === "name") {
  if (!Number.isSafeInteger(editableBugID) || editableBugID <= 0) return cell(escapeText(row.name));
  const id = escapeValue(editableBugID);
  return cell(
    `<div class="bug-list-name-cell"><button class="bug-list-name-text bug-table-inline-editable" type="button" data-bug-inline-field="name" data-bug-id="${id}" aria-label="编辑缺陷标题">${escapeText(row.name)}</button><button id="bug-detail-trigger-${id}" class="bug-list-detail-hit-area" type="button" data-bug-detail-trigger data-bug-id="${id}" data-bug-context-id="${id}" aria-controls="bugDetailDrawer" aria-expanded="${dependencies.detailOpen === true ? "true" : "false"}" aria-label="查看缺陷 ${escapeValue(row.number)} 详情"></button></div>`,
    "bug-table-inline-cell",
    ` data-bug-context-id="${id}"`,
  );
}
```

Keep `handleBugRowsClick` ordering unchanged so `[data-bug-inline-field]` wins before `[data-bug-detail-trigger]`. Update `.bug-list-name-text` with `padding: 0; border: 0; background: transparent; cursor: text; text-align: left;` while retaining ellipsis and inherited font.

- [ ] **Step 4: Run the focused title test and verify it passes**

Run:

```powershell
node --test --test-name-pattern="defect title text edits inline" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS.

- [ ] **Step 5: Commit the title trigger change**

```powershell
git add -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "fix: edit defect title from title text"
```

### Task 2: Save a changed title on Enter or outside click and restore a failed draft

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:30027-30098`
- Modify: `frontend/app.js:11677-11694`
- Verify: `frontend/app.js:11730-11761`
- Verify: `frontend/app.js:11936-11964`

- [ ] **Step 1: Add failing outside-save and failure-retention tests**

Add tests around `handleBugTableInlineOutsidePointerdown`:

```js
test("defect title saves on outside pointerdown instead of canceling", async () => {
  const body = extractFunctionBody(appJs, /function\s+handleBugTableInlineOutsidePointerdown\s*\([^)]*\)\s*\{/);
  const handleOutside = new Function(`return function handleBugTableInlineOutsidePointerdown(event, dependencies = {}) {${body}}`)();
  const input = { value: "新标题", closest: () => null };
  const rows = { contains: () => false, querySelector: () => input };
  const calls = [];
  const handled = handleOutside({ target: { closest: () => null } }, {
    rows,
    edit: { bugID: 1, fieldKey: "name", saving: false },
    documentRef: { getElementById: () => null },
    save: editor => calls.push(["save", editor.value]),
    cancel: () => calls.push(["cancel"]),
  });
  assert.equal(handled, true);
  assert.deepEqual(calls, [["save", "新标题"]]);
});
```

Retain the existing `saveBugTableInlineEdit` rejection assertions that keep `bugTableInlineEdit`, re-enable the input, and focus the same draft.

- [ ] **Step 2: Run the outside-save test and verify it fails**

Run:

```powershell
node --test --test-name-pattern="defect title saves on outside pointerdown" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the handler currently calls `cancelBugTableInlineEdit`.

- [ ] **Step 3: Route title outside clicks to the existing save function**

In `handleBugTableInlineOutsidePointerdown`, inject `save` and branch only for the title:

```js
const save = dependencies.save || saveBugTableInlineEdit;
if (edit.fieldKey === "name") {
  void save(input);
  return true;
}
const cancel = dependencies.cancel || cancelBugTableInlineEdit;
cancel();
return true;
```

Do not change unchanged single-select cancellation or platform multi-select outside-save behavior. Keep the existing Enter listener as the title keyboard-save path, and keep `saveBugTableInlineEdit` failure recovery as the draft/focus path.

- [ ] **Step 4: Run the inline-edit regression group**

Run:

```powershell
node --test --test-name-pattern="defect title|defect inline|outside click" frontend/tests/ui-design-system.test.mjs
```

Expected: all matching tests PASS.

- [ ] **Step 5: Commit the title save behavior**

```powershell
git add -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "fix: save defect title on outside click"
```

### Task 3: Add the shared rich-text More picker

**Files:**
- Modify: `frontend/tests/bug-rich-text.test.mjs:824-920`
- Modify: `frontend/tests/bug-rich-text.test.mjs:1355-1386`
- Modify: `frontend/bug-rich-text.js:506-588`
- Modify: `frontend/bug-rich-text.js:1130-1468`
- Modify: `frontend/bug-rich-text.js:1470-1806`
- Modify: `frontend/bug-rich-text.js:1868-1940`

- [ ] **Step 1: Replace the old alignment-picker expectations with failing More-menu tests**

Add a test that asserts the exact visible and overflow actions:

```js
test("keeps list buttons visible and moves task-list plus alignment into More", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  assert.ok(harness.control("ordered-list"));
  assert.ok(harness.control("unordered-list"));
  assert.equal(harness.control("task-list"), null);
  assert.equal(harness.control("alignment"), null);

  const trigger = harness.control("more");
  const menu = harness.toolbar.querySelector('[data-bug-rich-text-more-menu="more"]');
  const actions = menu.querySelectorAll("[data-bug-rich-text-more-action]")
    .map(option => option.getAttribute("data-bug-rich-text-more-action"));
  assert.equal(trigger.getAttribute("aria-haspopup"), "menu");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.deepEqual(actions, ["task-list", "align-left", "align-center", "align-right"]);
  editor.destroy();
});
```

Add execution and lifecycle assertions: opening portals the menu to `document.body`, clicking task-list issues `insertText` with `☐ `, clicking center issues `justifyCenter`, opening another picker closes More, outside mousedown and Escape close it, `setDisabled(true)` closes it, and `destroy()` leaves `listenerCount()` at zero.

- [ ] **Step 2: Run rich-text tests and verify the new contract fails**

Run:

```powershell
node --test frontend/tests/bug-rich-text.test.mjs
```

Expected: FAIL because `data-rich-text-action="more"` and its menu do not exist.

- [ ] **Step 3: Define one More control and its four menu actions**

Add the ellipsis icon and replace the task-list/alignment toolbar definitions:

```js
TOOLBAR_MARKUP.more = '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="4" cy="9" r="1" fill="currentColor" stroke="none"/><circle cx="9" cy="9" r="1" fill="currentColor" stroke="none"/><circle cx="14" cy="9" r="1" fill="currentColor" stroke="none"/></svg>';

const MORE_MENU_ACTIONS = [
  { action: "task-list", label: "任务列表", markup: TOOLBAR_MARKUP.taskList },
  { action: "align-left", label: "左对齐" },
  { action: "align-center", label: "居中对齐" },
  { action: "align-right", label: "右对齐" },
];

// In TOOLBAR_CONTROLS after unordered-list:
{ kind: "more-picker", action: "more", label: "更多", markup: TOOLBAR_MARKUP.more, options: MORE_MENU_ACTIONS, groupStart: true },
```

Remove the direct `task-list`, `alignment`, `outdent`, and `indent` toolbar definitions; the latter two remain omitted per the approved four-item More menu.

- [ ] **Step 4: Implement More with the existing picker portal lifecycle**

Add `morePickers`, `openMorePicker`, `setMorePickerOpen`, and `closeMorePickers` beside the existing picker collections. Include `morePickers` in `pickerCollections()`, `containsOpenPickerMenu`, repositioning, outside-click, Escape, disabled, and destroy paths. Every existing picker open function must call `closeMorePickers()`.

In the toolbar construction loop, create the picker with this DOM contract:

```js
const picker = doc.createElement("div");
const menu = doc.createElement("div");
picker.classList.add("bug-rich-text-more-picker");
control.classList.add("bug-rich-text-more-trigger");
control.setAttribute("type", "button");
control.setAttribute("aria-haspopup", "menu");
control.setAttribute("aria-expanded", "false");
control.innerHTML = definition.markup;
menu.classList.add("bug-rich-text-more-menu");
menu.setAttribute("data-bug-rich-text-more-menu", definition.action);
menu.setAttribute("role", "menu");
menu.setAttribute("hidden", "");
```

For each option, set `data-bug-rich-text-more-action`, a Chinese accessible label, `role="menuitem"` for task-list and `role="menuitemradio"` for alignments. On activation, close More, restore the saved selection, call `runAction(option, optionAction)`, and update alignment `aria-checked` for the three radio choices. Use ArrowUp/ArrowDown/Home/End, Enter/Space, and Escape behavior matching `wireRadioPicker`.

- [ ] **Step 5: Run rich-text tests and verify they pass**

Run:

```powershell
node --test frontend/tests/bug-rich-text.test.mjs
```

Expected: all tests PASS with the former alignment-trigger assertions replaced by More-menu assertions.

- [ ] **Step 6: Commit the shared More-menu behavior**

```powershell
git add -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
git commit -m "feat: add defect rich text more menu"
```

### Task 4: Remove the toolbar scrollbar and style the fixed More menu

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:25884-26370`
- Modify: `frontend/styles-ui-system.css:8293-8420`
- Modify: `frontend/styles-ui-system.css:8560-8710`

- [ ] **Step 1: Change CSS regression tests to the approved no-scroll layout**

Replace assertions requiring `overflow-x:auto` with:

```js
const toolbar = declarationsForExactSelector(uncommentedSystemCss, "body.ui-a-theme .bug-rich-text-toolbar").at(-1);
assert.equal(declarationValue(toolbar, "overflow-x"), "hidden");
assert.equal(declarationValue(toolbar, "overflow-y"), "visible");
assert.match(systemCss, /\.bug-rich-text-more-picker\s*\{[^}]*margin-left:\s*auto[^}]*flex:\s*0 0 auto/s);
assert.match(systemCss, /\.bug-rich-text-more-menu\s*\{[^}]*width:\s*132px[^}]*box-shadow:/s);
```

Remove width/group-divider assertions for direct `task-list`, `alignment`, `outdent`, and `indent` controls. Add assertions for a 28px More trigger and a four-row menu with `[hidden] { display: none; }` plus fixed portal authority.

- [ ] **Step 2: Run the focused toolbar CSS tests and verify they fail**

Run:

```powershell
node --test --test-name-pattern="defect rich-text|simplified balanced defect" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL on the old horizontal-scroll and direct alignment/task-list contracts.

- [ ] **Step 3: Apply the no-scroll toolbar and compact More styles**

Use the shared toolbar rule:

```css
body.ui-a-theme .bug-rich-text-toolbar {
  display: flex;
  box-sizing: border-box;
  flex-wrap: nowrap;
  height: 44px;
  min-height: 44px;
  align-items: center;
  padding: 0 8px;
  gap: 2px;
  overflow-x: hidden;
  overflow-y: visible;
  border-bottom: 1px solid #e7ebf0;
  background: #fff;
}

body.ui-a-theme .bug-rich-text-more-picker {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  margin-left: auto;
  padding-left: 6px;
  background: #fff;
}

body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-more-trigger {
  width: 28px;
  min-width: 28px;
  padding: 0;
}

body.ui-a-theme .bug-rich-text-more-menu {
  position: absolute;
  z-index: 3101;
  width: 132px;
  padding: 4px;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  background: #fff;
  box-shadow: 0 8px 20px rgba(30, 57, 87, .16);
}

body.ui-a-theme .bug-rich-text-more-menu[hidden] { display: none; }
```

Style each menu option as a 32px left-aligned row, with system hover/focus background and the existing alignment SVG backgrounds. Do not add toolbar height or editor-area height when the menu opens.

- [ ] **Step 4: Run the focused UI tests and verify they pass**

Run:

```powershell
node --test --test-name-pattern="defect rich-text|simplified balanced defect" frontend/tests/ui-design-system.test.mjs
```

Expected: all matching tests PASS.

- [ ] **Step 5: Commit the toolbar layout**

```powershell
git add -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "style: replace defect toolbar scroll with more menu"
```

### Task 5: Cache invalidation and complete verification

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add the new cache-token expectation**

Update the relevant HTML asset assertions to require `20260826-defect-title-toolbar-more-v1` for `app.js`, `bug-rich-text.js`, and `styles-ui-system.css`.

- [ ] **Step 2: Update the three asset query strings**

In `frontend/index.html`, change only these asset URLs:

```html
<link rel="stylesheet" href="styles-ui-system.css?v=20260826-defect-title-toolbar-more-v1" />
<script type="module" src="app.js?v=20260826-defect-title-toolbar-more-v1"></script>
```

Update the `bug-rich-text.js` import query in `frontend/app.js` to the same token if the import currently carries a cache parameter.

- [ ] **Step 3: Run syntax and complete regression suites**

Run:

```powershell
node --check frontend/app.js
node --check frontend/bug-rich-text.js
node --test frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: syntax checks PASS; rich-text tests PASS; UI suite PASS except the already-known unrelated `global date panel stylesheet preserves the compact screenshot contract` failure if it remains present before these changes.

- [ ] **Step 4: Verify the browser interaction**

At the local application URL:

1. Click defect title text: the same cell becomes a focused, selected input.
2. Press Enter and repeat with outside click: both save and redraw the title.
3. Click title-adjacent blank space: the detail drawer opens.
4. Confirm ordered/unordered list remain visible and no horizontal scrollbar appears.
5. Click More: task-list and left/center/right alignment appear in a floating menu.
6. Execute each command, click outside, press Escape, close/reopen the drawer, and confirm menu state and editor content remain correct.

- [ ] **Step 5: Commit the verified integration**

```powershell
git add -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "test: verify defect title and toolbar more flow"
```
