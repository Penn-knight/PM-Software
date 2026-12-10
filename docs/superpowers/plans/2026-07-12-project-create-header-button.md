# Project Create Header Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the project-list refresh action with a compact light-blue “＋ 新建项目” button that opens the existing project creation panel.

**Architecture:** Reuse the existing `data-tab="project-create"` navigation mechanism, so no new JavaScript flow or duplicate form is introduced. Add one dedicated CSS class for the reference-style button and protect the contract with the existing static UI test suite.

**Tech Stack:** Static HTML, CSS, browser JavaScript, Node.js built-in test runner, in-app browser verification.

---

## File Structure

- `frontend/index.html`: replaces the project-list header action and connects it to the existing create panel.
- `frontend/styles-ui-system.css`: defines the compact light-blue project-create button states.
- `frontend/tests/ui-design-system.test.mjs`: guards removal of refresh, the new label, navigation hook, and theme-aligned styling.

### Task 1: Add the failing project-create header contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Extend the project-list UI test**

Inside the existing project-list test, add assertions scoped to `projectPanelHtml`:

```js
assert.doesNotMatch(
  projectPanelHtml,
  /id=["']refreshButton["']/,
  "project list header must remove the refresh action",
);
assert.match(
  projectPanelHtml,
  /<button\b[^>]*class=["'][^"']*project-create-header-button[^"']*["'][^>]*data-tab=["']project-create["'][^>]*>[\s\S]*?新建项目[\s\S]*?<\/button>/,
  "project list header must expose the approved create-project action",
);
```

Add style assertions:

```js
const createButtonBlocks = declarationsForExactSelector(
  uncommentedSystemCss,
  "body.ui-a-theme .project-create-header-button",
);
assert.ok(
  createButtonBlocks.some((block) =>
    declarationValue(block, "height") === "36px" &&
    declarationValue(block, "color") === "var(--ui-brand)" &&
    declarationValue(block, "background") === "#EAF3FF"),
  "project create action must use the compact light-blue theme contract",
);
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because `refreshButton` still exists and `.project-create-header-button` is absent.

### Task 2: Replace and style the project-list header action

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Replace the refresh button**

In the project-list `.panel-head`, replace the current refresh control with:

```html
<button class="project-create-header-button" data-tab="project-create" type="button">
  <span class="project-create-header-plus" aria-hidden="true">＋</span>
  <span>新建项目</span>
</button>
```

The existing global `data-tab` listener will switch to the current `project-create` panel.

- [ ] **Step 2: Add the reference-style theme contract**

Add to `frontend/styles-ui-system.css`:

```css
body.ui-a-theme .project-create-header-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 104px;
  height: 36px;
  padding: 0 14px;
  color: var(--ui-brand);
  background: #EAF3FF;
  border: 1px solid #9FC4F4;
  border-radius: 5px;
  box-shadow: none;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color .18s ease-out, border-color .18s ease-out, color .18s ease-out;
}

body.ui-a-theme .project-create-header-button:hover {
  color: var(--ui-brand-hover);
  background: #DCEBFF;
  border-color: var(--ui-brand);
}

body.ui-a-theme .project-create-header-button:focus-visible {
  outline: 3px solid rgba(29, 111, 242, .22);
  outline-offset: 2px;
}

body.ui-a-theme .project-create-header-plus {
  font-size: 16px;
  line-height: 1;
}
```

- [ ] **Step 3: Run syntax and focused verification**

Run:

```powershell
node --check frontend\app.js
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: syntax check exits with code 0 and all focused tests PASS.

- [ ] **Step 4: Run the complete frontend suite**

Run:

```powershell
$tests = Get-ChildItem -LiteralPath 'frontend\tests' -Filter '*.test.mjs' | ForEach-Object { $_.FullName }
node --test $tests
```

Expected: all frontend tests PASS with zero failures.

- [ ] **Step 5: Verify the local preview**

Reload `http://localhost:8080/` and confirm:

1. The project-list header contains “＋ 新建项目” and no refresh button.
2. Computed button size is at least `104 × 36px`.
3. Computed colors match the light-blue brand contract.
4. Clicking the button displays the existing “新建项目” form.

No backend restart or Git operation is required.
