# AI Sidebar and History Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Align AI sidebar controls, task history, and page spacing with the existing project-management view.

**Architecture:** Keep the AI page markup and data flow unchanged. Add only AI-scoped CSS overrides that mirror existing Project Management flat-panel rules, then protect the visual invariants with static frontend tests.

**Tech Stack:** HTML, CSS, Node.js built-in test runner.

---

### Task 1: Lock down the expected AI layout

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

Add a test that requires AI child input/select controls to share `box-sizing: border-box` and `height: 34px`, and requires the AI content area/history panel to use the same 12px content frame and zero table gap as Project Management.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: the new test fails because no AI-specific flat history rules or fixed control sizing exist.

### Task 2: Apply the scoped CSS alignment

**Files:**
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add the minimum CSS declarations**

Apply these AI-only rules:

```css
body.ui-a-theme:not(.is-login)[data-active-view="ai"] .content-area {
  padding: 12px;
}

body.ui-a-theme:not(.is-login)[data-active-view="ai"] .data-panel {
  padding: 0;
}

body.ui-a-theme:not(.is-login)[data-active-view="ai"] .data-panel > .panel-head {
  margin-bottom: 0;
}

body.ui-a-theme:not(.is-login)[data-active-view="ai"] .table-wrap {
  background: transparent;
  border: 0;
  border-radius: 0;
}
```

Add `box-sizing: border-box` and `height: 34px` to the shared AI sidebar input/select rule.

- [ ] **Step 2: Run the full frontend UI test file**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass.

### Task 3: Verify scope and handoff

**Files:**
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Inspect the change set**

Run: `git diff --no-index -- /dev/null frontend/styles-ui-system.css` only if a baseline is available; otherwise use targeted `rg` output to confirm that every added selector is scoped to `[data-active-view="ai"]`.

- [ ] **Step 2: Record verification**

Use the fresh Node test output as the completion evidence. The repository is currently unborn and entirely untracked, so do not stage, commit, or reset user files.
