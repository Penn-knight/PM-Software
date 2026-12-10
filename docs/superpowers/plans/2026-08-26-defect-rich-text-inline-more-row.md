# Defect Rich Text Inline More Row Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the defect rich-text floating More popup with the approved inline second toolbar row in create, edit, and detail editors.

**Architecture:** Keep the existing shared `createBugRichTextEditor` command and picker lifecycle, but render the More panel as a toolbar sibling that remains in the editor's normal document flow. CSS presents the main row and the conditional secondary row without horizontal scrolling, while existing mutual exclusion, outside-click, Escape, disabled, and destroy behavior remains shared.

**Tech Stack:** Vanilla JavaScript ES modules, DOM APIs, CSS, Node.js built-in test runner.

---

### Task 1: Lock the inline-row DOM and interaction contract

**Files:**
- Modify: `frontend/tests/bug-rich-text.test.mjs:1367-1440`

- [ ] **Step 1: Change the More regression test to require an inline toolbar row**

Assert that the panel uses `role="toolbar"`, stays inside the editor host, is not appended to `document.body`, contains exactly `task-list`, `align-left`, `align-center`, and `align-right`, and retains command execution, outside-click, Escape, mutual-exclusion, disabled, and destroy behavior.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `node --test --test-name-pattern="More" frontend/tests/bug-rich-text.test.mjs`

Expected: FAIL because the current More element is a portaled `role="menu"` popup.

### Task 2: Implement the shared inline second row

**Files:**
- Modify: `frontend/bug-rich-text.js:1197-1495`
- Modify: `frontend/bug-rich-text.js:1718-1765`

- [ ] **Step 1: Keep the More panel in the editor DOM**

Append the More panel after the main toolbar, exclude it from `portalPickerMenu()` and `restorePickerMenu()`, use `role="toolbar"` with an accessible label, and keep `aria-expanded` synchronized on the trigger.

- [ ] **Step 2: Preserve existing commands and closure behavior**

Reuse `runAction`, picker mutual exclusion, outside-pointer handling, Escape handling, disabled handling, and listener cleanup. Selecting an alignment or task-list command still closes the second row after execution.

- [ ] **Step 3: Run the focused behavior tests and verify GREEN**

Run: `node --test --test-name-pattern="More" frontend/tests/bug-rich-text.test.mjs`

Expected: PASS.

### Task 3: Match the reference layout

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:26480-26745`
- Modify: `frontend/styles-ui-system.css:9199-9315`

- [ ] **Step 1: Write the failing CSS contract**

Require a 44px first row, a hidden inline second row that becomes a horizontal flex row when open, no fixed positioning or shadow, 28px compact icon buttons, and no horizontal scrollbar in create, edit, or detail editors.

- [ ] **Step 2: Run the focused UI contract and verify RED**

Run: `node --test --test-name-pattern="rich-text.*More|defect editors" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL on the current fixed-popup declarations.

- [ ] **Step 3: Implement the inline second-row CSS**

Keep the More trigger fixed at the right of the first row. Style the sibling More panel as an in-flow horizontal row with the same border and control language as the first row, and make hidden state authoritative.

- [ ] **Step 4: Run focused and full verification**

Run:

```powershell
node --check frontend/bug-rich-text.js
node --test frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: rich-text tests pass; UI suite has no new failures beyond any recorded unrelated baseline failure.

### Task 4: Verify in the browser

**Files:**
- Verify only: `frontend/bug-rich-text.js`
- Verify only: `frontend/styles-ui-system.css`

- [ ] **Step 1: Verify all three entry points**

Open new defect, edit defect, and defect detail. In each, click More and confirm the second row expands below the first row, contains exactly four controls, has no horizontal scrollbar or floating shadow, and the editable body starts below it.

- [ ] **Step 2: Verify close and command behavior**

Confirm repeat-click, outside-click, and Escape close the row; task-list and all three alignment commands still apply successfully.
