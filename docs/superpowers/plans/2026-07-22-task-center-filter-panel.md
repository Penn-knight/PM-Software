# Task Center Filter Panel Implementation Plan

> **For agentic workers:** Execute inline in this workspace. Do not create a worktree, stage files, or commit because this workspace contains user-owned changes.

**Goal:** Add the reference filter panel to the Task Center toolbar and filter loaded tasks immediately.

**Architecture:** Store an array of Task Center filter conditions in the existing frontend state. Render the panel declaratively from that state; a pure predicate applies all conditions after the existing status-scope predicate and before the current task table renderer. The feature is frontend-only and does not alter the task API.

**Tech Stack:** Static HTML, CSS, vanilla JavaScript, Node.js built-in test runner.

---

### Task 1: Define the filter-panel contract with a failing test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Add a test that requires a `#taskFilterButton` trigger, hidden `#taskFilterPanel`, an initial assignee/contains condition, the four operator labels, add/clear controls, and a pure `filterTasksByTaskCenterConditions(tasks)` helper.
- [ ] Evaluate the helper with matching, nonmatching, and unassigned task records so that `contains`, `does-not-contain`, `is-empty`, and `is-not-empty` have explicit expected results.
- [ ] Run `node --test frontend/tests/ui-design-system.test.mjs` and confirm that the new test fails because the panel and predicate do not yet exist.

### Task 2: Add Task Center-only panel markup and styles

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/styles-ui-system.css`

- [ ] Replace the static toolbar filter button with a `.task-filter-control` wrapper containing `#taskFilterButton` and `#taskFilterPanel`.
- [ ] Provide the panel title, right-aligned clear button, condition-list container, and add-condition button. Conditions are rendered by JavaScript to keep multi-condition state in one source of truth.
- [ ] Style the surface as a white toolbar-anchored card: 700px maximum width, one condition row, 32px controls, thin border, light shadow, list menus, and reference-like blue focus/active styling.
- [ ] Keep the panel visually isolated to `.task-filter-control` so it cannot change filters on other views.

### Task 3: Add state, rendering, event handling, and filtering

**Files:**
- Modify: `frontend/app.js`

- [ ] Add `taskFilterConditions`, `taskFilterPanelOpen`, and active dropdown state to `state`, plus element handles for the trigger, panel, condition list, and clear/add controls.
- [ ] Add condition definitions for the initial `assignee contains` rule, field and operator labels, and helpers to create, render, close, and clear conditions.
- [ ] Render each row with field, operator, and value buttons. The value button supports current project members; empty/not-empty hide the value control. Selecting any choice rerenders the panel and immediately calls `renderTasks(state.tasks)`.
- [ ] Bind trigger, add, clear, row selection, outside-click, and Escape. Opening this panel closes the status menu and field configuration panel; closing it only changes its own open state.
- [ ] Implement `filterTasksByTaskCenterConditions(tasks)` and call it after `filterTasksByStatusScope(tasks)` in `renderTasks`. Combine every condition with AND semantics and compare `task.assignee_id` against selected member IDs.

### Task 4: Complete verification

**Files:**
- Test: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/app.js`

- [ ] Run `node --test frontend/tests/ui-design-system.test.mjs` and require zero failures.
- [ ] Run `node --check frontend/app.js`.
- [ ] Run `git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`.
- [ ] Update the static asset query version in `frontend/index.html` so the browser fetches the current JavaScript and stylesheet.
