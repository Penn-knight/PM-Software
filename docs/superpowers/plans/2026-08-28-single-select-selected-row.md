# Single-Select Selected Row Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every ordinary single-select dropdown show its current option with a `#EEF1F4` row background and a right-aligned brand-blue `√`, without changing multi-select or date/color controls.

**Architecture:** Keep every existing dropdown implementation and state flow intact. Extend the design-system contract test to enumerate single-select families, then satisfy it with narrowly scoped CSS rules based on existing `aria-selected`, `aria-checked`, and `is-selected` states; existing option markup remains the source of the check indicator.

**Tech Stack:** Vanilla JavaScript, HTML, CSS, Node.js built-in test runner.

---

## File map

- `frontend/tests/ui-design-system.test.mjs`: style-contract coverage for all single-select menu families and explicit multi-select exclusions.
- `frontend/styles-ui-system.css`: shared selected-row background and brand-blue check presentation.
- `frontend/compact-dropdown.js`: read-only during this change; it already emits `aria-selected` plus distinct single- and multi-select indicators.
- `frontend/app.js`, `frontend/index.html`, `frontend/global-assignee-picker.js`: read-only unless a test proves a menu lacks its existing selected-state or `√` markup.

### Task 1: Lock the single-select visual contract with a failing test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:74`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Replace the current selected-grey family list with single-select families only**

Use the existing `stripCssComments`, `declarationsForExactSelector`, and `declarationValue` helpers. Remove the platform checkbox menus and follower picker because they are multi-select. Add the missing filter and task-table editor families:

```js
test("every single-select dropdown marks its current option with the shared selected grey", () => {
  const uncommented = stripCssComments(systemCss);
  const grey = "#eef1f4";
  const families = [
    'body.ui-a-theme .task-status-menu button[aria-checked="true"]',
    'body.ui-a-theme .task-sort-menu button[aria-checked="true"]',
    'body.ui-a-theme .task-group-menu button[aria-checked="true"]',
    'body.ui-a-theme .task-filter-dropdown button[aria-selected="true"]',
    'body.ui-a-theme .compact-dropdown__menu:not([aria-multiselectable="true"]) .compact-dropdown__option[aria-selected="true"]',
    'body.ui-a-theme #tasksView .task-priority-option[aria-selected="true"]',
    'body.ui-a-theme #tasksView .task-status-option[aria-selected="true"]',
    '.task-detail-header-status-option[aria-selected="true"]',
    '.task-detail-assignee-picker-option.is-selected',
    '.task-detail-priority-option.is-selected',
    '.task-detail-subtask-assignee-option.is-selected',
    'body.ui-a-theme .defect-create-modal-box .bug-create-assignee-option.is-selected',
    'body.ui-a-theme .bug-rich-text-font-option[aria-checked="true"]',
    'body.ui-a-theme .bug-rich-text-font-size-option[aria-checked="true"]',
    'body.ui-a-theme .bug-rich-text-paragraph-option[aria-checked="true"]',
    'body.ui-a-theme .global-assignee-picker__option.is-selected',
  ];

  for (const selector of families) {
    const declarations = declarationsForExactSelector(uncommented, selector).at(-1) ?? "";
    const background = declarationValue(declarations, "background") || declarationValue(declarations, "background-color");
    assert.equal(background.toLowerCase(), grey, `${selector} must use the shared selected-row grey`);
  }
});
```

- [ ] **Step 2: Add a test that locks the shared blue check and excludes multi-select controls**

```js
test("single-select checks use the brand blue while multi-select menus stay outside the row contract", () => {
  const uncommented = stripCssComments(systemCss);
  const blue = "#246bfd";
  const checks = [
    ["body.ui-a-theme .compact-dropdown__check", "color"],
    ["body.ui-a-theme .global-assignee-picker__check", "color"],
    ["body.ui-a-theme #tasksView .task-priority-option-check", "color"],
    ["body.ui-a-theme #tasksView .task-status-option-check", "color"],
    [".task-detail-header-status-option-check", "color"],
    [".task-detail-priority-option-check", "color"],
    ['body.ui-a-theme .defect-create-modal-box .bug-create-assignee-check', "color"],
    ['body.ui-a-theme .bug-rich-text-font-option[aria-checked="true"]::after', "color"],
    ['body.ui-a-theme .bug-rich-text-font-size-option[aria-checked="true"]::after', "color"],
    ['body.ui-a-theme .bug-rich-text-paragraph-option[aria-checked="true"]::after', "color"],
    [".task-detail-subtask-assignee-option svg", "stroke"],
  ];

  for (const [selector, property] of checks) {
    const declarations = declarationsForExactSelector(uncommented, selector).at(-1) ?? "";
    assert.equal(declarationValue(declarations, property).toLowerCase(), blue, `${selector} must use the shared check blue`);
  }

  const platformSelected = declarationsForExactSelector(
    uncommented,
    'body.ui-a-theme :is(.bug-create-platform-options, #bugTable .bug-table-platform-menu) > label:has(input:checked)',
  ).at(-1) ?? "";
  const platformBackground = declarationValue(platformSelected, "background")
    || declarationValue(platformSelected, "background-color");
  assert.notEqual(platformBackground.toLowerCase(), "#eef1f4", "platform checkboxes must not inherit the single-select row contract");
});
```

- [ ] **Step 3: Run the focused contract test and verify RED**

Run:

```powershell
node --test --test-name-pattern "every single-select dropdown|single-select checks" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because at least `.task-filter-dropdown button[aria-selected="true"]`, task-table status/priority selected rows, and the compact dropdown check do not yet expose the required exact values.

### Task 2: Apply the minimal shared selected-row styles

**Files:**
- Modify: `frontend/styles-ui-system.css:1559`
- Modify: `frontend/styles-ui-system.css:6439`
- Modify: `frontend/styles-ui-system.css:6729`
- Modify: `frontend/styles-ui-system.css:8000`
- Modify: `frontend/styles-ui-system.css:8540`
- Modify: `frontend/styles-ui-system.css:10240`
- Modify: `frontend/styles-ui-system.css:11640`
- Modify: `frontend/styles-ui-system.css:12080`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Split grouped hover/selected rules where the contract needs an exact selected selector**

Keep each hover/focus declaration unchanged and add a dedicated selected rule where necessary. Apply this pattern to task filters; the global assignee picker may keep its grouped hover/selected rule because both states intentionally share the same background:

```css
body.ui-a-theme .task-filter-dropdown button[aria-selected="true"] {
  color: var(--ui-brand);
  background: #EEF1F4;
}

```

- [ ] **Step 2: Add missing task-table selected rows without altering semantic badges**

```css
body.ui-a-theme #tasksView .task-priority-option[aria-selected="true"],
body.ui-a-theme #tasksView .task-status-option[aria-selected="true"] {
  background: #EEF1F4;
}
```

Leave `.task-priority-badge` and `.task-status-badge` colors unchanged so the grey applies to the row, not the inner semantic label.

- [ ] **Step 3: Normalize existing single-select row colors**

Set the exact selected background to `#EEF1F4` for the defect-create assignee, detail header status, detail assignee, detail priority, subtask assignee, task status/sort/group menus, and rich-text paragraph/font/font-size menus. Scope the compact dropdown rule to menus that are not marked multi-select. Do not add the rule to `.bug-table-platform-menu`, `.bug-create-platform-options`, or `.task-detail-follower-picker-option`.

```css
body.ui-a-theme .defect-create-modal-box .bug-create-assignee-option.is-selected,
body.ui-a-theme .bug-rich-text-font-option[aria-checked="true"],
body.ui-a-theme .bug-rich-text-font-size-option[aria-checked="true"],
body.ui-a-theme .bug-rich-text-paragraph-option[aria-checked="true"] {
  background: #EEF1F4;
}

body.ui-a-theme .compact-dropdown__menu:not([aria-multiselectable="true"])
  .compact-dropdown__option[aria-selected="true"] {
  background: #EEF1F4;
}
```

Use dedicated rules rather than collapsing unrelated selectors if existing cascade order is needed by a component.

Remove the currently uncommitted platform-checkbox selected-row rule so checked platforms keep their own checkbox feedback instead of receiving the single-select grey row:

```css
/* Delete this rule. */
body.ui-a-theme :is(.bug-create-platform-options, #bugTable .bug-table-platform-menu) > label:has(input:checked) {
  background: #EEF1F4;
}
```

- [ ] **Step 4: Normalize the visible check color**

Use `#246BFD` for the compact-dropdown check, rich-text `::after` checks, defect-create assignee SVG, and any listed custom single-select check that is not already brand blue:

```css
body.ui-a-theme .compact-dropdown__check,
body.ui-a-theme .global-assignee-picker__check {
  color: #246BFD;
}

body.ui-a-theme .bug-rich-text-font-option[aria-checked="true"]::after,
body.ui-a-theme .bug-rich-text-font-size-option[aria-checked="true"]::after,
body.ui-a-theme .bug-rich-text-paragraph-option[aria-checked="true"]::after {
  color: #246BFD;
}
```

- [ ] **Step 5: Run the focused tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern "every single-select dropdown|single-select checks|non-date dropdown menus" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/compact-dropdown.test.mjs frontend/tests/global-assignee-picker.test.mjs
```

Expected: all selected tests PASS.

### Task 3: Verify markup, regressions, and final diff

**Files:**
- Test: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/compact-dropdown.test.mjs`
- Test: `frontend/tests/global-assignee-picker.test.mjs`
- Test: `frontend/tests/bug-rich-text.test.mjs`

- [ ] **Step 1: Run component regressions**

Run:

```powershell
node --test frontend/tests/compact-dropdown.test.mjs frontend/tests/global-assignee-picker.test.mjs frontend/tests/bug-rich-text.test.mjs
```

Expected: PASS with no failures.

- [ ] **Step 2: Run the full UI design-system test file**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: PASS, or only previously documented unrelated failures. Any new dropdown-related failure must be fixed before proceeding.

- [ ] **Step 3: Run whitespace and scope checks**

Run:

```powershell
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: no whitespace errors; the diff contains only selected-row contract changes plus the pre-existing edits already present in these files.

- [ ] **Step 4: Record the dirty-worktree handoff without staging unrelated edits**

Because both target files already contain pre-existing user work, do not stage or commit their entire contents. Report the exact files changed and the verification result; leave integration to the existing branch workflow unless the user separately requests a selective commit.
