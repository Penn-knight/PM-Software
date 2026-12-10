# Defect Create Button Single-Line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the compact Defect Management “+ 新建缺陷” primary action on one line without changing the approved 132px × 28px split-control footprint.

**Architecture:** Extend the existing defect-list-scoped compact primary selector with a smaller horizontal padding and an explicit no-wrap rule. Lock both declarations into the existing split-control regression test so Task Center and global button dimensions remain untouched.

**Tech Stack:** CSS, static HTML contract tests, Node.js built-in test runner.

---

### Task 1: Keep the compact defect-create label on one line

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:10074-10091`
- Modify: `frontend/styles-ui-system.css:10274-10279`

- [ ] **Step 1: Extend the compact-primary assertion first**

In `test("bug list exposes the requested new-defect split control", ...)`, update the existing `compactSplitPrimaryDeclarations` assertion to require the two new declarations:

```js
assert.ok(
  compactSplitPrimaryDeclarations.some((declarations) =>
    declarationValue(declarations, "flex") === "1 1 auto" &&
    declarationValue(declarations, "min-width") === "0" &&
    declarationValue(declarations, "height") === "28px !important" &&
    declarationValue(declarations, "min-height") === "28px !important" &&
    declarationValue(declarations, "padding") === "0 12px" &&
    declarationValue(declarations, "white-space") === "nowrap"),
  "the primary half of the split action must stay on one line inside the compact width",
);
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern "bug list exposes the requested new-defect split control" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL with `the primary half of the split action must stay on one line inside the compact width` because the scoped CSS does not yet declare `padding: 0 12px` or `white-space: nowrap`.

- [ ] **Step 3: Add the minimal scoped CSS fix**

Update only the existing compact primary selector:

```css
body.ui-a-theme .defect-list-actions > .defect-create-actions > .defect-create-primary {
  flex: 1 1 auto;
  min-width: 0;
  height: 28px !important;
  min-height: 28px !important;
  padding: 0 12px;
  white-space: nowrap;
}
```

Do not change the 132px wrapper, 30px toggle, shared height token, HTML, JavaScript, colors, typography, radii, divider, hover, or menu behavior.

- [ ] **Step 4: Run focused and isolation tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern "bug list exposes the requested new-defect split control|task toolbar fields and the new-task button share one exact control height" frontend/tests/ui-design-system.test.mjs
```

Expected: 2 tests pass and 0 fail.

- [ ] **Step 5: Run the complete UI suite**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected for the current dirty checkout: 600 tests total, 593 pass, and the same 7 known unrelated failures. Stop if this change adds any new failing test.

- [ ] **Step 6: Review and commit only the intended hunks**

Run:

```powershell
git diff --check -- frontend/tests/ui-design-system.test.mjs frontend/styles-ui-system.css
git diff -- frontend/tests/ui-design-system.test.mjs
git diff -- frontend/styles-ui-system.css
```

Because `frontend/styles-ui-system.css` contains unrelated user changes, stage only the compact-primary hunk. Stage only the target regression-test hunk, verify `git diff --cached --check` and the cached diff, then commit:

```powershell
git commit -m "fix: keep defect create label on one line"
```
