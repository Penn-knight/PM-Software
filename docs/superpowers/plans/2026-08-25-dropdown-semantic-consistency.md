# Dropdown Semantic Consistency Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every non-date categorical dropdown use a complete, consistent semantic color map while hiding dropdown arrows in the new-defect sidebar.

**Architecture:** Keep `frontend/compact-dropdown.js` as the single renderer and use its existing `data-value` attributes as the styling contract. Extend only the shared CSS value map and add one create-sidebar-scoped chevron override.

**Tech Stack:** HTML, CSS, vanilla JavaScript, Node.js test runner

---

### Task 1: Lock the shared semantic contract

**Files:**
- Modify: `frontend/tests/compact-dropdown.test.mjs`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing assertions**

Assert that all live task and defect enum values appear in the shared `.compact-dropdown__option[data-value=...]` color map, placeholder values are not colored, and the create-sidebar chevron resolves to `display: none`.

- [ ] **Step 2: Verify the tests fail**

Run: `node --test --test-name-pattern "semantic dropdown|create sidebar hides" frontend/tests/compact-dropdown.test.mjs frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because assigned/in-progress/ready-for-test/reopened and create-sidebar chevron rules are incomplete.

### Task 2: Complete shared colors and hide create arrows

**Files:**
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Add the minimal shared CSS**

Add exact `data-value` mappings for task/defect status, type, severity, priority, reproducibility, and platform values. Use existing table badge colors so the trigger and menu label match. Add:

```css
body.ui-a-theme .defect-create-modal-box .bug-create-side-panel .compact-dropdown__chevron {
  display: none;
}
```

- [ ] **Step 2: Verify targeted tests pass**

Run: `node --test --test-name-pattern "semantic dropdown|create sidebar hides" frontend/tests/compact-dropdown.test.mjs frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 3: Publish and regress

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Bump the shared asset cache token**

Replace `20260825-global-compact-dropdown-v5` with `20260825-global-compact-dropdown-v6` in every local entry and imported module reference.

- [ ] **Step 2: Run complete dropdown/design tests**

Run: `node --test frontend/tests/compact-dropdown.test.mjs frontend/tests/ui-design-system.test.mjs`

Expected: All dropdown-related tests pass; any unrelated pre-existing date-panel width failure is reported separately.

- [ ] **Step 3: Verify served assets and whitespace**

Run: `git diff --check -- frontend/styles-ui-system.css frontend/index.html frontend/app.js frontend/tests/compact-dropdown.test.mjs frontend/tests/ui-design-system.test.mjs`

Expected: no whitespace errors.
