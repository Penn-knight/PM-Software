# Task Title Hover and Inline Edit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Match the provided title hover and inline-edit references while preserving title-only persistence.

**Architecture:** `renderTaskTitleCell` emits either the normal edit trigger plus detail hit area, or a full-width editor without a confirmation button. The delegated task-row click handler saves only when an edit-mode cell itself is clicked outside its input. CSS supplies the reference hover and focused-edit states.

**Tech Stack:** Native JavaScript, CSS, Node `node:test`.

---

### Task 1: Lock the requested title states

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing assertions**

```js
assert.doesNotMatch(taskTitleCellRenderer, /task-title-inline-save/);
assert.match(appJs, /task-title-cell-editing[\s\S]*?saveTaskTitleInlineEdit/);
assert.match(uncommentedSystemCss, /\.task-title-inline-edit:hover[\s\S]*?border-color:\s*#D0D5DD/i);
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task title text edits inline"`

Expected: FAIL because the current control includes the green confirmation button and has no edit-cell blank-click save path.

### Task 2: Implement the matching interaction

**Files:**
- Modify: `frontend/app.js:6680-6697`
- Modify: `frontend/app.js:8366-8405`
- Modify: `frontend/styles-ui-system.css:633-710`

- [ ] **Step 1: Remove the confirmation button and retain a full-width editor**

Render only the `data-task-title-inline-input` input inside the edit cell; keep `data-task-title-inline-edit` for the title text and `data-task-detail-trigger` for the normal-state blank area.

- [ ] **Step 2: Save from blank edit-cell clicks**

In the delegated click handler, detect `.task-title-cell-editing` after title/save controls but before the detail trigger. When the target is outside the input, call `saveTaskTitleInlineEdit` for that cell's input and return.

- [ ] **Step 3: Apply reference styles**

Use a compact light-grey border and fill for normal title hover/focus. Give the edit input a square, full-width, blue focused border matching the second reference.

### Task 3: Verify the behaviour

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run focused regression**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "task title text edits inline"`

Expected: PASS.

- [ ] **Step 2: Run complete frontend regression and syntax check**

Run: `node --check frontend/app.js`

Run: `node --test frontend/tests/ui-design-system.test.mjs frontend/tests/login-tech-background.test.mjs`

Expected: exit code 0.
