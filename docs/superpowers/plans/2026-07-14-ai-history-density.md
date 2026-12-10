# AI History Density Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Center the AI sidebar generation action and reduce AI history top spacing by more than one third.

**Architecture:** Add only selectors scoped to `[data-active-view="ai"]`. Preserve the existing sidebar form, task table, controls, and other views.

**Tech Stack:** CSS and Node.js built-in test runner.

---

### Task 1: Add a failing layout contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Require centered button and compact AI history rules**

Add a test that requires `.ai-work-submit` to use `margin: 0 auto`, `align-items: center`, and `justify-content: center`; require the AI content frame to have `padding: 8px 12px 12px`; require its history heading to have `min-height: 40px` and `padding: 8px 20px`.

- [ ] **Step 2: Run the test before the stylesheet changes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because those density and centering declarations do not yet exist.

### Task 2: Apply the AI-only CSS

**Files:**
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add the minimum scoped declarations**

```css
body.ui-a-theme:not(.is-login)[data-active-view="ai"] .content-area {
  padding: 8px 12px 12px;
}

body.ui-a-theme:not(.is-login)[data-active-view="ai"] .data-panel > .panel-head {
  min-height: 40px;
  padding: 8px 20px;
}

body.ui-a-theme:not(.is-login)[data-active-view="ai"] .ai-sidebar-generator .ai-work-submit {
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto;
}
```

- [ ] **Step 2: Run the full frontend UI test suite**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass.

### Task 3: Verify scope

**Files:**
- Verify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Confirm every new rule includes the AI active-view selector**

Run: `rg -n -C 2 "data-active-view" frontend/styles-ui-system.css`

- [ ] **Step 2: Preserve the workspace**

The repository has no initial commit and all files are untracked. Do not stage, commit, reset, or delete files.
