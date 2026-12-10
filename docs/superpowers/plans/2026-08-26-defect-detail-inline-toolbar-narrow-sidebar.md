# Defect Detail Inline Toolbar and Narrow Sidebar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the More control from every defect editor, expose its four commands directly in each first toolbar row, and narrow the detail metadata sidebar to 280px.

**Architecture:** Represent task-list and the three alignment commands as ordinary controls in the shared rich-text toolbar so create, edit, and detail inherit the same behavior without per-entry flags. Delete the now-unused More picker behavior and style the detail drawer as a `1fr / 280px` grid.

**Tech Stack:** Vanilla JavaScript, CSS, Node.js built-in test runner, existing fake DOM harness.

---

### Task 1: Render the four actions as standard direct toolbar buttons

**Files:**
- Modify: `frontend/tests/bug-rich-text.test.mjs:450-480, 830-855, 1388-1590`
- Modify: `frontend/bug-rich-text.js:551-589, 611-618, 1135-1149, 1190-1215, 1450-1510, 1540-1765, 1860-1875`

- [ ] **Step 1: Write the failing direct-action rendering test**

Add or replace the rendering contract with:

```js
test("renders task-list and alignment as direct standard toolbar buttons", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const actions = ["task-list", "align-left", "align-center", "align-right"];

  assert.equal(harness.control("more"), null);
  assert.equal(harness.host.querySelector('[data-bug-rich-text-more-menu="more"]'), null);
  assert.ok(actions.every((action) => harness.control(action)));
  assert.equal(harness.control("task-list").getAttribute("aria-pressed"), null);
  assert.equal(harness.control("align-left").getAttribute("aria-pressed"), "true");
  assert.equal(harness.control("align-center").getAttribute("aria-pressed"), "false");
  assert.equal(harness.control("align-right").getAttribute("aria-pressed"), "false");

  editor.destroy();
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="direct standard toolbar buttons" frontend/tests/bug-rich-text.test.mjs
```

Expected: FAIL because the actions still live inside More.

- [ ] **Step 3: Write failing command and state tests**

Update the old More interaction tests so they click `harness.control("task-list")` and each direct alignment button. Assert `insertText`, `justifyLeft`, `justifyCenter`, and `justifyRight` commands, and retain the existing selection-change assertions:

```js
harness.control("task-list").dispatchEvent(fakeEvent("click"));
assert.deepEqual(harness.documentRef.commands.at(-1), ["insertText", "☐ "]);

harness.control("align-center").dispatchEvent(fakeEvent("click"));
assert.deepEqual(harness.documentRef.commands.at(-1), ["justifyCenter", undefined]);
assert.equal(harness.control("align-center").getAttribute("aria-pressed"), "true");
```

- [ ] **Step 4: Run the command/state tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="task-list|alignment" frontend/tests/bug-rich-text.test.mjs
```

Expected: FAIL because the actions still live inside the More menu.

- [ ] **Step 5: Implement ordinary shared toolbar controls**

Replace the `more-picker` definition with four ordinary definitions:

```js
{ kind: "button", action: "task-list", label: "任务列表", markup: TOOLBAR_MARKUP.taskList, groupStart: true },
{ kind: "button", action: "align-left", label: "左对齐", markup: TOOLBAR_MARKUP.alignLeft, groupStart: true },
{ kind: "button", action: "align-center", label: "居中对齐", markup: TOOLBAR_MARKUP.alignCenter },
{ kind: "button", action: "align-right", label: "右对齐", markup: TOOLBAR_MARKUP.alignRight },
```

Add alignment semantics while constructing buttons:

```js
if (definition.action.startsWith("align-")) {
  control.classList.add("bug-rich-text-alignment-trigger");
  control.setAttribute("data-bug-rich-text-alignment-value", definition.action);
  control.setAttribute("aria-pressed", "false");
}
```

Update alignment state directly:

```js
const alignment = activeAlignmentForRange(range);
for (const control of controls) {
  const action = control.getAttribute("data-rich-text-action");
  if (action.startsWith("align-")) {
    control.setAttribute("aria-pressed", String(action === alignment));
  }
}
```

Delete `morePickers`, `updateMorePickerSelection`, `setMorePickerOpen`, the `more-picker` construction branch, and More cleanup loops after confirming they have no remaining references.

- [ ] **Step 6: Run the rich-text suite and verify GREEN**

Run:

```powershell
node --test --test-reporter=spec frontend/tests/bug-rich-text.test.mjs
```

Expected: all rich-text tests PASS.

- [ ] **Step 7: Commit Task 1**

```powershell
git add frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
git commit -m "fix: expose defect detail toolbar actions"
```

### Task 2: Remove the old detail opt-in and narrow the sidebar

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:100-125, 26160-26175, 26508-26617`
- Modify: `frontend/app.js:13334-13345`
- Modify: `frontend/styles-ui-system.css:583-590, 9085-9137, 9146-9347`

- [ ] **Step 1: Write failing mount and layout contract tests**

Replace the More-specific UI contracts with assertions for the direct actions and sidebar width:

```js
test("defect editors share direct toolbar actions and detail uses a 280px sidebar", () => {
  const detailMount = extractFunctionBody(appJs, /function\s+mountBugDetailRichEditor\s*\([^)]*\)\s*\{/);
  assert.doesNotMatch(detailMount, /showMore\s*:/);

  const drawerBody = resolveCssCascadeAtViewport(
    systemCss,
    "body.ui-a-theme .bug-detail-drawer-body",
    1600,
  );
  assert.equal(drawerBody["grid-template-columns"], "minmax(0, 1fr) 280px");

  const detailToolbar = resolveCssCascadeAtViewport(
    systemCss,
    "body.ui-a-theme .bug-detail-main-rich .bug-rich-text-toolbar",
    1600,
  );
  assert.equal(detailToolbar.padding, "0 8px");
});
```

Also assert that `app.js` contains neither `showMore` nor `showDetailActions`, and that CSS contains no `.bug-rich-text-more-trigger`, `.bug-rich-text-more-menu`, or `.bug-rich-text-more-option` selector.

- [ ] **Step 2: Run the focused UI test and verify RED**

Run:

```powershell
node --test --test-name-pattern="280px sidebar|share direct toolbar actions" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL with the old `showMore: true`, `360px` column, reserved toolbar padding, and More CSS.

- [ ] **Step 3: Implement the detail mount and CSS layout**

Remove the obsolete detail-only option from the mount:

```js
bugDetailRichEditor = createBugRichTextEditor({
  host,
  input,
  label: "缺陷描述",
});
```

Change the drawer grid and toolbar padding:

```css
body.ui-a-theme .bug-detail-drawer-body {
  grid-template-columns: minmax(0, 1fr) 280px;
}

body.ui-a-theme .bug-detail-main-rich .bug-rich-text-toolbar {
  padding: 0 8px;
}
```

Keep compact direct-control widths, including the existing task-list and alignment selectors, and delete all More picker/menu/option rules and the `.bug-rich-text--more-open` fullscreen row override.

- [ ] **Step 4: Run focused UI tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="defect detail|rich-text" frontend/tests/ui-design-system.test.mjs
```

Expected: the modified detail and rich-text contracts PASS; the known unrelated global date-panel baseline may remain failing only when its own test is included.

- [ ] **Step 5: Commit Task 2**

```powershell
git add frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "fix: narrow defect detail metadata sidebar"
```

### Task 3: Full verification and browser acceptance

**Files:**
- Verify: `frontend/bug-rich-text.js`
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/bug-rich-text.test.mjs`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run syntax checks**

```powershell
node --check frontend/bug-rich-text.js
node --check frontend/app.js
```

Expected: both exit 0 with no output.

- [ ] **Step 2: Run the full relevant suites**

```powershell
node --test --test-reporter=spec frontend/tests/bug-rich-text.test.mjs
node --test --test-reporter=spec frontend/tests/ui-design-system.test.mjs
```

Expected: rich-text suite passes. Record the exact UI suite result; do not claim full green if the known unrelated global date-panel baseline remains.

- [ ] **Step 3: Verify source hygiene**

```powershell
rg -n "showMore|showDetailActions|bug-rich-text-more|bug-rich-text--more-open" frontend/app.js frontend/bug-rich-text.js frontend/styles-ui-system.css
git diff --check
git status --short
```

Expected: no obsolete More implementation matches, no whitespace errors, and only intended changes before the final commit.

- [ ] **Step 4: Browser acceptance**

Start the local project using its documented development command, then verify:

- New defect: task-list and all three alignment controls are visible directly.
- Edit defect: task-list and all three alignment controls are visible directly.
- Defect detail: no More trigger or second row; task-list, left, center, and right alignment buttons are visible on the first row.
- The computed detail grid is `minmax(0, 1fr) 280px`, and the metadata panel is 280px wide including its grid track.
- Task-list inserts `☐ `, alignment buttons update `aria-pressed`, keyboard focus remains visible, and the console has no errors.

- [ ] **Step 5: Commit any verification-only corrections**

If browser verification exposes a defect, add a failing regression test first, implement the smallest correction, rerun Tasks 1-3, then commit only those corrections:

```powershell
git add frontend/bug-rich-text.js frontend/app.js frontend/styles-ui-system.css frontend/tests/bug-rich-text.test.mjs frontend/tests/ui-design-system.test.mjs
git commit -m "fix: align defect detail toolbar layout"
```
