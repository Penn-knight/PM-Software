# Task Center Status Checkmark Typography Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans for this inline implementation. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render the selected Task Center status mark with the Microsoft YaHei `√` glyph and regular weight.

**Architecture:** Keep the existing menu state and visibility selectors. Replace only the mark text and scope its typography rules to `.task-status-menu-check`.

**Tech Stack:** Static HTML, CSS, Node.js test runner.

---

### Task 1: Refine the status-menu selection mark

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:358-447`
- Modify: `frontend/index.html:930-933`
- Modify: `frontend/styles-ui-system.css:2451-2457`

- [ ] **Step 1: Write the failing test**

Assert that all three `.task-status-menu-check` spans use `√`, and assert that the status-check CSS explicitly uses `"Microsoft YaHei", sans-serif`, `font-weight: 400`, and `line-height: 1`.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task center status menu filters the loaded task list"`

Expected: FAIL because the current mark is `✓` and does not have its own typography declaration.

- [ ] **Step 3: Write the minimal implementation**

Replace the three status-menu check characters with `√`, then add the three requested typography declarations only to `.task-status-menu-check`.

- [ ] **Step 4: Run the focused test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task center status menu filters the loaded task list"`

Expected: PASS.

- [ ] **Step 5: Run the full verification suite**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass.

No staging or commit is performed because this workspace contains pre-existing user changes.
