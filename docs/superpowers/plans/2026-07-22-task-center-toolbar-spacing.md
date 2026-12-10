# Task Center Toolbar Spacing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans for this inline implementation. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Increase the spacing between Task Center toolbar fields to 20px without moving the new-task action.

**Architecture:** Use the existing Task Center-only `.task-list-toolbar` selector. Keep the shared `.task-list-actions` gap untouched so the change is scoped to the requested fields.

**Tech Stack:** CSS, Node.js test runner.

---

### Task 1: Increase Task Center toolbar field spacing

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:538-542`
- Modify: `frontend/styles-ui-system.css:2365-2370`

- [ ] **Step 1: Write the failing test**

Add an assertion that `.task-list-toolbar` declares `gap: 20px` and that `.task-list-actions` retains `gap: 8px`.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task center status menu filters the loaded task list"`

Expected: FAIL because the current toolbar gap is 14px.

- [ ] **Step 3: Write the minimal implementation**

Change only `.task-list-toolbar` from `gap: 14px` to `gap: 20px`.

- [ ] **Step 4: Run the focused test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task center status menu filters the loaded task list"`

Expected: PASS.

- [ ] **Step 5: Run the full verification suite**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass.

No staging or commit is performed because this workspace contains pre-existing user changes.
