# Defect Detail-Only Toolbar More Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the rich-text “More” control only in the defect detail drawer while keeping it absent from create and edit dialogs.

**Architecture:** Keep one shared rich-text editor and add an explicit `showMore` opt-in that defaults to `false`. The create/edit mounts continue using the default, the detail mount passes `showMore: true`, and CSS reserves the pinned-control space only inside `.bug-detail-main-rich`.

**Tech Stack:** Vanilla JavaScript ES modules, DOM APIs, CSS, Node.js built-in test runner.

---

## File map and working-tree guard

- `frontend/bug-rich-text.js`: owns the editor option and conditionally constructs the More picker.
- `frontend/app.js`: opts only the defect detail editor into More.
- `frontend/styles-ui-system.css`: gives create/edit full toolbar width and keeps detail's fixed More rail.
- `frontend/tests/bug-rich-text.test.mjs`: protects the editor's default-off and explicit-on contracts.
- `frontend/tests/ui-design-system.test.mjs`: protects entry-specific mounting and CSS layout.

These four frontend files already contain uncommitted work for the approved inline More row. Preserve that work; do not reset, restore, or replace whole files. Apply only the focused edits below.

This is a corrective follow-up to the existing defect-title/toolbar plan. Defect-list title editing and the detail More menu mechanics are already implemented and are verification-only here; this plan changes only which editor entries render More and reserve its layout space.

### Task 1: Make More an explicit editor opt-in

**Files:**
- Modify: `frontend/tests/bug-rich-text.test.mjs:452-476`
- Modify: `frontend/tests/bug-rich-text.test.mjs:834-899`
- Modify: `frontend/bug-rich-text.js:611-617`
- Modify: `frontend/bug-rich-text.js:1536-1540`

- [ ] **Step 1: Make existing More tests opt in explicitly**

Add `showMore: true` to the object returned by `createEditorHarness` so existing More interaction, accessibility, and lifecycle tests continue to describe an explicitly enabled detail-style editor:

```js
return {
  registry,
  documentRef,
  host,
  toolbar,
  editable,
  input,
  label,
  showMore: true,
  listenerCount: () => registry.size,
  control(action) {
    return toolbar.querySelector(`[data-rich-text-action="${action}"]`);
  },
};
```

- [ ] **Step 2: Add the failing default-off regression test**

Place this test before the existing simplified-toolbar test:

```js
test("renders More only when the editor explicitly opts in", () => {
  const defaultHarness = createEditorHarness();
  const { showMore, ...defaultOptions } = defaultHarness;
  const defaultEditor = createBugRichTextEditor(defaultOptions);
  assert.equal(defaultHarness.control("more"), null);
  assert.equal(defaultHarness.host.querySelector('[data-bug-rich-text-more-menu="more"]'), null);
  defaultEditor.destroy();

  const detailHarness = createEditorHarness();
  const detailEditor = createBugRichTextEditor(detailHarness);
  assert.ok(detailHarness.control("more"));
  assert.ok(detailHarness.host.querySelector('[data-bug-rich-text-more-menu="more"]'));
  detailEditor.destroy();
});
```

- [ ] **Step 3: Run the new test and verify RED**

Run:

```powershell
node --test --test-name-pattern="renders More only" frontend/tests/bug-rich-text.test.mjs
```

Expected: FAIL because the current editor ignores the missing option and always renders `data-rich-text-action="more"`.

- [ ] **Step 4: Implement the minimal opt-in**

Add the option with a safe default:

```js
export function createBugRichTextEditor({
  host,
  input,
  label = "富文本编辑器",
  documentRef,
  promptForLink,
  showMore = false,
}) {
```

Skip only the More definition before creating its control:

```js
const toolbarItems = [];
for (const definition of TOOLBAR_CONTROLS) {
  if (definition.kind === "more-picker" && !showMore) continue;
  const control = doc.createElement(
    ["more-picker", "color-picker", "paragraph-picker", "font-picker", "font-size-picker"].includes(definition.kind)
      ? "button"
      : definition.kind,
  );
```

Do not change the More menu implementation, picker lifecycle, commands, or inline-row behavior.

- [ ] **Step 5: Verify GREEN and the complete editor suite**

Run:

```powershell
node --test --test-name-pattern="renders More only" frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/bug-rich-text.test.mjs
```

Expected: both commands PASS; the default editor has no trigger/menu and explicitly enabled harnesses retain every existing More behavior.

- [ ] **Step 6: Commit the editor contract**

```powershell
git add -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
git commit -m "fix: make defect toolbar more opt in"
```

### Task 2: Enable More only for defect detail and remove create/edit reserved space

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:26508-26648`
- Modify: `frontend/app.js:13334-13345`
- Modify: `frontend/styles-ui-system.css:9178-9257`

- [ ] **Step 1: Add the failing mount-scope contract**

Add this test beside the existing defect rich-text layout tests:

```js
test("defect detail is the only app mount that enables rich-text More", () => {
  const sharedMount = extractFunctionBody(
    appJs,
    /function\s+mountBugRichTextEditors\s*\([^)]*\)\s*\{/,
  );
  const detailMount = extractFunctionBody(
    appJs,
    /function\s+mountBugDetailRichEditor\s*\([^)]*\)\s*\{/,
  );
  assert.doesNotMatch(sharedMount, /showMore\s*:/);
  assert.match(detailMount, /showMore\s*:\s*true/);
});
```

- [ ] **Step 2: Replace the all-entry reserved-space assertion with an entry-specific failing test**

Replace `all defect editors keep one shrinkable toolbar row and a fixed More picker` with:

```js
test("only defect detail reserves toolbar space for More", () => {
  const toolbars = [
    ["create", "body.ui-a-theme .bug-create-main-panel .bug-rich-text-toolbar", "0 8px"],
    ["edit", "body.ui-a-theme .bug-edit-rich-field .bug-rich-text-toolbar", "0 8px"],
    ["detail", "body.ui-a-theme .bug-detail-main-rich .bug-rich-text-toolbar", "0 44px 0 8px"],
  ];
  for (const viewport of [1600, 901, 563, 320]) {
    for (const [entry, selector, padding] of toolbars) {
      const toolbar = resolveCssCascadeAtViewport(systemCss, selector, viewport);
      assert.equal(toolbar["flex-wrap"], "nowrap", `${entry} ${viewport}px flex-wrap`);
      assert.equal(toolbar.height, "44px", `${entry} ${viewport}px height`);
      assert.equal(toolbar["min-height"], "44px", `${entry} ${viewport}px min-height`);
      assert.equal(toolbar.padding, padding, `${entry} ${viewport}px padding`);
      assert.equal(toolbar["overflow-x"], "hidden", `${entry} ${viewport}px overflow-x`);
      assert.equal(toolbar["overflow-y"], "hidden", `${entry} ${viewport}px overflow-y`);
    }
  }

  const detailMorePicker = resolveCssCascadeAtViewport(
    systemCss,
    "body.ui-a-theme .bug-detail-main-rich .bug-rich-text-toolbar .bug-rich-text-more-picker",
    1600,
  );
  assert.equal(detailMorePicker.position, "absolute");
  assert.equal(detailMorePicker.right, "8px");
  assert.equal(detailMorePicker.width, "32px");
});
```

Keep the separate `defect detail rich-text keeps More visible and expands an inline second row` test unchanged.

- [ ] **Step 3: Run the focused tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="only app mount|only defect detail reserves" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because detail does not pass `showMore: true`, while create/edit still use `padding: 0 44px 0 8px`.

- [ ] **Step 4: Opt in only the detail mount**

Change only `mountBugDetailRichEditor`:

```js
bugDetailRichEditor = createBugRichTextEditor({
  host,
  input,
  label: "缺陷描述",
  showMore: true,
});
```

Leave `mountBugRichTextEditors` unchanged so create description, edit description, and edit reproduce-steps use the default-off contract.

- [ ] **Step 5: Scope the reserved toolbar rail to detail**

In the shared create/edit/detail toolbar rule, change the comment and padding while retaining the common single-row clipping behavior:

```css
/* Create, edit, and detail share one compact rail. Regular controls may shrink;
   only the detail entry reserves a pinned More rail. */
body.ui-a-theme .bug-create-main-panel .bug-rich-text-toolbar,
body.ui-a-theme .bug-edit-rich-field .bug-rich-text-toolbar,
body.ui-a-theme .bug-detail-main-rich .bug-rich-text-toolbar {
  position: relative;
  flex-wrap: nowrap;
  height: 44px;
  min-height: 44px;
  padding: 0 8px;
  gap: 0;
  overflow-x: hidden;
  overflow-y: hidden;
  scrollbar-width: none;
}

body.ui-a-theme .bug-detail-main-rich .bug-rich-text-toolbar {
  padding: 0 44px 0 8px;
}
```

Keep the existing More trigger, inline second-row, and option styles; create/edit will have no matching More DOM after Task 1.

- [ ] **Step 6: Verify GREEN and both focused suites**

Run:

```powershell
node --test --test-name-pattern="only app mount|only defect detail reserves|defect detail rich-text keeps More" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/bug-rich-text.test.mjs
```

Expected: all matching UI tests PASS and the rich-text suite remains PASS.

- [ ] **Step 7: Commit the entry-specific integration**

```powershell
git add -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "fix: keep toolbar more in defect detail only"
```

### Task 3: Complete verification

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/bug-rich-text.js`
- Verify: `frontend/tests/bug-rich-text.test.mjs`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run syntax checks**

```powershell
node --check frontend/app.js
node --check frontend/bug-rich-text.js
```

Expected: both commands exit successfully with no output.

- [ ] **Step 2: Run the complete relevant test suites**

```powershell
node --test frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: both suites PASS. If a pre-existing unrelated failure appears, verify it on the untouched baseline before classifying it as unrelated.

- [ ] **Step 3: Inspect the final diff and entry contracts**

```powershell
git diff --check
git diff -- frontend/bug-rich-text.js frontend/app.js frontend/styles-ui-system.css frontend/tests/bug-rich-text.test.mjs frontend/tests/ui-design-system.test.mjs
```

Expected: no whitespace errors; the diff contains only the preserved inline More work plus the explicit default-off/detail-only correction.

- [ ] **Step 4: Manually verify the three entry points**

At `http://localhost:8080`:

1. Open 新建缺陷 and confirm the toolbar has no ellipsis button and no blank reserved block at the right.
2. Open 编辑缺陷 and confirm both description/reproduce-steps toolbars have no ellipsis button.
3. Open 缺陷详情 and confirm the ellipsis button is pinned at the right.
4. In detail, open More and confirm the inline second row appears, shifts the editor down, executes task-list/alignment commands, closes on Escape/outside click, and disappears when the drawer closes.

Expected: only the detail drawer exposes More; create/edit keep the rest of the rich-text controls and behavior unchanged.
