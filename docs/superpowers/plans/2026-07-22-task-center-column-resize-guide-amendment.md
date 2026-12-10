# Task Center Column Resize Guide Amendment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the bottom crossbar from Task Center's active column-resize guide.

**Architecture:** Preserve the existing `task-column-resize-guide` element and pointer interaction. Restrict the change to its CSS decoration, with a contract test that prevents a horizontal cap from returning.

**Tech Stack:** Vanilla CSS, Node built-in test runner.

---

### Task 1: Lock the vertical-only guide contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

Add an assertion that the Task Center guide CSS does not define a `.task-column-resize-guide::after` decoration.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the current guide has an `::after` bottom crossbar.

### Task 2: Remove the bottom crossbar

**Files:**
- Modify: `frontend/styles-ui-system.css:1378-1401`

- [ ] **Step 1: Remove only the guide's pseudo-element rule**

Delete:

```css
body.ui-a-theme .task-column-resize-guide::after {
  /* bottom horizontal cap */
}
```

Keep the guide's absolute positioning, `top: 0`, `bottom: 0`, 2px width, brand-blue background, and `.is-visible` opacity behavior intact.

- [ ] **Step 2: Run the test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass.

### Task 3: Verify parsing and whitespace

**Files:**
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the UI design-system suite**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0 and no failing tests.

- [ ] **Step 2: Run the whitespace check**

Run: `git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0.
