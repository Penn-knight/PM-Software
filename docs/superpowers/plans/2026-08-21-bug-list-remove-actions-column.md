# Bug List Remove Actions Column Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the defect-list “操作” column completely and guarantee that it cannot appear in defect field configuration or saved column state.

**Architecture:** Keep the existing configurable-column registry as the only source of defect table columns. Remove the separate system-action tail column from static HTML, dynamic header construction, row rendering, ordering, width styling, and colspan calculations; retain editing through the existing defect detail flow.

**Tech Stack:** Static HTML, vanilla JavaScript, CSS, Node.js `node:test` source-contract and executable helper tests.

---

## File map

- Modify `frontend/index.html`: remove the static defect action header and update the local cache token.
- Modify `frontend/app.js`: remove dynamic action header/cell rendering and ordering branches, correct colspan calculation, update local module cache tokens.
- Modify `frontend/styles-ui-system.css`: remove defect-action-only width/alignment rules.
- Modify `frontend/tests/ui-design-system.test.mjs`: replace old action-column expectations with absence and behavior contracts; migrate cache expectations.

### Task 1: Remove the action column from table structure and rendering

**Files:**
- Modify: `frontend/index.html:1333-1347`
- Modify: `frontend/app.js:3502-3508`
- Modify: `frontend/app.js:3544-3593`
- Modify: `frontend/app.js:11380-11401`
- Modify: `frontend/app.js:11461-11487`
- Test: `frontend/tests/ui-design-system.test.mjs:8710-8950`

- [ ] **Step 1: Replace old positive action-column tests with a failing removal contract**

Add a focused test named `defect list removes the action column from headers rows ordering and spans`. It must assert:

```js
assert.doesNotMatch(bugView, /data-bug-system-column=["']actions["']|>操作<\/th>/);
assert.doesNotMatch(renderBugRowSource, /data-bug-system-column=["']actions["']|data-edit-bug/);
assert.doesNotMatch(renderAttachedHeadersSource, /data-bug-system-column=["']actions["']|>操作<\/th>/);
assert.doesNotMatch(applyBugColumnOrderSource, /actionsHeader|actionsCell|data-bug-system-column/);
assert.match(applyBugColumnOrderSource, /headerRow\.append\(\.\.\.orderedHeaders\)/);
assert.match(applyBugColumnOrderSource, /row\.append\(\.\.\.orderedCells\)/);
assert.match(renderBugsSource, /visibleColumnCount\s*=\s*Math\.max\(1,\s*bugColumnOrder\.filter\([^;]+\.length\)/);
assert.doesNotMatch(renderBugsSource, /visibleColumnCount[^;]*\+\s*1/);
```

Update older tests that require the action column so the focused run represents the new desired behavior rather than contradictory legacy expectations.

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="defect list removes the action column" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `frontend/index.html` and `renderBugRow()` still contain `data-bug-system-column="actions"`.

- [ ] **Step 3: Remove the static and dynamic action header**

Change the defect table header in `frontend/index.html` so it ends after attachments:

```html
<th data-bug-column-key="attachments">附件</th>
```

Change dynamic header rebuilding in `renderBugAttachedCustomFieldColumns()` to:

```js
headerRow.innerHTML = configurableHeaders;
```

- [ ] **Step 4: Remove action-cell rendering and ordering branches**

Change `applyBugColumnOrder()` to append only configurable columns:

```js
headerRow.append(...orderedHeaders);

[elements.bugRows].filter(Boolean).forEach((rows) => {
  $$("tr", rows).forEach((row) => {
    const cellByKey = new Map(
      $$("td[data-bug-column-key]", row).map((cell) => [cell.dataset.bugColumnKey, cell]),
    );
    if (!cellByKey.size) return;
    const orderedCells = columnKeys.map((columnKey) => cellByKey.get(columnKey));
    if (orderedCells.length !== cellByKey.size || orderedCells.some((cell) => !cell)) return;
    row.append(...orderedCells);
  });
});
```

End `renderBugRow()` after `${customCells}`; do not emit an edit button or system action cell.

- [ ] **Step 5: Correct empty and grouped row spans**

Use only the visible configurable-field count:

```js
const visibleColumnCount = Math.max(
  1,
  bugColumnOrder.filter((key) => bugColumnVisibility.has(key)).length,
);
```

Keep the existing grouped-row and `emptyRow()` calls unchanged so both consume the corrected count.

- [ ] **Step 6: Run focused and related tests for GREEN**

Run:

```powershell
node --test --test-name-pattern="defect list removes the action column|bug field configuration supports drag ordering|defect eleven fixed fields" frontend/tests/ui-design-system.test.mjs
```

Expected: all selected tests PASS; no legacy test expects `actionsHeader`, `actionsCell`, or an extra colspan.

### Task 2: Remove action-column styling and lock field configuration exclusion

**Files:**
- Modify: `frontend/styles-ui-system.css:4809-4821`
- Modify: `frontend/tests/ui-design-system.test.mjs:8896-8950`
- Modify: `frontend/tests/ui-design-system.test.mjs:21682-22360`

- [ ] **Step 1: Add failing CSS and configuration absence assertions**

Extend the focused removal test or add `defect field configuration permanently excludes the removed action system column`:

```js
assert.doesNotMatch(systemCss, /#bugTable\s+(?:th|td)\[data-bug-system-column=["']actions["']\]/);
assert.doesNotMatch(bugFixedDefinitionsSource, /\bactions\b|操作/);
assert.doesNotMatch(bugDefaultKeysSource, /["']actions["']/);
assert.doesNotMatch(syncBugColumnMenuSource, /data-bug-system-column|\bactions\b/);
assert.doesNotMatch(menuBody, /data-bug-system-column|data-bug-column-key=["']actions["']|>操作</);
```

Add a normalization/storage assertion showing a legacy preference containing `actions` is reduced to the known configurable keys and never saved back.

- [ ] **Step 2: Run the new contract and verify RED**

Run:

```powershell
node --test --test-name-pattern="permanently excludes the removed action" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the three defect-action CSS blocks still exist.

- [ ] **Step 3: Delete only defect-action-specific CSS**

Remove these exact rules from `frontend/styles-ui-system.css`:

```css
body.ui-a-theme #bugTable th[data-bug-system-column="actions"] { ... }
body.ui-a-theme #bugTable td[data-bug-system-column="actions"] { ... }
body.ui-a-theme #bugTable td[data-bug-system-column="actions"] .table-actions { ... }
```

Do not remove shared `.table-actions` styles or operation-column styles for other tables.

- [ ] **Step 4: Remove obsolete action-column test fixtures**

Delete or rewrite tests named `defect operation cells align their edit action with the operation header` and `defect operation width stays independent after the retired image column`. Remove fake `actionsHeader` objects from defect ordering/configuration tests; expected order and persistence must contain only `bugDefaultColumnKeys` plus attached custom keys.

- [ ] **Step 5: Run field configuration and CSS tests for GREEN**

Run:

```powershell
node --test --test-name-pattern="defect field configuration|defect list removes the action column|defect rendering restores project widths|global column" frontend/tests/ui-design-system.test.mjs
```

Expected: all selected tests PASS; task/project/test-case operation columns remain covered by their existing tests.

### Task 3: Update cache tokens and verify the complete feature

**Files:**
- Modify: `frontend/index.html` local CSS and `/app.js` query strings
- Modify: `frontend/app.js:1-3` local module import query strings
- Modify: `frontend/tests/ui-design-system.test.mjs` cache-token expectations

- [ ] **Step 1: Update the cache contract first and verify RED**

Set the expected token to:

```js
const expectedToken = "20260821-bug-list-remove-actions-column-v1";
```

Keep exact URL parsing, resource-order checks, unique `v` checks, static import parsing, and an absence assertion for `20260820-bug-create-owner-search-picker-v1`.

Run:

```powershell
node --test --test-name-pattern="versions every local entry" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because production entry points still use the previous token.

- [ ] **Step 2: Replace production cache tokens**

Update exactly:

- five local CSS links and the single `/app.js` entry in `frontend/index.html`;
- three local static imports at the start of `frontend/app.js`.

Do not change remote CDN URLs.

- [ ] **Step 3: Run focused cache test for GREEN**

Run the same focused command.

Expected: PASS with six matching HTML resources and three matching local imports.

- [ ] **Step 4: Run syntax, complete tests, and diff checks**

Run:

```powershell
node --check frontend/app.js
node --check frontend/bug-rich-text.js
node --test frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/bug-rich-text.test.mjs frontend/tests/date-reminder-toasts.test.mjs frontend/tests/global-date-panel.test.mjs frontend/tests/login-tech-background.test.mjs frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff --cached --check
```

Expected: syntax exits `0`; UI and full frontend suites report zero failures; diff checks exit `0` aside from existing line-ending notices.

- [ ] **Step 5: Audit source and manually verify the page**

Run:

```powershell
rg -n 'data-bug-system-column="actions"|actionsHeader|actionsCell|#bugTable.*actions' frontend/index.html frontend/app.js frontend/styles-ui-system.css
rg -n '20260820-bug-create-owner-search-picker-v1' frontend/index.html frontend/app.js
```

Expected: both commands return no production matches. Open the defect list and field configuration panel; confirm the table ends at “附件”, no empty tail column remains, “操作” is absent from field configuration, and clicking a defect name still opens its detail/edit flow.

## Commit safety

This repository currently contains extensive shared, pre-existing modified and untracked files, including an untracked `frontend/app.js`. Do not stage, commit, reset, clean, or discard business files during execution. Report the exact touched files and preserve all unrelated workspace state.
