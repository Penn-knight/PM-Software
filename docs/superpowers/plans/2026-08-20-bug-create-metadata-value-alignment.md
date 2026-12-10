# New-Defect Metadata Value Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Align the four colored metadata tags with the visible start line shared by project, owner, platform, and found-version values in the new-defect sidebar.

**Architecture:** Keep every existing DOM and interaction contract unchanged. Add one create-modal-scoped `8px` outer inset to the existing `.bug-create-value-picker`, proven by the existing final-cascade test so desktop and narrow layouts inherit the same alignment.

**Tech Stack:** HTML/CSS, Node.js built-in test runner, existing CSS exact-selector test helpers.

---

### Task 1: Align Colored Metadata Pickers

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:25230-25260`
- Modify: `frontend/styles-ui-system.css:10390-10399`

- [ ] **Step 1: Write the failing final-cascade assertion**

Extend the existing `defect create colored value tags use final create-scoped compact, focus, and exact tone styles` test immediately after the `grid-column` assertion:

```js
  assert.equal(declarationValue(lastWith(pickerSelector, "position"), "margin-left"), "8px");
```

This checks the same final picker rule that owns `position` and `grid-column`, rather than matching an unrelated earlier declaration.

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="defect create colored value tags use final" frontend/tests/ui-design-system.test.mjs
```

Expected: one failure showing actual `""` versus expected `"8px"` for the picker margin.

- [ ] **Step 3: Add the minimal create-scoped CSS inset**

Update the existing picker rule without changing its display, width, focus, or native-select overlay behavior:

```css
body.ui-a-theme .defect-create-modal-box .bug-create-value-picker {
  position: relative;
  display: inline-flex;
  width: max-content;
  max-width: 100%;
  min-height: 30px;
  align-items: center;
  grid-column: 3;
  margin-left: 8px;
  border-radius: 4px;
}
```

- [ ] **Step 4: Run focused and related tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="defect create colored value tags|defect create platform dropdown|defect create owner" frontend/tests/ui-design-system.test.mjs
```

Expected: every selected subtest passes with zero failures.

- [ ] **Step 5: Run the complete frontend regression suite**

Run:

```powershell
$testFiles = Get-ChildItem -LiteralPath 'frontend/tests' -Filter '*.test.mjs' | Sort-Object Name | ForEach-Object { $_.FullName }
node --test $testFiles
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all frontend tests pass; `git diff --check` exits `0` with no whitespace errors. Existing LF-to-CRLF notices are informational.

- [ ] **Step 6: Review the exact diff without committing shared business files**

Run:

```powershell
git diff -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Confirm the only task-specific production change is `margin-left: 8px` on the create-modal picker rule and the only task-specific test change is its final-cascade assertion. Do not stage or commit these shared dirty files.
