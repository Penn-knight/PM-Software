# Task Unified Inline Save Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make all editable task-center fields save and close consistently on Enter, selection, or clicking outside.

**Architecture:** Keep existing task update APIs and render paths. Add a small, shared edit-session lifecycle in `frontend/app.js` so table and drawer fields use identical rules for commit, cancellation, and external pointer clicks.

**Tech Stack:** Vanilla JavaScript, Node built-in test runner, existing task REST APIs.

---

### Task 1: Specify the shared submission contract in regression tests

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
test("task editors share Enter, outside-click, selection, and Escape lifecycle", () => {
  assert.match(appJs, /function\s+commitTaskEditSession\s*\(/);
  assert.match(appJs, /function\s+cancelTaskEditSession\s*\(/);
  assert.match(appJs, /event\.key\s*===\s*["']Enter["'][\s\S]*?commitTaskEditSession/);
  assert.match(appJs, /document\.addEventListener\([\s\S]*?["']pointerdown["'][\s\S]*?commitTaskEditSession/);
  assert.match(appJs, /event\.key\s*===\s*["']Escape["'][\s\S]*?cancelTaskEditSession/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --test-name-pattern "task editors share Enter" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because no shared edit-session helpers exist.

- [ ] **Step 3: Add a drawer-specific contract test**

```js
assert.match(appJs, /beginTaskDetailTitleEdit[\s\S]*?commitTaskEditSession/);
assert.match(appJs, /beginTaskDetailDescriptionEdit[\s\S]*?commitTaskEditSession/);
assert.match(appJs, /data-task-detail-field[\s\S]*?commitTaskEditSession/);
```

- [ ] **Step 4: Run test to verify it still fails for the missing production code**

Run: `node --test --test-name-pattern "task editors share Enter" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL only on assertions for the missing helpers/wiring.

### Task 2: Implement shared edit-session lifecycle

**Files:**
- Modify: `frontend/app.js` near `taskTableInlineEdit`, `saveTaskTableInlineEdit`, and task-detail editor helpers
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add the minimal lifecycle state and helpers**

```js
let taskEditSession = null;

function commitTaskEditSession(reason = "outside") {
  if (!taskEditSession || taskEditSession.saving) return;
  taskEditSession.commit(reason);
}

function cancelTaskEditSession() {
  if (!taskEditSession || taskEditSession.saving) return;
  taskEditSession.cancel();
}
```

- [ ] **Step 2: Register a session whenever a table or drawer editor opens**

```js
taskEditSession = {
  root: editorElement,
  saving: false,
  commit: () => saveTaskTableInlineEdit(input),
  cancel: () => { taskTableInlineEdit = null; renderTasks(state.tasks); },
};
```

- [ ] **Step 3: Route Enter/Escape and external pointer clicks through the helpers**

```js
if (event.key === "Enter" && !event.isComposing) {
  event.preventDefault();
  commitTaskEditSession("enter");
}
if (event.key === "Escape") {
  event.preventDefault();
  cancelTaskEditSession();
}

document.addEventListener("pointerdown", (event) => {
  const root = taskEditSession?.root;
  if (root && event.target instanceof Node && !root.contains(event.target)) {
    commitTaskEditSession("outside");
  }
});
```

- [ ] **Step 4: Preserve the editor after a failed save; clear the session only after a successful response**

```js
try {
  const result = await api(url, options);
  taskEditSession = null;
  // existing state and render updates
} catch (error) {
  input.disabled = false;
  input.focus();
  writeLog(error.message, true);
}
```

- [ ] **Step 5: Run targeted tests**

Run: `node --test --test-name-pattern "task editors share Enter|task table editable fields|task title hover previews" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 3: Verify all task-field editor types and publish the frontend asset

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add regression assertions for immediate selection save and external close of multi-select/follower popovers**

```js
assert.match(appJs, /data-task-status-option[\s\S]*?saveTaskTableInlineEdit/);
assert.match(appJs, /data-task-detail-assignee-option[\s\S]*?saveTaskDetailField/);
assert.match(appJs, /data-task-detail-follower-option[\s\S]*?commitTaskEditSession/);
```

- [ ] **Step 2: Run the selected test and confirm red before the missing wiring is added**

Run: `node --test --test-name-pattern "task editors share Enter" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL until all editor types register the shared lifecycle.

- [ ] **Step 3: Add the smallest missing registrations and keep selection fields immediate**

```js
// Single selection commits in its option/change handler.
// Multi-select/follower controls commit only through commitTaskEditSession when focus leaves the popover.
```

- [ ] **Step 4: Bump the `app.js` and `styles-ui-system.css` query version after JavaScript changes**

```html
<script src="app.js?v=<new-version>"></script>
```

- [ ] **Step 5: Run full verification**

Run: `node --test --test-reporter=dot frontend/tests/ui-design-system.test.mjs && node --check frontend/app.js && git diff --check`

Expected: exit code 0.
