# Shared Semantic Tag Style Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make task-center, defect-list, and detail semantic tags share one Microsoft YaHei, black-text, 22px-high, 3px-radius rectangular visual contract.

**Architecture:** Add one final shared theme contract in `styles-ui-system.css` that overrides older component-specific geometry without changing business markup. Semantic variants continue to own only their background colors. A source-level UI regression test locks the shared selectors and prevents `status-pill` from restoring the old round shape or leading dot.

**Tech Stack:** HTML, CSS, JavaScript, Node.js built-in test runner.

---

### Task 1: Lock the shared semantic-tag contract with a failing test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:28605`

- [ ] **Step 1: Replace the defect-only geometry assertion with a shared contract assertion**

```js
test("task and defect semantic tags share one rectangular visual contract", () => {
  assert.match(systemCss, /Shared semantic tag contract/);
  assert.match(
    systemCss,
    /:is\([\s\S]*?\.status-pill[\s\S]*?\.task-status-badge[\s\S]*?\.task-priority-badge[\s\S]*?\.bug-field-badge[\s\S]*?\)\s*\{[\s\S]*?font-family:\s*"Microsoft YaHei",\s*"微软雅黑",\s*sans-serif;[\s\S]*?color:\s*#111827;[\s\S]*?font-size:\s*var\(--ui-state-tag-font-size\);[\s\S]*?min-height:\s*22px;[\s\S]*?padding:\s*0 6px;[\s\S]*?border-radius:\s*3px;/,
  );
  assert.match(systemCss, /\.status-pill::before\s*\{[\s\S]*?display:\s*none;/);
});
```

- [ ] **Step 2: Run the focused test and verify the current CSS fails**

Run: `node --test --test-name-pattern="task and defect semantic tags share" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the current global `.status-pill` still has `border-radius: 999px` and a visible `::before` marker.

### Task 2: Add the final shared rectangular tag contract

**Files:**
- Modify: `frontend/styles-ui-system.css:10587`

- [ ] **Step 1: Replace the defect-only typography override with one shared final contract**

```css
/* Shared semantic tag contract: task center, defect management, and details. */
body.ui-a-theme :is(
  .status-pill,
  .task-status-badge,
  .task-priority-badge,
  .bug-field-badge,
  .bug-create-value-tag,
  .task-detail-status,
  .task-detail-priority,
  .task-detail-priority-choice
) {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 0 6px;
  border-radius: 3px;
  color: #111827;
  font-family: "Microsoft YaHei", "微软雅黑", sans-serif;
  font-size: var(--ui-state-tag-font-size);
  font-weight: 500;
  line-height: 22px;
  white-space: nowrap;
}

body.ui-a-theme .status-pill::before {
  display: none;
}
```

- [ ] **Step 2: Keep semantic backgrounds but remove defect-only shape and typography duplication**

Retain the existing type, platform, reproducible, status, and priority background declarations. Delete only duplicated `font-family`, `color`, sizing, and shape declarations from the defect-only final block when they are covered by the shared contract.

- [ ] **Step 3: Run the focused tests**

Run: `node --test --test-name-pattern="task and defect semantic tags share|defect semantic badges|task center status" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 3: Invalidate browser caches and verify regressions

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Replace the cache token everywhere**

Replace `20260825-bug-tag-contrast-v1` with `20260825-shared-tag-style-v1` in all three files so the browser reloads the final stylesheet and imported modules consistently.

- [ ] **Step 2: Run the full frontend suite**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: the new shared-tag tests pass; report any unrelated pre-existing failure separately with its exact assertion.

- [ ] **Step 3: Check the changed files for whitespace errors**

Run: `git diff --check -- frontend/styles-ui-system.css frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0.

- [ ] **Step 4: Commit only if the user explicitly requests a commit**

Do not stage or commit the existing dirty worktree automatically.
