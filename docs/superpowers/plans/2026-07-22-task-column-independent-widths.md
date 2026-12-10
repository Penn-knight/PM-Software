# Task Center Independent Column Widths Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let every non-title Task Center field change width independently without affecting another field.

**Architecture:** Preserve widths in the existing per-field map. Snapshot all visible field widths when resizing begins, render each dynamic header with an explicit width, and set the table's pixel width to the visible-column sum so the existing wrapper handles horizontal overflow.

**Tech Stack:** Vanilla JavaScript, scoped CSS, Node built-in test runner.

---

### Task 1: Specify independent-width contracts

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing assertions**

Require a `taskDefaultColumnWidth` constant, a width-snapshot helper that records every visible dynamic field, right-edge resize-handle CSS, and a table-width synchronizer that writes the combined pixel width.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the current code saves only the active field, uses a left-edge handle, and keeps the table at 100% width.

### Task 2: Preserve each field's width independently

**Files:**
- Modify: `frontend/app.js:1168-1171,5237-5334`
- Modify: `frontend/styles-ui-system.css:1327-1365`

- [ ] **Step 1: Add width capture and total-width synchronization**

Use the current rendered header widths as defaults at resize start. Store every visible dynamic field width, render those widths on every dynamic header, and set `#taskTable` to the sum of the 118px title and all visible field widths.

- [ ] **Step 2: Make the handle resize its own field**

Move the visual control to the right edge of each dynamic header. Update drag arithmetic so moving right enlarges the active field; keep the blue guide aligned to that drag edge.

- [ ] **Step 3: Run the test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass.

### Task 3: Verify actual independent drag behavior

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Run static checks**

Run: `node --check frontend/app.js`

Expected: exit code 0.

- [ ] **Step 2: Drag the Assignee handle in the running Task Center**

Record all header widths before and after a 40px widening drag. The Assignee column alone must change from 118px to 158px; the other six must remain 118px.
