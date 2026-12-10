# Compact Defect Create Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task.

**Goal:** Make the Defect Management “+ 新建缺陷” split control visually align with the adjacent toolbar actions at a moderate total width of 132px and a compact height of 28px.

**Architecture:** Keep the shared 36px button token and all other buttons unchanged. Add a later, defect-toolbar-scoped CSS override for the existing split-button wrapper and its two halves, so only the defect-list create action becomes compact while its menu, colors, typography, and behavior remain intact.

**Tech Stack:** Static HTML, CSS, JavaScript, Node.js built-in test runner.

---

## Task 1: Lock the compact split-button contract with a failing test

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs:9992-10087`

### Step 1: Extend the existing split-control test

In `test("bug list exposes the requested new-defect split control", ...)`, keep all current markup, behavior, menu-width, color, and typography assertions. Add declarations for the three scoped selectors:

```js
const compactSplitActionDeclarations = declarationsForExactSelector(
  uncommentedSystemCss,
  "body.ui-a-theme .bug-list-toolbar .defect-create-actions",
);
const compactSplitPrimaryDeclarations = declarationsForExactSelector(
  uncommentedSystemCss,
  "body.ui-a-theme .bug-list-toolbar .defect-create-primary",
);
const compactSplitToggleDeclarations = declarationsForExactSelector(
  uncommentedSystemCss,
  "body.ui-a-theme .bug-list-toolbar .defect-create-menu-toggle",
);
```

Replace the old assertions that require the split action to use `var(--ui-button-height)` with these local-contract assertions:

```js
assert.ok(
  compactSplitActionDeclarations.some((declarations) =>
    declarationValue(declarations, "width") === "132px" &&
    declarationValue(declarations, "height") === "28px"),
  "the defect-list create action must use the approved compact footprint",
);
assert.ok(
  compactSplitPrimaryDeclarations.some((declarations) =>
    declarationValue(declarations, "flex") === "1 1 auto" &&
    declarationValue(declarations, "min-width") === "0" &&
    declarationValue(declarations, "height") === "28px !important" &&
    declarationValue(declarations, "min-height") === "28px !important"),
  "the primary half must fill the remaining compact width",
);
assert.ok(
  compactSplitToggleDeclarations.some((declarations) =>
    declarationValue(declarations, "flex") === "0 0 30px" &&
    declarationValue(declarations, "width") === "30px" &&
    declarationValue(declarations, "height") === "28px !important" &&
    declarationValue(declarations, "min-height") === "28px !important"),
  "the split-menu toggle must keep the approved compact width and height",
);
```

In the existing shared-style loop, remove only the `height` and `min-height` predicates. Continue asserting that both halves inherit the existing primary background, foreground, font size, and font weight.

### Step 2: Run the focused test and confirm RED

Run:

```powershell
node --test --test-name-pattern "bug list exposes the requested new-defect split control" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the scoped 132px × 28px declarations do not exist yet.

## Task 2: Add the smallest defect-toolbar-only CSS override

**Files:**

- Modify: `frontend/styles-ui-system.css:10243-10266`

### Step 1: Add the scoped override after the shared button-size rule

Immediately after the shared standard text-action dimensions block, add:

```css
body.ui-a-theme .bug-list-toolbar .defect-create-actions {
  width: 132px;
  height: 28px;
}

body.ui-a-theme .bug-list-toolbar .defect-create-primary {
  flex: 1 1 auto;
  min-width: 0;
  height: 28px !important;
  min-height: 28px !important;
}

body.ui-a-theme .bug-list-toolbar .defect-create-menu-toggle {
  flex: 0 0 30px;
  width: 30px;
  height: 28px !important;
  min-height: 28px !important;
}
```

Do not change `--ui-button-height`, the shared standard action selector, HTML, JavaScript, menu width, colors, typography, border radius, divider, or hover behavior.

### Step 2: Run the focused test and confirm GREEN

Run:

```powershell
node --test --test-name-pattern "bug list exposes the requested new-defect split control" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS.

### Step 3: Run the neighboring toolbar contract tests

Run:

```powershell
node --test --test-name-pattern "bug list exposes the requested new-defect split control|task toolbar fields and the new-task button share one exact control height" frontend/tests/ui-design-system.test.mjs
```

Expected: both selected tests PASS, proving the defect-only override does not alter the Task Center toolbar.

### Step 4: Run the complete UI design-system suite

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected for this dirty checkout: the new compact-button test passes; compare the suite result against the known baseline of 593 passing and 7 unrelated failures. Stop and investigate if this change introduces any additional failure.

### Step 5: Review only the intended diff

Run:

```powershell
git diff -- frontend/tests/ui-design-system.test.mjs
git diff -- frontend/styles-ui-system.css
```

Confirm the test file contains only this contract update. Because `frontend/styles-ui-system.css` already contains unrelated user changes, stage only the compact-button hunk with `git add -p frontend/styles-ui-system.css`, then stage the test file normally.

### Step 6: Verify the staged patch and commit

Run:

```powershell
git diff --cached --check
git diff --cached -- frontend/tests/ui-design-system.test.mjs frontend/styles-ui-system.css
git commit -m "fix: compact defect create action"
```

Expected: the staged patch contains only the scoped 132px × 28px override and its regression test; unrelated working-tree changes remain unstaged.
