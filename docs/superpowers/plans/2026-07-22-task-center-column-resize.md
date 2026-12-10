# Task Center Column Resize Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every visible non-title Task Center table field a hover-only left-edge resize handle with live blue drag feedback.

**Architecture:** The existing dynamic task-field renderer remains the source of truth for headers. A per-field in-memory width map restores widths whenever `renderTaskTable` runs, while one delegated pointer interaction updates the active header and a single overlay guide in the table wrapper.

**Tech Stack:** Vanilla JavaScript, scoped CSS, Node built-in test runner.

---

### Task 1: Specify the task-only resize contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

Add assertions that require the task renderer to create a `data-task-column-resize-key` control for each dynamic field, require `task-column-resize-handle` CSS to remain scoped to `#taskTable`, and require an active drag guide class.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: the new contract fails because no task column resize control or guide exists yet.

### Task 2: Render, resize, and style task-only columns

**Files:**
- Modify: `frontend/app.js:1165-1288,5219-5248`
- Modify: `frontend/styles-ui-system.css:1315-1344`

- [ ] **Step 1: Add minimal renderer and pointer state**

Add a `taskFieldColumnWidths` map, render a left-edge handle for each visible task field, and store numeric widths by field key. Add one delegated pointer-down/move/up path that updates the matching header width with a 96px minimum and toggles the guide.

- [ ] **Step 2: Add scoped visual feedback**

Set only `#taskTable` to fixed table layout. Style the handle as two narrow gray vertical lines that become visible on header hover/focus/drag, and style the guide as a blue vertical line with a bottom horizontal cap.

- [ ] **Step 3: Run test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass, including the new resize contract.

### Task 3: Verify syntax and regression safety

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run static checks**

Run: `node --check frontend/app.js`

Expected: exit code 0.

- [ ] **Step 2: Run whitespace check**

Run: `git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0; line-ending notices are acceptable.

- [ ] **Step 3: Verify in the running Task Center**

Open the task list, hover a non-title header, drag its left-edge handle, and confirm the blue guide appears only while dragging and the field width remains after a status-scope rerender.

### Task 4: Keep the guide out of the press-only state

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js:1165-1175,5268-5335,1517-1524`

- [ ] **Step 1: Write the failing regression test**

Require a named horizontal movement threshold, require the blue guide to be activated from `updateTaskColumnResize` rather than `startTaskColumnResize`, and require cleanup on `lostpointercapture` and `window` blur.

- [ ] **Step 2: Run the regression test and verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: the new assertions fail because the old start handler activates the guide on pointer down and no loss-of-capture cleanup exists.

- [ ] **Step 3: Implement the minimal drag-state correction**

Keep pointer capture on press, but delay the `is-dragging`, guide, and body classes until horizontal travel reaches 3px. Clear the active guide on pointer-up, pointer-cancel, lost pointer capture, and window blur.

- [ ] **Step 4: Run the full suite and manual page check**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass. In the running Task Center, a press without movement keeps only the gray double-line handle, and a horizontal drag shows blue feedback only until release.
