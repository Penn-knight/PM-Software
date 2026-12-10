# Task Comment Scroll Region Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the Task Center detail drawer's outer scrollbar and make only the actual comment list scroll between the comment heading and fixed composer.

**Architecture:** Add task-only CSS overrides scoped by `#taskDetailDrawer` and `#taskDetailDrawerBody`. Keep the existing DOM and comment behavior; the drawer shell becomes a fixed-height overflow boundary, the comment list uses nested flex sizing with `min-height: 0`, and the task body retains `overflow-y: auto` only as a content-driven safety fallback.

**Tech Stack:** CSS, existing vanilla JavaScript-rendered markup, Node.js built-in test runner.

---

### Task 1: Isolate task comment scrolling

**Files:**
- Modify: `frontend/styles-ui-system.css:3107-3155`
- Test: `frontend/tests/ui-design-system.test.mjs:20390-20445`

- [ ] **Step 1: Write the failing layout contract test**

Extend the existing task-detail comment layout test with exact task-only selectors:

```js
const taskDrawer = declarationsForExactSelector(
  uncommentedSystemCss,
  "#taskDetailDrawer",
).at(-1) ?? "";
const taskBody = declarationsForExactSelector(
  uncommentedSystemCss,
  "#taskDetailDrawerBody",
).at(-1) ?? "";
const taskComments = declarationsForExactSelector(
  uncommentedSystemCss,
  "#taskDetailDrawerBody > .task-detail-comments",
).at(-1) ?? "";
const taskCommentList = declarationsForExactSelector(
  uncommentedSystemCss,
  "#taskDetailDrawerBody .task-detail-comment-list",
).at(-1) ?? "";
const taskCommentBottom = declarationsForExactSelector(
  uncommentedSystemCss,
  "#taskDetailDrawerBody > .task-detail-comment-bottom",
).at(-1) ?? "";

assert.equal(declarationValue(taskDrawer, "overflow-y"), "hidden");
assert.equal(declarationValue(taskBody, "height"), "calc(100dvh - 64px)");
assert.equal(declarationValue(taskBody, "min-height"), "0");
assert.equal(declarationValue(taskBody, "overflow-x"), "hidden");
assert.equal(declarationValue(taskBody, "overflow-y"), "auto");
assert.equal(declarationValue(taskComments, "display"), "flex");
assert.equal(declarationValue(taskComments, "flex-direction"), "column");
assert.equal(declarationValue(taskComments, "flex"), "1 1 auto");
assert.equal(declarationValue(taskComments, "min-height"), "48px");
assert.equal(declarationValue(taskComments, "overflow"), "hidden");
assert.equal(declarationValue(taskCommentList, "flex"), "1 1 auto");
assert.equal(declarationValue(taskCommentList, "min-height"), "0");
assert.equal(declarationValue(taskCommentList, "overflow-y"), "auto");
assert.equal(declarationValue(taskCommentList, "overflow-x"), "hidden");
assert.equal(declarationValue(taskCommentBottom, "flex"), "0 0 auto");
assert.doesNotMatch(taskCommentList, /bug-detail/);
```

Also retain the existing renderer assertion proving the comment heading/list section is followed by the separate composer/follower section. Add a regression assertion that `.bug-detail-drawer` and `.bug-detail-main` keep their existing scrolling declarations and are not included in the new task-only selectors. The test must assert the body safety fallback rather than requiring all outer scrolling to be disabled.

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="task detail keeps the comment heading" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the task-only overflow and independently scrolling comment-list rules do not exist.

- [ ] **Step 3: Add the minimal task-only CSS**

Append the following rules after the current task comment layout rules so they win the cascade without changing defect detail selectors:

```css
#taskDetailDrawer {
  overflow-y: hidden;
}

#taskDetailDrawerBody {
  height: calc(100vh - 64px);
  height: calc(100dvh - 64px);
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
}

#taskDetailDrawerBody > .task-detail-comments {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 48px;
  overflow: hidden;
}

#taskDetailDrawerBody .task-detail-comment-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}

#taskDetailDrawerBody > .task-detail-comment-bottom {
  flex: 0 0 auto;
  margin-top: 0;
}
```

Do not change task markup, comment ordering, submission behavior, attachment rendering, follower behavior, or any `.bug-detail-*` declaration.

- [ ] **Step 4: Run focused and regression tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="task detail keeps the comment heading|defect detail copies the complete task comment composer|defect detail paints cached content immediately" frontend/tests/ui-design-system.test.mjs
```

Expected: all selected tests PASS.

- [ ] **Step 5: Run complete verification**

Run:

```powershell
node --check frontend/app.js
node --test frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: syntax and diff checks exit 0. The full UI suite must introduce no new failure beyond the seven user-authorized historical baseline failures.

- [ ] **Step 6: Commit only the scoped CSS and test hunks**

```powershell
git add -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "fix: isolate task comment scrolling"
```

Because both files contain pre-existing user work, inspect the staged diff and include only the comment-scroll rules and their tests.
