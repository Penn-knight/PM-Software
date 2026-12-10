# Task Center Task-Title Column Lock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the Task Center Task Title column fixed while all other visible task fields remain resizable.

**Architecture:** Give the static Task Title header an explicit 118px width in the existing task-table renderer. Dynamic field headers keep their existing per-field resize controls and width map.

**Tech Stack:** Vanilla JavaScript, Node built-in test runner.

---

### Task 1: Lock the renderer contract with a failing test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

Add an assertion that `renderTaskTable` emits `<th class="task-title-column" style="width: 118px">任务标题</th>` and keeps dynamic resize controls out of that title header.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the current renderer emits an unstyled Task Title header.

### Task 2: Lock Task Title while retaining dynamic resizing

**Files:**
- Modify: `frontend/app.js:5241-5247`

- [ ] **Step 1: Add the explicit static width**

Replace the static header with:

```js
<th class="task-title-column" style="width: 118px">任务标题</th>
```

Do not add a `data-task-column-resize-key` or resize button to this header.

- [ ] **Step 2: Run the test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass.

### Task 3: Verify in the running Task Center

**Files:**
- Verify: `frontend/app.js`

- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Check JavaScript syntax**

Run: `node --check frontend/app.js`

Expected: exit code 0.

- [ ] **Step 2: Drag the Assignee resize handle**

After drag, inspect all table headers. Task Title must remain 118px and Assignee must have a larger inline width.
