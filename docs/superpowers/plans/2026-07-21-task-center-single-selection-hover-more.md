# Task Center Single Selection and Hover More Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure that exactly one task-center filter is selected at a time and show each task-list more button only while its row is hovered or focused.

**Architecture:** Replace the two independent task-center group selections with one filter key that drives every task-center button's visual and accessibility state. Keep task-list menu behavior unchanged, but use CSS visibility rules on its existing wrapper so the ellipsis is hidden without changing the row layout.

**Tech Stack:** HTML, native JavaScript, CSS, Node built-in test runner.

---

### Task 1: Add regressions for single task-center selection and hover-only more controls

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs:1358-1391`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add a failing single-selection assertion to the task-center filter test**

  Add these assertions after the existing `expectedFilters` loop:

  ```js
  assert.doesNotMatch(
    taskTree,
    /task-tree-shortcut active/,
    "quick-access must not start selected while the work filter is selected",
  );
  assert.match(
    appJs,
    /taskCenterFilter:\s*"responsible"/,
    "task-center navigation must have one current filter key",
  );
  assert.match(
    appJs,
    /state\.taskCenterFilter = filter[\s\S]*?renderTaskCenterNavigation\(\)/,
    "clicking a filter must replace the one current selection",
  );
  assert.match(
    appJs,
    /const active = state\.taskCenterFilter === filter/,
    "every task-center item must derive active state from the one shared key",
  );
  ```

- [ ] **Step 2: Add failing CSS assertions for the task-list more button**

  Add a test that reads `uncommentedSystemCss` and asserts all of the following selectors and declarations:

  ```js
  assert.match(
    uncommentedSystemCss,
    /\.task-list-more\s*\{[\s\S]*?opacity:\s*0[\s\S]*?visibility:\s*hidden[\s\S]*?pointer-events:\s*none/,
  );
  assert.match(
    uncommentedSystemCss,
    /\.task-list-item:hover\s+\.task-list-more,[\s\S]*?\.task-list-item:focus-within\s+\.task-list-more[\s\S]*?opacity:\s*1[\s\S]*?visibility:\s*visible[\s\S]*?pointer-events:\s*auto/,
  );
  ```

- [ ] **Step 3: Run the test suite and confirm the new assertions fail**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: the task-center test fails because quick access has a second `active` class and the CSS lacks hidden hover-only rules.

### Task 2: Drive all task-center filter buttons from one selection key

**Files:**

- Modify: `frontend/index.html:136-175`
- Modify: `frontend/app.js:190-193,824-836,2686-2693`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Remove the second static initial selection from quick access**

  Change the `我创建的` button so it has no initial `active` class and no `aria-current` attribute. Leave the existing `我负责的` initial selection unchanged.

- [ ] **Step 2: Replace the dual selection state with one current filter value**

  Replace the existing state shape:

  ```js
  taskCenterFilters: {
    work: "responsible",
    shortcut: "created",
  },
  ```

  with:

  ```js
  taskCenterFilter: "responsible",
  ```

- [ ] **Step 3: Update the click handler to replace the current value**

  Use the filter value directly and remove the group ownership check:

  ```js
  const filter = button.dataset.taskCenterFilter;
  if (!filter) return;

  state.taskCenterFilter = filter;
  renderTaskCenterNavigation();
  setView("tasks");
  await loadTasks();
  ```

- [ ] **Step 4: Render every button from the same current key**

  In `renderTaskCenterNavigation`, calculate active state with:

  ```js
  const filter = button.dataset.taskCenterFilter;
  const active = state.taskCenterFilter === filter;
  button.classList.toggle("active", active);
  button.setAttribute("aria-current", active ? "page" : "false");
  ```

- [ ] **Step 5: Re-run the test suite and confirm the single-selection assertions pass**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: the new selection-state assertions pass; any remaining failure is limited to the hover-only more-control assertions.

### Task 3: Hide task-list more controls until hover, focus, or an open menu

**Files:**

- Modify: `frontend/styles-ui-system.css:2900-2931`
- Modify: `frontend/index.html:10,2686`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add default hidden state without layout changes**

  Extend the existing `.task-list-more` declaration with:

  ```css
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity .16s ease, visibility .16s ease;
  ```

- [ ] **Step 2: Show the control for pointer and keyboard users**

  Add this rule after the default declaration:

  ```css
  body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-list-item:hover .task-list-more,
  body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-list-item:focus-within .task-list-more,
  body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .task-list-more:has(.task-list-more-button[aria-expanded="true"]) {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
  }
  ```

- [ ] **Step 3: Bump task-center CSS and JavaScript cache versions**

  Replace both resource query versions in `frontend/index.html` with `20260721-task-center-single-selection-hover-more`:

  ```html
  <link rel="stylesheet" href="/styles-ui-system.css?v=20260721-task-center-single-selection-hover-more" />
  <script src="/app.js?v=20260721-task-center-single-selection-hover-more"></script>
  ```

  Update every matching cache-version assertion in `frontend/tests/ui-design-system.test.mjs`.

- [ ] **Step 4: Run full verification**

  Run: `node --check frontend/app.js`

  Expected: exit code 0.

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: all tests pass.

  Run: `git diff --check`

  Expected: exit code 0; existing workspace line-ending warnings are acceptable.

- [ ] **Step 5: Keep the direct-workspace changes uncommitted**

  Do not stage, commit, reset, or clean any files. The user authorized direct edits in the current dirty workspace and did not request Git history changes.
