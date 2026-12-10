# Task Center Custom Field Modal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Selecting a Task Center Basic Field opens the referenced custom-field dialog without changing existing table configuration behavior.

**Architecture:** Retain `taskFieldConfigMenu` and `taskFieldLibraryMenu` as the discovery UI. Add a separate modal in `frontend/index.html`, bind it to new DOM references in `frontend/app.js`, and use a small local draft state for title, type, active tab, and option rows. Reuse global modal buttons and add task-only styles for the reference layout.

**Tech Stack:** Static HTML, vanilla JavaScript, CSS, Node built-in test runner.

---

### Task 1: Specify and verify the modal contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:1486-1735`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
test("task basic fields open the custom-field dialog", () => {
  assert.match(indexHtml, /id="taskCustomFieldModal"[^>]*hidden/);
  assert.match(indexHtml, /data-task-custom-field-type="single-select"/);
  assert.match(appJs, /function openTaskCustomFieldModal\(fieldType, trigger\)/);
  assert.match(appJs, /on\(elements\.taskFieldLibraryMenu, "click"/);
});
```

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task basic fields open the custom-field dialog"`

Expected: FAIL because no `taskCustomFieldModal` markup, field-type data attributes, or modal-open handler exists.

### Task 2: Add accessible modal structure and Basic Field triggers

**Files:**
- Modify: `frontend/index.html:979-1085`
- Modify: `frontend/app.js:349-356,1117-1159,1414-1420,1895-1915,2068-2092`

- [ ] **Step 1: Add the dialog and element references**

```html
<div id="taskCustomFieldModal" class="modal-overlay task-custom-field-modal" hidden>
  <div class="modal-box is-wide task-custom-field-modal-box" role="dialog" aria-modal="true" aria-labelledby="taskCustomFieldModalTitle">
    <div class="modal-head task-custom-field-modal-head">
      <h3 id="taskCustomFieldModalTitle">添加自定义字段</h3>
      <button id="taskCustomFieldCloseButton" type="button" aria-label="关闭">×</button>
    </div>
    <!-- tab list, form, option editor, and footer -->
  </div>
</div>
```

- [ ] **Step 2: Turn Basic Field rows into buttons**

```html
<button class="task-field-library-row" type="button" data-task-custom-field-type="single-select">…<span>单选</span></button>
```

- [ ] **Step 3: Run the focused test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task basic fields open the custom-field dialog"`

Expected: PASS.

### Task 3: Implement local dialog state and close-safe interactions

**Files:**
- Modify: `frontend/app.js:1117-1159,1414-1420,1895-1915,2068-2092`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write a failing interaction contract test**

```js
assert.match(appJs, /function closeTaskCustomFieldModal\(\)/);
assert.match(appJs, /event\.key === "Escape"[\s\S]*?closeTaskCustomFieldModal\(\)/);
assert.match(appJs, /taskCustomFieldTitle\.focus\(\)/);
assert.match(appJs, /taskCustomFieldReturnFocus\?\.focus\(\)/);
```

- [ ] **Step 2: Verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task custom-field dialog closes safely"`

Expected: FAIL because the close helper and focus lifecycle are absent.

- [ ] **Step 3: Implement the smallest behavior**

```js
function openTaskCustomFieldModal(fieldType, trigger) {
  taskCustomFieldReturnFocus = trigger;
  taskCustomFieldDraft.type = fieldType;
  elements.taskCustomFieldModal.hidden = false;
  elements.taskCustomFieldTitle?.focus();
}
```

Bind library-row selection, close/cancel/backdrop clicks, Escape, tab selection, type changes, option add/remove, and title-based create-button enabled state. Do not mutate `taskFieldOrder`, `taskFieldVisibility`, or task-table headers.

- [ ] **Step 4: Verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task custom-field dialog closes safely"`

Expected: PASS.

### Task 4: Match the reference visual design

**Files:**
- Modify: `frontend/styles-ui-system.css:3078-3315`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing style assertions**

```js
assert.match(uncommentedSystemCss, /\.task-custom-field-modal-box\s*\{[^}]*\bmax-width:\s*600px/);
assert.match(uncommentedSystemCss, /\.task-custom-field-modal-tabs\s*\{[^}]*\bborder-bottom:/);
assert.match(uncommentedSystemCss, /\.task-custom-field-option-row\s*\{[^}]*\bgrid-template-columns:/);
```

- [ ] **Step 2: Verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task custom-field dialog matches the reference layout"`

Expected: FAIL because task custom-field modal styles do not exist.

- [ ] **Step 3: Add task-only CSS**

```css
body.ui-a-theme .task-custom-field-modal-box {
  width: min(600px, calc(100vw - 32px));
  max-width: 600px;
}
```

Style the header close icon, tab underline, two-column initial form, option row, compact option controls, muted disabled action, and narrow-screen one-column fallback.

- [ ] **Step 4: Verify the style test passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task custom-field dialog matches the reference layout"`

Expected: PASS.

### Task 5: Run complete verification

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run all frontend UI tests**

Run: `node --test frontend/tests/*.test.mjs`

Expected: all tests pass, zero failures.

- [ ] **Step 2: Check JavaScript syntax**

Run: `node --check frontend/app.js`

Expected: exit code 0.

- [ ] **Step 3: Inspect scoped whitespace errors**

Run: `git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0.
