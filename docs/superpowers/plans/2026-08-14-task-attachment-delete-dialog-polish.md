# Task Attachment Delete Dialog Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the attachment-delete confirmation immediately after confirmation and make its danger button compact.

**Architecture:** Keep the existing single-delete request ownership token while hiding the dialog before awaiting the DELETE request. Finalize the hidden draft after the request settles, refresh only when the task still owns the request, and scope the width override to this dialog so other danger buttons remain unchanged.

**Tech Stack:** Vanilla JavaScript, HTML/CSS, Node test runner.

---

### Task 1: Immediate dialog dismissal with request ownership preserved

**Files:**
- Modify: `frontend/app.js:10226-10330`
- Test: `frontend/tests/ui-design-system.test.mjs:14-340`

- [x] **Step 1: Write the failing state-machine test**

Extend the existing attachment-delete test with a deferred DELETE promise. After one microtask, assert the dialog dismissal dependency has run before the request settles, while refresh and activity have not run. On failure, assert the dialog stays closed, the attachment is not refreshed away, and an error is logged.

- [x] **Step 2: Run the focused test to verify RED**

Run:

```powershell
node --test --test-name-pattern="task attachment delete" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the current state machine closes only after DELETE and refresh.

- [x] **Step 3: Implement the minimal lifecycle change**

Add a hide-only helper that makes the dialog invisible and restores focus without clearing the owned draft. Call it immediately after pending ownership is installed. Keep the request deduplication token until settlement, then force-close the hidden draft to clear it. Preserve the current stale-task guards and error logging.

- [x] **Step 4: Run the focused test to verify GREEN**

Run the focused command again. Expected: PASS.

### Task 2: Compact danger button and browser cache invalidation

**Files:**
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: Write the failing CSS/cache contract**

Assert the attachment-delete dialog danger button has `width: auto`, `min-width: 72px`, and compact horizontal padding. Assert all frontend entry assets share a new `20260814-task-attachment-delete-v2` token.

- [x] **Step 2: Run the focused test to verify RED**

Run the focused command. Expected: FAIL because the danger button inherits `width: 120px` and assets still use the v1 token.

- [x] **Step 3: Add the scoped style and update cache tokens**

Add a `.task-attachment-delete-dialog .modal-btn-danger` override with automatic width and a 72px minimum. Replace only the attachment-delete v1 entry token with v2 in the existing frontend entry points and tests.

- [x] **Step 4: Verify all frontend behavior**

Run:

```powershell
node --check frontend/app.js
node --test frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: syntax check exit `0`, full UI suite has `0` failures, and diff check exits `0`.

No commit is created because the user explicitly requested saved working-tree changes only.
