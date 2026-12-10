# Task Tree Connector Line Weight Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Task Center parent-child connector uniformly 1px without changing its geometry or behavior.

**Architecture:** Retain the existing scoped CSS-variable geometry and change only the shared line-width variable. Update the existing contract test first so it proves the old 1.6px value is rejected, then apply the one-value production change and run focused plus full frontend verification.

**Tech Stack:** CSS custom properties, Node.js built-in test runner, browser-based local UI smoke test.

---

### Task 1: Lock the 1px connector contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:17624`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test expectation**

Change the connector contract from:

```js
lineWidth !== 1.6
```

to:

```js
lineWidth !== 1
```

- [ ] **Step 2: Run the focused test to verify it fails**

Run:

```powershell
node --test --test-name-pattern "task center continuous parent-child connector CSS" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `--task-tree-line-width` is still `1.6px`.

### Task 2: Apply the minimal CSS fix

**Files:**
- Modify: `frontend/styles-ui-system.css:2972`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Change only the shared line-width variable**

Replace:

```css
--task-tree-line-width: 1.6px;
```

with:

```css
--task-tree-line-width: 1px;
```

- [ ] **Step 2: Run the focused test to verify it passes**

Run:

```powershell
node --test --test-name-pattern "task center continuous parent-child connector CSS" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS.

- [ ] **Step 3: Run the complete frontend suite**

Run:

```powershell
$testFiles = Get-ChildItem frontend/tests -Filter *.test.mjs | ForEach-Object { $_.FullName }
node --test $testFiles
```

Expected: all tests pass.

- [ ] **Step 4: Verify the real Task Center view**

Open the local application, sign in with the existing local account, navigate to Task Center, expand a parent with at least two children, and confirm:

- Vertical and horizontal connector segments render at the same 1px weight.
- The elbow position, 6px radius, child indentation, continuation, and last-child termination remain unchanged.
- The browser console has no new errors.

### Task 3: Invalidate the cached connector stylesheet

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Require the new connector resource version in the connector contract**

Add an assertion that the design-system stylesheet uses `20260813-task-tree-connector-v1`, then run the focused connector test and confirm it fails against the old version token.

- [ ] **Step 2: Advance the shared frontend resource version**

Replace the previous shared token `20260813-code-review-repairs-v1` with `20260813-task-tree-connector-v1` in the HTML entry, application module imports, and their exact resource-version assertions.

- [ ] **Step 3: Re-run focused, complete, and real-page verification**

Confirm the connector test and complete frontend suite pass. Reload the local Task Center and verify computed connector widths are `1px` with no new console errors.
