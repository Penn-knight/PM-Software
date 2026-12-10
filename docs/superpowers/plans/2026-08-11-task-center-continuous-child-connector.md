# Task Center Continuous Child Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the detached child branch icon with a continuous parent-to-children tree line whose branches end at each child title's first visible character.

**Architecture:** Keep hierarchy knowledge in the existing render context by marking the final visible child in both full-table and targeted-expansion render paths. Render a non-interactive connector slot, then draw the continuous trunk and rounded elbows with Task Center-scoped CSS pseudo-elements so row height, clicks, and metadata remain independent.

**Tech Stack:** Vanilla JavaScript, HTML table rendering, scoped CSS, Node.js built-in test runner.

---

## File map

- Modify `frontend/app.js`: carry `isLastChild` through both tree rendering paths, expose parent/last-child row state, and render a decorative connector slot without reusing the metadata icon.
- Modify `frontend/styles-ui-system.css`: draw the parent segment, continuous child trunk, rounded branch elbows, and exact title-character alignment.
- Modify `frontend/tests/ui-design-system.test.mjs`: execute production renderers and enforce the connector CSS geometry, interaction layering, and both expansion paths.
- Modify `frontend/index.html`: publish a fresh shared CSS/JS asset token after the production change.

### Task 1: Add hierarchy state to full and targeted row rendering

**Files:**
- Modify: `frontend/app.js:7238-7277`
- Modify: `frontend/app.js:7401-7448`
- Test: `frontend/tests/ui-design-system.test.mjs:14876-15020`

- [ ] **Step 1: Write failing executable renderer tests**

Extend the existing production-body harnesses so they assert:

```js
const contexts = [];
const renderTaskTableRow = (_task, _fields, context) => {
  contexts.push(context);
  return `<tr data-kind="${context.isChild ? "child" : "parent"}"></tr>`;
};

renderTaskTreeNodeRows({
  task: { id: 7 },
  visibleChildren: [{ id: 8 }, { id: 9 }],
}, []);

assert.equal(contexts[0].isExpanded, true);
assert.deepEqual(
  contexts.slice(1).map(({ isChild, parentTaskID, isLastChild }) => ({ isChild, parentTaskID, isLastChild })),
  [
    { isChild: true, parentTaskID: 7, isLastChild: false },
    { isChild: true, parentTaskID: 7, isLastChild: true },
  ],
);
```

Execute `renderTaskCenterParentRows` with two visible children and assert the same `false, true` final-child sequence. Extend the row renderer harness to require `is-expanded-parent` on an expanded parent and `is-last-subtask` only on the final child.

- [ ] **Step 2: Run the focused tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="task center tree row rendering|task center parent toggle|continuous child connector" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because child contexts omit `isLastChild` and rows omit the new state classes.

- [ ] **Step 3: Implement the minimal render context**

Update row classes:

```js
const rowClasses = [
  "task-table-row",
  isChild ? "is-subtask" : "",
  isChild && treeContext.isLastChild === true ? "is-last-subtask" : "",
  !isChild && treeContext.isExpanded === true ? "is-expanded-parent" : "",
  state.taskDetail?.task?.id === task.id ? "active" : "",
].filter(Boolean).join(" ");
```

Update both child maps:

```js
visibleChildren.map((child, index) => renderTaskTableRow(child, visibleFieldKeys, {
  isChild: true,
  parentTaskID,
  isLastChild: index === visibleChildren.length - 1,
}))
```

After targeted expand/collapse, synchronize the retained parent row:

```js
parentRow.classList.toggle("is-expanded-parent", isExpanded);
```

- [ ] **Step 4: Run the focused tests and verify GREEN**

Run the command from Step 2.

Expected: all selected tests PASS; the parent and last-child states are present in full and targeted rendering.

### Task 2: Draw the continuous connector without changing interaction

**Files:**
- Modify: `frontend/app.js:7188-7235`
- Modify: `frontend/styles-ui-system.css:2978-3118`
- Test: `frontend/tests/ui-design-system.test.mjs:14736-14874`
- Test: `frontend/tests/ui-design-system.test.mjs:15120-15260`

- [ ] **Step 1: Write failing markup and CSS contract tests**

Change the child renderer expectation to a decorative empty slot:

```js
assert.match(childHtml, /<span class="task-tree-child-connector" aria-hidden="true"><\/span>/);
assert.doesNotMatch(childHtml, /task-tree-child-connector[^<]*[\s\S]*?data-task-tree-icon/);
assert.match(parentHtml, /data-task-tree-icon="subtask-count"/, "progress metadata keeps its existing icon");
```

Add a CSS contract helper that requires all selectors to be scoped to `body.ui-a-theme #tasksView` and verifies:

```css
.task-table-row.is-expanded-parent .task-title-cell::before
.task-table-row.is-subtask .task-title-cell::after
.task-table-row.is-subtask:not(.is-last-subtask) .task-title-cell::before
```

The contract must parse the real `20px` first-column inset, `20px` control slot, `4px` gap, `1px` title border, and `4px` title inline padding. It must check `pointer-events:none`, existing `#667085` color, `1.6px` stroke, rounded elbow, parent-center start, non-final continuation, final-child stop, and the exact `49px` visible-title-glyph endpoint. Include negative CSS samples that omit the last-child stop, end at the title button boundary, or append a higher-specificity Task Center geometry-variable override.

- [ ] **Step 2: Run focused connector tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="task center title cells execute tree disclosure|task center tree styles" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the child still embeds the compact SVG and no continuous connector rules exist.

- [ ] **Step 3: Render a dedicated decorative slot**

In `renderTaskTitleCell`, replace only the child control branch:

```js
const treeControl = isChild
  ? '<span class="task-tree-child-connector" aria-hidden="true"></span>'
  : hasDisclosure
    ? /* existing disclosure button */
    : /* existing spacer */;
```

Do not change `taskTreeMetaIcon`; progress and comment metadata continue using their existing SVGs.

- [ ] **Step 4: Add scoped continuous-line CSS**

Keep the 20px control slot and add a documented geometry contract based on the current cell inset, slot, gap, and title-button text inset:

```css
body.ui-a-theme #tasksView .task-title-cell {
  /* Geometry mirrors the existing first-column, control, layout, and title-button rules below. */
  --task-tree-cell-inset: 20px;
  --task-tree-control-size: 20px;
  --task-tree-control-gap: 4px;
  --task-tree-title-border-width: 1px;
  --task-tree-title-padding-inline: 4px;
  --task-tree-line-color: #667085;
  --task-tree-line-width: 1.6px;
  /* 20px inset + 10px control center - .8px half-line width. */
  --task-tree-trunk-left: 29.2px;
  /* 20px inset + 20px control + 4px gap + 1px border + 4px padding. */
  --task-tree-title-glyph-x: 49px;
}

body.ui-a-theme #tasksView .task-tree-child-connector {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  color: #667085;
  pointer-events: none;
}

body.ui-a-theme #tasksView .task-table-row.is-expanded-parent .task-title-cell::before,
body.ui-a-theme #tasksView .task-table-row.is-subtask .task-title-cell::after,
body.ui-a-theme #tasksView .task-table-row.is-subtask:not(.is-last-subtask) .task-title-cell::before {
  position: absolute;
  z-index: 1;
  content: "";
  pointer-events: none;
}

body.ui-a-theme #tasksView .task-table-row.is-expanded-parent .task-title-cell::before,
body.ui-a-theme #tasksView .task-table-row.is-subtask:not(.is-last-subtask) .task-title-cell::before {
  top: 50%;
  bottom: -1px;
  left: var(--task-tree-trunk-left);
  width: var(--task-tree-line-width);
  background: var(--task-tree-line-color);
}

body.ui-a-theme #tasksView .task-table-row.is-subtask .task-title-cell::after {
  top: -1px;
  left: var(--task-tree-trunk-left);
  box-sizing: border-box;
  width: calc(var(--task-tree-title-glyph-x) - var(--task-tree-trunk-left));
  height: calc(50% + 1.8px);
  border-bottom: var(--task-tree-line-width) solid var(--task-tree-line-color);
  border-left: var(--task-tree-line-width) solid var(--task-tree-line-color);
  border-bottom-left-radius: 6px;
}
```

The line endpoint is the idle title's first visible glyph (`20px` cell inset + `20px` tree slot + `4px` gap + `1px` border + `4px` title padding). Keep `.task-tree-child-connector` at `20px × 20px`; remove its now-unused nested SVG sizing rule.

- [ ] **Step 5: Run focused tests and verify GREEN**

Run the command from Step 2.

Expected: both selected tests PASS; metadata SVGs remain unchanged while child connectors use continuous CSS geometry.

### Task 3: Publish assets and run regression plus real UI verification

**Files:**
- Modify: `frontend/index.html:10,2803`
- Modify: `frontend/tests/ui-design-system.test.mjs` asset-token expectations
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Write the failing asset-token expectation**

Replace the previous token expectation in the UI test with:

```text
20260811-task-center-continuous-child-connector-v1
```

- [ ] **Step 2: Run the asset test and verify RED**

Run:

```powershell
node --test --test-name-pattern="global column resize corrections|task center tree styles" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `frontend/index.html` still serves the previous CSS/JS token.

- [ ] **Step 3: Update both browser asset URLs**

Set both the stylesheet and `app.js` query strings in `frontend/index.html` to:

```text
20260811-task-center-continuous-child-connector-v1
```

- [ ] **Step 4: Run fresh automated verification**

Run:

```powershell
node --test frontend/tests/login-tech-background.test.mjs frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
node --check frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs docs/superpowers/specs/2026-08-11-task-center-continuous-child-connector-design.md docs/superpowers/plans/2026-08-11-task-center-continuous-child-connector.md
```

Expected: all tests PASS, both syntax checks exit 0, and diff check reports no whitespace errors.

- [ ] **Step 5: Verify the real Task Center UI**

Using the in-app browser, open the target project and verify:

- one child: parent segment and child elbow are continuous;
- multiple children: one trunk passes all children and stops with a rounded last elbow;
- each horizontal endpoint matches the child title's first visible glyph x-coordinate;
- connection color remains `#667085`, width remains `1.6px`, and row height is unchanged;
- title click edits only, title-cell blank space opens details, disclosure still toggles, and connectors never receive pointer events;
- collapse removes child rows; re-expand restores correct first/middle/last geometry;
- browser console has no warnings or errors.

- [ ] **Step 6: Report the limited file changes without staging**

Because the shared worktree already contains unrelated user changes, leave all files unstaged and report only the files and test evidence changed by this feature. Do not commit unless the user explicitly requests it.
