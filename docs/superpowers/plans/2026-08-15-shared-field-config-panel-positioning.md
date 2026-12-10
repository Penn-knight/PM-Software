# Shared Field-Config Panel Positioning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Task Center and Defect Center use one viewport-aware positioning path for the field-config panel and field library.

**Architecture:** Extract the existing task-only measurement algorithm into `positionFieldConfigPanels(fieldConfig, configMenu, libraryMenu)` and its matching reset helper. Keep thin task and defect wrappers so existing call sites remain readable, remove defect-only fixed-shift CSS, and verify both paths plus browser coordinates.

**Tech Stack:** Vanilla JavaScript, CSS, Node.js test runner, in-app browser DOM measurement.

---

### Task 1: Share the field-config positioning path

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:20303`
- Modify: `frontend/app.js:406, 1372-1462, 3158-3178`
- Modify: `frontend/styles-ui-system.css:6473-6483`
- Modify: `frontend/index.html:8-12, 2936`

- [ ] **Step 1: Write the failing shared-positioning contract**

Replace the defect fixed-position assertions with assertions that require a generic helper, both task and defect wrappers, defect open/reset wiring, and no defect-only `:has` shift:

```js
assert.match(
  appJs,
  /function\s+positionFieldConfigPanels\(fieldConfig,\s*configMenu,\s*libraryMenu\)/,
);
assert.match(
  appJs,
  /positionFieldConfigPanels\(elements\.taskFieldConfig,\s*elements\.taskFieldConfigMenu,\s*elements\.taskFieldLibraryMenu\)/,
);
assert.match(
  appJs,
  /positionFieldConfigPanels\(elements\.bugFieldConfig,\s*elements\.bugColumnMenu,\s*elements\.bugFieldLibraryMenu\)/,
);
assert.match(appJs, /function\s+openBugFieldLibrary\(\)[\s\S]*?positionBugFieldConfigPanels\(\)/);
assert.match(appJs, /function\s+closeBugColumnMenu\(\)[\s\S]*?resetBugFieldConfigPanels\(\)/);
assert.doesNotMatch(
  uncommentedSystemCss,
  /\.defect-column-actions:has\(\.bug-field-library-menu:not\(\[hidden\]\)\)/,
);
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="defect custom-field panels use the exact task-center widths and panel order" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `positionFieldConfigPanels`, `positionBugFieldConfigPanels`, and `openBugFieldLibrary` do not yet exist and the fixed `:has` CSS still exists.

- [ ] **Step 3: Add the defect container reference**

Add the wrapper used by the shared algorithm to the existing `elements` map:

```js
bugFieldConfig: $(".defect-column-actions.task-field-config"),
```

- [ ] **Step 4: Extract the existing task algorithm without changing its formula**

Use the current task algorithm as the body of the generic helper:

```js
function resetFieldConfigPanels(fieldConfig) {
  if (!fieldConfig) return;
  fieldConfig.style.removeProperty("--task-field-config-offset-x");
  fieldConfig.style.removeProperty("--task-field-library-width");
}

function positionFieldConfigPanels(fieldConfig, configMenu, libraryMenu) {
  if (!fieldConfig || !configMenu || !libraryMenu || configMenu.hidden || libraryMenu.hidden) return;
  resetFieldConfigPanels(fieldConfig);
  const configRect = configMenu.getBoundingClientRect();
  const libraryRect = libraryMenu.getBoundingClientRect();
  const rightOverflow = Math.max(0, libraryRect.right - (window.innerWidth - taskFieldConfigViewportGutter));
  if (!rightOverflow) return;
  const availableLeftShift = Math.max(0, configRect.left - taskFieldConfigViewportGutter);
  const panelOffset = Math.min(rightOverflow, availableLeftShift);
  const remainingOverflow = rightOverflow - panelOffset;
  if (remainingOverflow) {
    const libraryWidth = Math.max(160, libraryRect.width - remainingOverflow);
    fieldConfig.style.setProperty("--task-field-library-width", `${libraryWidth}px`);
  }
  fieldConfig.style.setProperty("--task-field-config-offset-x", `${-panelOffset}px`);
}
```

Keep thin wrappers for the two centers:

```js
function resetTaskFieldConfigPanels() {
  resetFieldConfigPanels(elements.taskFieldConfig);
}

function positionTaskFieldConfigPanels() {
  positionFieldConfigPanels(elements.taskFieldConfig, elements.taskFieldConfigMenu, elements.taskFieldLibraryMenu);
}

function resetBugFieldConfigPanels() {
  resetFieldConfigPanels(elements.bugFieldConfig);
}

function positionBugFieldConfigPanels() {
  positionFieldConfigPanels(elements.bugFieldConfig, elements.bugColumnMenu, elements.bugFieldLibraryMenu);
}
```

- [ ] **Step 5: Wire defect open and close through the shared path**

Reset the defect container in `closeBugColumnMenu()` and use a matching open helper:

```js
function openBugFieldLibrary() {
  if (!elements.bugColumnMenu || !elements.bugFieldLibraryMenu || elements.bugColumnMenu.hidden) return;
  elements.bugFieldLibraryMenu.hidden = false;
  positionBugFieldConfigPanels();
  elements.bugFieldConfigAddButton?.setAttribute("aria-expanded", "true");
}
```

The click handler must call `openBugFieldLibrary()` when closed and hide/reset when already open.

- [ ] **Step 6: Remove the defect-only fixed positioning CSS**

Delete these desktop rules entirely so the shared rules control both centers:

```css
body.ui-a-theme .defect-column-actions #bugColumnMenu { ... }
body.ui-a-theme .defect-column-actions:has(.bug-field-library-menu:not([hidden])) #bugColumnMenu { ... }
body.ui-a-theme .defect-column-actions .bug-field-library-menu { ... }
```

Keep the existing shared `.task-field-config-menu`, `.task-field-library-menu`, and narrow-screen rules unchanged.

- [ ] **Step 7: Update the browser cache token**

Change all current frontend entry/import references and matching test expectations from `20260815-field-panel-width-v4` to `20260815-shared-field-panel-position-v5` so normal refresh loads the positioning fix.

- [ ] **Step 8: Run the focused test and verify GREEN**

Run the command from Step 2.

Expected: `1` test passed, `0` failed.

- [ ] **Step 9: Verify real browser coordinates**

At a 1280px viewport, open both field libraries and measure each trigger, main panel, and library using `getBoundingClientRect()`.

Expected for both centers:

```text
main:    left 784, right 1072, width 288
library: left 1072, right 1272, width 200
viewport right gutter: 8
```

- [ ] **Step 10: Run complete verification**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all `331` UI tests pass, JavaScript syntax exits `0`, and diff check exits `0` apart from existing line-ending warnings.

**Commit:** Omitted because the user explicitly requested no commit.
