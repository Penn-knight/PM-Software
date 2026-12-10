# Task Center Child Connector and Title Hit Area Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the long child-task connector with the existing compact branch icon, align parent and child titles, and restore the contract that only title text edits while the remaining title-cell area opens task detail.

**Architecture:** Keep the existing `renderTaskTitleCell` and full-cell detail button, but render every row through one shared flex layout in both idle and editing states. Child rows receive a fixed-width decorative branch-icon slot that reuses the existing subtask-count SVG; title controls use content width while the bottom-layer detail button owns all remaining space. A small async coordinator saves an active title edit before opening detail and rejects failed or stale transitions.

**Tech Stack:** Vanilla JavaScript, HTML string rendering, CSS, Node.js `node:test`, in-app browser verification.

---

## File Structure

- Modify: `frontend/app.js` — tree-control markup, compact title editor markup, and save-then-open orchestration.
- Modify: `frontend/styles-ui-system.css` — aligned branch-icon slot, compact spacing, content-width title/editor controls, and removal of long connector pseudo-elements.
- Modify: `frontend/index.html` — synchronized CSS and JavaScript cache token.
- Modify: `frontend/tests/ui-design-system.test.mjs` — executable renderer, CSS, click routing, async failure, and stale-session coverage.

The four frontend files already contain shared uncommitted work, and `frontend/app.js` is untracked in the repository baseline. Do not stage or commit any file; inspect only file-limited diffs.

### Task 1: Shared Tree Slot and Compact Title Controls

**Files:**
- Modify: `frontend/app.js:7106-7153`
- Modify: `frontend/styles-ui-system.css:2947-3136,7338-7350`
- Test: `frontend/tests/ui-design-system.test.mjs:9028-9110,14025-14125,14380-14435`

- [ ] **Step 1: Write failing renderer tests**

Extend the production-body renderer harness to assert the desired parent, child, and editing markup:

```js
const parent = renderTaskTitleCell(parentTask, { node, isChild: false, isExpanded: true });
const child = renderTaskTitleCell(childTask, { node: null, isChild: true });

assert.match(parent, /data-task-tree-toggle/);
assert.match(child, /class="task-tree-child-connector"/);
assert.match(child, /data-task-tree-icon="subtask-count"/);
assert.doesNotMatch(child, /task-tree-toggle-spacer/);
assert.match(parent, /data-task-title-inline-edit[\s\S]*data-task-detail-trigger/);

taskTitleInlineEdit = { taskID: childTask.id, value: childTask.title, saving: false };
const editingChild = renderTaskTitleCell(childTask, { node: null, isChild: true });
assert.match(editingChild, /task-tree-child-connector/);
assert.match(editingChild, /data-task-title-inline-input/);
assert.match(editingChild, /data-task-detail-trigger/);
assert.match(editingChild, /\bsize="\d+"/);
```

Add source assertions that the old child connector pseudo-element selectors are absent and title controls no longer grow across the cell.

- [ ] **Step 2: Run the focused tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="task title hover previews editing|task center title cells execute tree disclosure|task center tree styles" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because child rows still use `.task-tree-toggle-spacer` plus CSS pseudo-elements, the editing branch returns a full-cell input without tree/detail markup, and the title button still uses `flex: 1 1 auto`.

- [ ] **Step 3: Render one shared idle/editing layout**

Refactor `renderTaskTitleCell` so tree metrics are computed before the editing branch. Use the existing SVG helper for child rows:

```js
const treeControl = isChild
  ? `<span class="task-tree-child-connector" aria-hidden="true">${taskTreeMetaIcon("subtask-count")}</span>`
  : hasDisclosure
    ? `<button class="task-tree-toggle" type="button" data-task-tree-toggle data-task-id="${taskID}" data-task-tree-child-ids="${escapeAttribute(visibleChildIDs)}" aria-expanded="${isExpanded}" aria-label="${isExpanded ? "收起" : "展开"}子任务：${taskTitleAttribute}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4"/></svg></button>`
    : '<span class="task-tree-toggle-spacer" aria-hidden="true"></span>';
```

Render either the compact input or title button inside the same layout and keep the detail hit-area in both states:

```js
const titleControl = isEditing
  ? `<input class="task-title-inline-input" type="text" value="${escapeAttribute(value)}" size="${Math.max(4, Math.min(40, Array.from(String(value)).length + 1))}" data-task-title-inline-input data-task-id="${taskID}" aria-label="编辑任务标题" maxlength="255" ${taskTitleInlineEdit?.saving ? "disabled" : ""} />`
  : `<button class="task-title-inline-edit" type="button" data-task-title-inline-edit data-task-id="${taskID}" aria-label="编辑任务标题：${taskTitleAttribute}" title="编辑任务标题">${taskTitle}</button>`;

return `
  <td class="task-title-cell${isEditing ? " task-title-cell-editing" : ""}${childTitleClass}" data-task-id="${taskID}">
    <span class="task-tree-title-layout">
      ${treeControl}
      ${titleControl}
      <span class="task-tree-title-meta">${progress}${comments}</span>
    </span>
    <button class="task-detail-trigger task-title-detail-hit-area" type="button" data-task-detail-trigger data-task-id="${taskID}" aria-label="查看任务详情：${taskTitleAttribute}" title="查看任务详情"></button>
  </td>`;
```

- [ ] **Step 4: Replace long connectors with the aligned icon slot**

Delete the child `padding-left` and all `.is-subtask .task-title-cell::before`, `::after`, and `.is-last-subtask` connector rules. Add:

```css
body.ui-a-theme #tasksView .task-tree-child-connector {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  color: #718096;
}

body.ui-a-theme #tasksView .task-tree-child-connector .task-tree-meta-icon {
  width: 14px;
  height: 14px;
}
```

Keep `.task-tree-title-layout { align-items: center; gap: 4px; }`. Extend its interactive-pointer rule to the compact input, and make title controls content-width:

```css
body.ui-a-theme #tasksView .task-tree-toggle,
body.ui-a-theme #tasksView .task-tree-title-layout .task-title-inline-edit,
body.ui-a-theme #tasksView .task-tree-title-layout .task-title-inline-input {
  pointer-events: auto;
}

body.ui-a-theme #tasksView .task-tree-title-layout .task-title-inline-edit {
  flex: 0 1 auto;
}

body.ui-a-theme #tasksView .task-title-inline-input {
  width: auto;
  max-width: min(100%, 480px);
  height: 28px;
  padding: 2px 6px;
  border: 1px solid #82A7FF;
  border-radius: 4px;
}
```

Remove the full-cell editing padding/input overrides that force `width: 100%`, `height: 46px`, and square corners.

- [ ] **Step 5: Make Task 1 GREEN**

Run:

```powershell
node --test --test-name-pattern="task title hover previews editing|task center title cells execute tree disclosure|task center tree styles" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: all selected tests PASS and syntax exits 0.

### Task 2: Save Title Before Opening Detail From Editing Blank Space

**Files:**
- Modify: `frontend/app.js:7008-7084,11133-11152`
- Test: `frontend/tests/ui-design-system.test.mjs:9038-9088,14645-14930`

- [ ] **Step 1: Write failing executable click and race tests**

Extract and execute the production coordinator with a deferred `saveTaskTitleInlineEdit` result. Cover four cases:

```js
assert.deepEqual(await runBlankClick({ saved: true }), { saves: 1, opens: 1, taskID: 10015 });
assert.deepEqual(await runBlankClick({ saved: false }), { saves: 1, opens: 0 });
assert.deepEqual(await runBlankClick({ saved: true, replaceSession: true }), { saves: 1, opens: 0 });
assert.deepEqual(await runBlankClick({ saved: true, switchTask: true }), { saves: 1, opens: 0 });
```

Execute the real task-row click-handler ordering and verify:

```js
assert.equal(titleClick.edits, 1);
assert.equal(titleClick.opens, 0);
assert.equal(idleBlankClick.edits, 0);
assert.equal(idleBlankClick.opens, 1);
```

- [ ] **Step 2: Run the focused tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="title blank area saves then opens detail|task title click and detail hit area route independently" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the editing-cell branch currently fires `saveTaskTitleInlineEdit(input)` without awaiting it and returns before opening detail.

- [ ] **Step 3: Add a guarded save-then-open coordinator**

Add beside the title-edit functions:

```js
async function saveTaskTitleAndOpenDetail(editingCell) {
  const input = editingCell?.querySelector("[data-task-title-inline-input]");
  const taskID = normalizeTaskCenterID(input?.dataset.taskId);
  const expectedEdit = taskTitleInlineEdit;
  const expectedSession = taskEditSession;
  if (!input || !taskID || expectedEdit?.saving) return false;
  const saved = await saveTaskTitleInlineEdit(input);
  if (!saved || taskTitleInlineEdit !== null || taskEditSession !== null) return false;
  if (expectedEdit && Number(expectedEdit.taskID) !== taskID) return false;
  if (expectedSession && expectedSession === taskEditSession) return false;
  const trigger = elements.taskRows?.querySelector(`[data-task-detail-trigger][data-task-id="${taskID}"]`);
  if (!trigger) return false;
  await handleTaskDetailTrigger(trigger);
  return true;
}
```

The final ownership assertions may be expressed with an explicit transition token if the executable race test shows that null-session checks cannot distinguish a superseded edit. Keep the observable contract identical: only the original task may open after its own successful save.

- [ ] **Step 4: Route the editing-cell click through the coordinator**

Replace the existing fire-and-return branch with:

```js
if (editingCell && elements.taskRows?.contains(editingCell) && !event.target.closest("[data-task-title-inline-input]")) {
  event.preventDefault();
  saveTaskTitleAndOpenDetail(editingCell).catch((error) => {
    writeLog(error.message || "任务详情加载失败", true);
  });
  return;
}
```

Keep the title-edit trigger branch before this branch and the normal detail-trigger branch after it.

- [ ] **Step 5: Make Task 2 GREEN and run adjacent race coverage**

Run:

```powershell
node --test --test-name-pattern="title blank area saves then opens detail|task title click and detail hit area route independently|title save|rapid" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: selected tests PASS; failed saves, replaced sessions, and switched tasks never open detail.

### Task 3: Cache Version and Full Verification

**Files:**
- Modify: `frontend/index.html:10,2803`
- Modify: `frontend/tests/ui-design-system.test.mjs:2169,2174,2593,3145,3150,3708,5927,6020,9033,13905`
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Write the asset-version expectation first**

Change all exact test expectations to:

```text
20260811-task-center-child-connector-title-hit-v1
```

- [ ] **Step 2: Run the asset test and verify RED**

Run:

```powershell
node --test --test-name-pattern="asset|cache|task title hover previews editing|task center tree" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `frontend/index.html` still serves the previous token.

- [ ] **Step 3: Synchronize both production asset references**

Set both references in `frontend/index.html` to:

```html
<link rel="stylesheet" href="/styles-ui-system.css?v=20260811-task-center-child-connector-title-hit-v1" />
<script src="/app.js?v=20260811-task-center-child-connector-title-hit-v1"></script>
```

- [ ] **Step 4: Run fresh automated verification**

Run:

```powershell
node --test frontend/tests/login-tech-background.test.mjs frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs docs/superpowers/specs/2026-08-11-task-center-child-connector-and-title-hit-area-design.md docs/superpowers/plans/2026-08-11-task-center-child-connector-and-title-hit-area.md
```

Expected: all tests PASS, JavaScript syntax exits 0, and diff check exits 0 apart from existing line-ending warnings.

- [ ] **Step 5: Verify the real interface**

Use the in-app browser on the persistent local service and verify, without changing business data:

1. Expand a parent task and confirm the child uses the same compact branch shape as the parent `0/1` metadata icon.
2. Confirm the child connector and title are vertically centered, the connector slot is 20px, icon is 14px, and the measured flex gap is 4px.
3. Confirm parent and child title text start at the same x-coordinate.
4. Click only the title text and confirm a compact input appears.
5. Press Escape and confirm the title is unchanged.
6. Click blank space after the title and confirm task detail opens without starting title edit.
7. Re-enter title edit without changing the value, click blank space, and confirm the no-change save closes the editor and opens the correct detail.
8. Confirm console warning/error output remains empty.

- [ ] **Step 6: Review the final limited diff without staging**

Run:

```powershell
git status --short
git diff -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs docs/superpowers/specs/2026-08-11-task-center-child-connector-and-title-hit-area-design.md docs/superpowers/plans/2026-08-11-task-center-child-connector-and-title-hit-area.md
```

Confirm only the requested tree connector, title hit-area, tests, asset token, spec, and plan changed. Do not stage or commit.
