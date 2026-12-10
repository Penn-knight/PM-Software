# Subtask Drag Handle Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Center the six-dot child-task drag handle inside its existing 18px icon column so it aligns with the detail icons above without moving the child-task title.

**Architecture:** Keep the current child-task row grid, padding, and column gap unchanged. Add one CSS contract test, then change only the drag handle's inline-axis alignment from `start` to `center`.

**Tech Stack:** CSS Grid, Node.js built-in test runner, existing UI design-system test helpers.

---

### Task 1: Center the child-task drag handle

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:9313`
- Modify: `frontend/styles-ui-system.css:1843`

- [ ] **Step 1: Write the failing alignment test**

Add this test beside the existing child-task row structure test:

```js
test("task detail subtask drag handle centers within the icon column", () => {
  const declarations = declarationsForExactSelector(
    uncommentedSystemCss,
    ".task-detail-subtask-drag",
  );

  assert.ok(
    declarations.some((block) =>
      declarationValue(block, "width") === "18px" &&
      declarationValue(block, "justify-content") === "center"),
    "the six-dot drag handle must center inside the existing 18px icon column",
  );
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-reporter=spec --test-name-pattern "task detail subtask drag handle centers" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `.task-detail-subtask-drag` currently declares `justify-content: start`.

- [ ] **Step 3: Apply the minimal CSS fix**

In `.task-detail-subtask-drag`, preserve every existing declaration and change only:

```css
justify-content: center;
```

Do not modify `.task-detail-subtask-row` padding, its `18px` first grid column, `column-gap`, or `.task-detail-subtask-title-cell`; those properties control the title alignment that must remain unchanged.

- [ ] **Step 4: Run the focused test and verify GREEN**

Run:

```powershell
node --test --test-reporter=spec --test-name-pattern "task detail subtask drag handle centers" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS, 1 test passed.

- [ ] **Step 5: Run complete verification**

Run:

```powershell
node --check frontend/app.js
node --test --test-reporter=dot frontend/tests/*.test.mjs
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: every command exits `0`; the full suite has no failed tests. Existing LF-to-CRLF notices are informational.

- [ ] **Step 6: Hand off without an implementation commit**

Do not stage or commit the CSS/test files because both contain pre-existing user changes in the shared dirty worktree. Report the exact files changed and verification evidence instead.
