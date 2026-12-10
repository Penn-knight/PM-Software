# Task Center Sort Menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the Task Center sort dropdown shown in the reference and apply the selected stable sort to the visible task list.

**Architecture:** Keep sorting local to the existing Task Center view. A `taskSortMode` state value drives a menu renderer and a pure stable ordering helper that runs after the existing status and condition filters, before `renderTaskTable`. The menu uses the established task-status menu structure and closes whenever another Task Center overlay opens.

**Tech Stack:** Static HTML, vanilla JavaScript, scoped CSS, Node.js built-in test runner.

---

### Task 1: Specify the sort-menu contract with a failing UI test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:350-445`
- Modify: `frontend/tests/ui-design-system.test.mjs:712,1096,1101,3269,3362`

- [ ] **Step 1: Add the failing structural and behaviour assertions**

  Add a test after the existing task-status menu test. It must assert the `task-sort-control`, trigger/button IDs, menu role, all six modes, default state, trigger-label renderer, event handler and sorter source. Evaluate the sorter with deterministic sample tasks:

  ```js
  assert.match(taskListPanel, /<div class="task-sort-control">[\s\S]*?id="taskSortMenuButton"[\s\S]*?aria-controls="taskSortMenu"[\s\S]*?<section[^>]*id="taskSortMenu"[^>]*role="menu"[^>]*hidden/);
  for (const [mode, label] of [["manual", "拖拽自定义"], ["start-at", "开始时间"], ["due-at", "截止时间"], ["created-at", "创建时间"], ["updated-at", "更新时间"], ["completed-at", "完成时间"]]) {
    assert.match(taskListPanel, new RegExp(`data-task-sort-mode="${mode}"[\\s\\S]*?<span>${label}<\\/span>`));
  }
  assert.match(appJs, /taskSortMode:\s*["']manual["']/);
  ```

  Extract `sortTasksByTaskCenterMode` with `extractFunctionBody`, execute it with a state object, and assert that newest dates are first, blank dates are last, equal dates retain input order, and `manual` returns the original order.

- [ ] **Step 2: Update the cache-version expectations to the future sort-menu version**

  Replace all five occurrences of `20260722-task-filter-panel-boundary` in this test file with `20260722-task-sort-menu`, so stale cached assets fail the test.

- [ ] **Step 3: Run the targeted test to verify it fails**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: failure reporting that the sort-menu markup/state/helper is absent.

### Task 2: Add the Task Center sorting markup and styling

**Files:**
- Modify: `frontend/index.html:10,924-958,2722`
- Modify: `frontend/styles-ui-system.css:2448-2540`

- [ ] **Step 1: Replace the static sort button with an accessible menu control**

  Replace the current static sort button with this structure, retaining its existing SVG icon:

  ```html
  <div class="task-sort-control">
    <button id="taskSortMenuButton" class="task-list-toolbar-item" type="button" aria-label="任务排序：拖拽自定义" aria-haspopup="menu" aria-expanded="false" aria-controls="taskSortMenu">
      <!-- existing sort SVG -->
      <span>排序：</span><span id="taskSortMenuLabel">拖拽自定义</span>
    </button>
    <section id="taskSortMenu" class="task-sort-menu" role="menu" aria-label="任务排序方式" hidden>
      <button type="button" role="menuitemradio" data-task-sort-mode="manual" aria-checked="true"><span>拖拽自定义</span><span class="task-sort-menu-check" aria-hidden="true">√</span></button>
      <button type="button" role="menuitemradio" data-task-sort-mode="start-at" aria-checked="false"><span>开始时间</span><span class="task-sort-menu-check" aria-hidden="true">√</span></button>
      <button type="button" role="menuitemradio" data-task-sort-mode="due-at" aria-checked="false"><span>截止时间</span><span class="task-sort-menu-check" aria-hidden="true">√</span></button>
      <button type="button" role="menuitemradio" data-task-sort-mode="created-at" aria-checked="false"><span>创建时间</span><span class="task-sort-menu-check" aria-hidden="true">√</span></button>
      <button type="button" role="menuitemradio" data-task-sort-mode="updated-at" aria-checked="false"><span>更新时间</span><span class="task-sort-menu-check" aria-hidden="true">√</span></button>
      <button type="button" role="menuitemradio" data-task-sort-mode="completed-at" aria-checked="false"><span>完成时间</span><span class="task-sort-menu-check" aria-hidden="true">√</span></button>
    </section>
  </div>
  ```

- [ ] **Step 2: Scope menu CSS to Task Center**

  Add `.task-sort-control` as a positioned, non-growing toolbar control. Add `.task-sort-menu` rules parallel to `.task-status-menu`: absolute positioning below the trigger, `z-index: 12`, compact 6px border radius, white surface, UI border and card shadow. Reuse the menu button spacing and Microsoft YaHei `√` check treatment; hide the check when `aria-checked="false"` and colour checked items with `var(--ui-brand)`.

- [ ] **Step 3: Bump the served asset versions**

  In `frontend/index.html`, change both references from `20260722-task-filter-panel-boundary` to `20260722-task-sort-menu`:

  ```html
  <link rel="stylesheet" href="/styles-ui-system.css?v=20260722-task-sort-menu" />
  <script src="/app.js?v=20260722-task-sort-menu"></script>
  ```

### Task 3: Connect menu state, interaction, and stable task ordering

**Files:**
- Modify: `frontend/app.js:155-163,325-332,1325-1344,1603-1640,1867-1889,5661-5668`

- [ ] **Step 1: Define state and DOM references**

  Add `taskSortMode: "manual"` next to `taskStatusScope`, and add these DOM references next to the status menu elements:

  ```js
  taskSortMenuButton: $("#taskSortMenuButton"),
  taskSortMenuLabel: $("#taskSortMenuLabel"),
  taskSortMenu: $("#taskSortMenu"),
  ```

- [ ] **Step 2: Add menu render/close helpers and a pure stable sorter**

  Add `closeTaskSortMenu()` to hide the menu and reset `aria-expanded`. Add `renderTaskSortMenu()` with this label map:

  ```js
  const taskSortLabels = {
    manual: "拖拽自定义",
    "start-at": "开始时间",
    "due-at": "截止时间",
    "created-at": "创建时间",
    "updated-at": "更新时间",
    "completed-at": "完成时间",
  };
  ```

  The renderer updates `taskSortMenuLabel`, the trigger aria-label, and every menu item's `aria-checked` value. Define `sortTasksByTaskCenterMode(tasks)` with this mapping:

  ```js
  const sortFieldByMode = {
    "start-at": "start_date",
    "due-at": "due_date",
    "created-at": "created_at",
    "updated-at": "updated_at",
    "completed-at": "completed_at",
  };
  ```

  Return the supplied task array untouched for `manual`. Otherwise decorate each task with its original index and parsed timestamp, sort valid timestamps newest first, place invalid/missing timestamps last, use original index as the final comparison, and return the undecorated tasks.

- [ ] **Step 3: Wire mutual-exclusion and selection events**

  Add trigger and menu click handlers mirroring `taskStatusMenu`. Opening sorting must close status, filter and field-config overlays; opening any of those existing overlays must close sorting. Selecting a valid mode updates `state.taskSortMode`, renders the menu, re-renders `state.tasks`, then closes the menu. Extend the document capture-click and Escape handlers to close sorting when appropriate.

- [ ] **Step 4: Apply sorting at the task-render boundary**

  Change the beginning of `renderTasks` to preserve the required sequence:

  ```js
  const taskItems = sortTasksByTaskCenterMode(
    filterTasksByTaskCenterConditions(filterTasksByStatusScope(tasks)),
  );
  ```

  Leave `renderTaskTable`, counts and row handlers untouched.

### Task 4: Preserve completed timestamps in MySQL task payloads

**Files:**
- Modify: `backend/internal/store/mysql_cli_test.go`
- Modify: `backend/internal/store/mysql_cli.go:791-872,2349-2370`

- [ ] **Step 1: Write failing store tests for the completed-time projection and mapping**

  Add tests that require the shared task SQL projection to contain `completed_at` and require `taskFromRow` to parse a non-empty completed timestamp into `domain.Task.CompletedAt` while preserving `nil` for an empty value. The expected mapped value is a UTC timestamp corresponding to `2026-07-22 10:30:00`.

- [ ] **Step 2: Run the store test to verify it fails**

  Run:

  ```powershell
  go test ./internal/store -run 'Test(TaskSelectColumnsIncludeCompletedAt|TaskFromRowMapsCompletedAt)$' -count=1
  ```

  Expected: FAIL because the shared projection does not yet exist and `taskFromRow` does not populate `CompletedAt`.

- [ ] **Step 3: Add the smallest shared projection and mapping fix**

  Define a `taskSelectColumns` constant containing the current `tasks` columns plus `completed_at` before `created_at`. Use it in both `ListTasks` and `TaskByID` SELECT statements. In `taskFromRow`, parse `row["completed_at"]` with the existing nullable-time helper and assign it to `CompletedAt`.

- [ ] **Step 4: Run the store test to verify it passes**

  Run:

  ```powershell
  go test ./internal/store -run 'Test(TaskSelectColumnsIncludeCompletedAt|TaskFromRowMapsCompletedAt)$' -count=1
  ```

  Expected: PASS; the selected task list/detail data now contains the field the front-end completed-time mode reads.

### Task 5: Verify the implementation and source hygiene

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the full UI contract test**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: all tests pass, including the new sort-menu contract and stable ordering assertions.

- [ ] **Step 2: Check JavaScript syntax**

  Run:

  ```powershell
  node --check frontend/app.js
  ```

  Expected: exit code 0 with no syntax output.

- [ ] **Step 3: Check tracked file whitespace**

  Run:

  ```powershell
  git diff --check -- frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
  ```

  Expected: no new whitespace errors. Preserve unrelated working-tree changes and do not stage or commit them.
