# Task Center Status Trigger Label Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans for this inline implementation. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Task Center status-filter trigger display the active status scope.

**Architecture:** Keep the existing `state.taskStatusScope` as the single source of truth. Extend the status-menu renderer so it updates both menu radio state and the trigger label/accessible name every time the scope is rendered.

**Tech Stack:** Static HTML, browser JavaScript, Node.js test runner.

---

### Task 1: Synchronize the status-filter trigger label

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:358-447`
- Modify: `frontend/index.html:925-934`
- Modify: `frontend/app.js:1141-1146`

- [ ] **Step 1: Write the failing test**

Add assertions that the trigger contains a dedicated label element, initializes as “未完成”, and that `renderTaskStatusMenu` maps `open`, `completed`, and `all` to their respective labels.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task center status menu filters the loaded task list"`

Expected: FAIL because the trigger still has the fixed label “全部任务” and the renderer does not update it.

- [ ] **Step 3: Write the minimal implementation**

Give the trigger label a `taskStatusMenuLabel` ID and default it to “未完成”. In `renderTaskStatusMenu`, map the current `state.taskStatusScope` to the appropriate Chinese label, update its text, and update the trigger `aria-label`.

- [ ] **Step 4: Run the focused test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task center status menu filters the loaded task list"`

Expected: PASS.

- [ ] **Step 5: Run the full verification suite**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass.

No staging or commit is performed because this workspace contains pre-existing user changes.
