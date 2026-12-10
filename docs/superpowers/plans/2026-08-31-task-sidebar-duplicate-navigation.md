# Task Sidebar Duplicate Navigation Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure Task Center displays only its own sidebar structure tree and never reveals the Defect Management tree.

**Architecture:** Keep the shared `.task-structure-section` default-hidden contract, but narrow the Task Center reveal rule to the unique `#taskStructureSection` element. Strengthen the existing sidebar contract test so it fails whenever a Task Center rule reveals every shared structure section.

**Tech Stack:** Static HTML, CSS, Node.js built-in test runner, regular-expression contract tests.

---

### Task 1: Lock the Task Center sidebar visibility boundary

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:9244-9279`
- Modify: `frontend/styles-ui-system.css:4521-4528`

- [ ] **Step 1: Strengthen the existing test so it fails on the shared selector**

In `task center provides its dedicated work, quick-access, and task-list navigation tree`, replace the broad visibility assertion with these exact boundary assertions:

```js
  assert.match(
    uncommentedSystemCss,
    /body\.ui-a-theme:not\(\.is-login\)\[data-active-view="tasks"\] \.side-panel #taskStructureSection\s*\{[\s\S]*?display:\s*flex\s*!important/i,
    "Task Center must reveal only its own structure tree",
  );
  assert.doesNotMatch(
    uncommentedSystemCss,
    /body\.ui-a-theme:not\(\.is-login\)\[data-active-view="tasks"\] \.side-panel \.task-structure-section\s*\{/i,
    "Task Center must not reveal every shared structure tree, including Defect Management",
  );
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern "task center provides its dedicated work, quick-access, and task-list navigation tree" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the current stylesheet reveals `.task-structure-section` instead of `#taskStructureSection`.

- [ ] **Step 3: Apply the minimal selector fix**

Change only the selector in `frontend/styles-ui-system.css`:

```css
body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .side-panel #taskStructureSection {
  display: flex !important;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 0;
  min-height: 0;
  padding: 14px 12px;
}
```

Do not change the declarations or the Defect Management visibility rule.

- [ ] **Step 4: Run the focused test and verify GREEN**

Run:

```powershell
node --test --test-name-pattern "task center provides its dedicated work, quick-access, and task-list navigation tree" frontend/tests/ui-design-system.test.mjs
```

Expected: 1 test, 1 pass, 0 fail.

- [ ] **Step 5: Run sidebar-related regression tests**

Run:

```powershell
node --test --test-name-pattern "task center|sidebar|structure tree" frontend/tests/ui-design-system.test.mjs
```

Expected: all selected tests pass.

- [ ] **Step 6: Run the complete UI suite and record the known baseline**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: the new sidebar contract passes. If the existing seven unrelated failures remain, report them without treating them as introduced by this fix.

- [ ] **Step 7: Stage only this fix and inspect the staged diff**

Because `frontend/styles-ui-system.css` contains unrelated user changes, stage only the selector hunk:

```powershell
git add -- frontend/tests/ui-design-system.test.mjs
git add -p -- frontend/styles-ui-system.css
git diff --cached --check
git diff --cached -- frontend/tests/ui-design-system.test.mjs frontend/styles-ui-system.css
```

Expected staged diff: one CSS selector replacement plus the two precise test assertions; no unrelated stylesheet hunks.

- [ ] **Step 8: Commit**

```powershell
git commit -m "fix: isolate task sidebar navigation"
```

Expected: one commit containing only the Task Center visibility boundary fix and its regression coverage.
