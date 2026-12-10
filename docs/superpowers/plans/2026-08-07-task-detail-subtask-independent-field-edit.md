# Task Detail Subtask Independent Field Editing Implementation Plan

> **For Codex:** REQUIRED SUB-SKILL: Use test-driven-development to implement this plan task-by-task, then use verification-before-completion before claiming success.

**Goal:** Make an existing subtask's due-date text and assignee avatar independently clickable so each opens only its own editor, while the subtask title remains read-only.

**Architecture:** Extend the existing `taskDetailSubtaskEditDraft` with an explicit `mode` (`title` or `field`). Reuse the current date picker, assignee picker, serialized save queue, and shared edit-session lifecycle. Rendering keys title-input behavior from `mode === "title"`; field mode leaves the title as its read-only button and only shows the requested picker.

**Tech Stack:** Vanilla JavaScript, HTML templates, CSS, Node.js built-in test runner.

---

### Task 1: Lock the field-mode rendering contract with a failing test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`
- Test: `frontend/tests/ui-design-system.test.mjs`

**Step 1: Write the failing contract test**

Add a focused static-contract test beside the existing task-detail subtask tests:

```js
test("task detail subtask due date and assignee expose independent edit controls", () => {
  const renderer = extractFunctionBody(appJs, "renderTaskDetailSubtaskComposer");
  const titleStarter = extractFunctionBody(appJs, "beginTaskDetailSubtaskTitleEdit");

  assert.match(
    appJs,
    /taskDetailSubtaskEditDraft\s*=\s*\{[^}]*mode:\s*""[^}]*\}/s,
    "subtask edit draft should track an explicit edit mode"
  );
  assert.match(
    renderer,
    /const isTitleEditing\s*=\s*isActive\s*&&\s*taskDetailSubtaskEditDraft\.mode\s*===\s*"title"/,
    "title input should be controlled by title mode instead of task id alone"
  );
  assert.match(renderer, /data-task-detail-subtask-field-due/);
  assert.match(renderer, /data-task-detail-subtask-field-assignee/);
  assert.match(renderer, /aria-label="编辑子任务截止时间"/);
  assert.match(renderer, /aria-label="编辑子任务负责人"/);
  assert.match(titleStarter, /mode:\s*"title"/);
});
```

**Step 2: Run the focused test and verify it fails**

Run:

```powershell
node --test --test-name-pattern="task detail subtask due date and assignee expose independent edit controls" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the draft has no `mode` and the read-only metadata has no independent field buttons.

**Step 3: Add the minimum rendering state**

In `frontend/app.js`:

- Add `mode: ""` to the initial and reset values of `taskDetailSubtaskEditDraft`.
- Set `mode: "title"` in `beginTaskDetailSubtaskTitleEdit`.
- In `renderTaskDetailSubtaskComposer`, derive:

```js
const isActive = taskDetailSubtaskEditDraft.taskID === Number(subtask.id);
const isTitleEditing = isActive && taskDetailSubtaskEditDraft.mode === "title";
```

- Render the title input and title-edit action group only when `isTitleEditing` is true.
- Render an existing due date as a `button` with `data-task-detail-subtask-field-due`, `data-task-id`, and `aria-label="编辑子任务截止时间"`.
- Wrap an existing assignee avatar in a `button` with `data-task-detail-subtask-field-assignee`, `data-task-id`, and `aria-label="编辑子任务负责人"`.
- Keep the row's active/editing class and picker rendering keyed from `isActive`, so field mode can position the picker without turning the title into an input.

**Step 4: Run the focused test and verify it passes**

Run the command from Step 2.

Expected: PASS.

### Task 2: Open, save, and close each field independently

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`
- Test: `frontend/tests/ui-design-system.test.mjs`

**Step 1: Write the failing lifecycle contract test**

Add:

```js
test("task detail subtask field controls use a field-only edit session", () => {
  const fieldStarter = extractFunctionBody(appJs, "beginTaskDetailSubtaskFieldEdit");
  const sessionRegistrar = extractFunctionBody(appJs, "registerTaskDetailSubtaskEditSession");
  const selectionSaver = extractFunctionBody(appJs, "saveTaskDetailSubtaskFieldSelection");
  const clickHandler = extractTaskDetailDrawerClickHandler(appJs);

  assert.match(fieldStarter, /mode:\s*"field"/);
  assert.match(fieldStarter, /panel/);
  assert.match(sessionRegistrar, /mode\s*===\s*"field"/);
  assert.match(sessionRegistrar, /closeTaskDetailSubtaskFieldEdit/);
  assert.match(selectionSaver, /saveTaskDetailSubtaskEditField/);
  assert.match(selectionSaver, /resetTaskDetailSubtaskEditDraft/);
  assert.match(clickHandler, /data-task-detail-subtask-field-due/);
  assert.match(clickHandler, /beginTaskDetailSubtaskFieldEdit\([^,]+,\s*"due"\)/);
  assert.match(clickHandler, /data-task-detail-subtask-field-assignee/);
  assert.match(clickHandler, /beginTaskDetailSubtaskFieldEdit\([^,]+,\s*"assignee"\)/);
  assert.match(clickHandler, /saveTaskDetailSubtaskFieldSelection\("due_date"/);
  assert.match(clickHandler, /saveTaskDetailSubtaskFieldSelection\("assignee_id"/);
});
```

If the test file does not already expose `extractTaskDetailDrawerClickHandler`, add a small extraction helper using the drawer's existing delegated `on(taskDetailDrawer, "click", ...)` block; keep it test-only.

**Step 2: Run the focused test and verify it fails**

Run:

```powershell
node --test --test-name-pattern="task detail subtask field controls use a field-only edit session" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the field-mode lifecycle functions and click routes do not exist.

**Step 3: Implement the field-mode entry point**

Add `beginTaskDetailSubtaskFieldEdit(button, panel)` in `frontend/app.js`:

```js
function beginTaskDetailSubtaskFieldEdit(button, panel) {
  if (taskDetailSubtaskEditSaving || !["due", "assignee"].includes(panel)) return;
  const taskID = Number(button?.dataset.taskId);
  const subtask = taskDetailSubtasks.find((item) => Number(item.id) === taskID);
  if (!taskID || !subtask) return;

  taskDetailSubtaskEditDraft = {
    taskID,
    title: String(subtask.title || ""),
    dueDate: taskDateInputValue(subtask.due_date),
    assigneeID: Number(subtask.assignee?.id || subtask.assignee_id || 0),
    panel,
    mode: "field",
  };
  taskDetailSubtaskEditError = "";
  renderTaskDetailSubtaskComposer();
  focusTaskDetailSubtaskEditControl(taskID, panel);
  registerTaskDetailSubtaskEditSession();
}
```

Use the existing date normalization/helper names actually present in the file; do not introduce a duplicate formatter.

**Step 4: Register field mode with the shared edit-session lifecycle**

Add `closeTaskDetailSubtaskFieldEdit()` that:

- waits for the current serialized drain promise if a save is in flight;
- keeps the field editor open if that save fails;
- otherwise ends the task edit session, resets the draft, and rerenders.

Update `registerTaskDetailSubtaskEditSession()` so its `commit` callback is:

```js
taskDetailSubtaskEditDraft.mode === "field"
  ? closeTaskDetailSubtaskFieldEdit
  : saveTaskDetailSubtaskTitle
```

Keep the existing cancel callback as the Escape behavior: reset the field draft without sending a title update. This also lets existing blank-click handling close the picker through the common session code.

**Step 5: Close field mode only after a successful selection save**

Add:

```js
async function saveTaskDetailSubtaskFieldSelection(field, value) {
  const taskID = Number(taskDetailSubtaskEditDraft.taskID);
  const isFieldMode = taskDetailSubtaskEditDraft.mode === "field";
  const saved = await saveTaskDetailSubtaskEditField(field, value);
  if (!saved || !isFieldMode || Number(taskDetailSubtaskEditDraft.taskID) !== taskID) {
    return saved;
  }

  endTaskDetailSubtaskEditSession(taskID);
  resetTaskDetailSubtaskEditDraft();
  renderTaskDetailSubtaskComposer();
  return true;
}
```

This preserves the current title-edit workflow: changing a due date or assignee from the full title editor continues to leave the title editor active.

**Step 6: Wire the independent buttons and current pickers**

In the drawer's delegated click handler:

- Route `[data-task-detail-subtask-field-due]` through the existing `openTaskDetailEditorAfterCommit` guard, then call `beginTaskDetailSubtaskFieldEdit(freshButton, "due")`.
- Route `[data-task-detail-subtask-field-assignee]` the same way with `"assignee"`.
- Change assignee option selection to call `void saveTaskDetailSubtaskFieldSelection("assignee_id", assigneeID)`.

In the due-date `change` handler, call:

```js
void saveTaskDetailSubtaskFieldSelection("due_date", input.value);
```

**Step 7: Run both feature tests**

Run:

```powershell
node --test --test-name-pattern="task detail subtask (due date and assignee|field controls)" frontend/tests/ui-design-system.test.mjs
```

Expected: both tests PASS.

### Task 3: Preserve appearance and keyboard focus

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

**Step 1: Write the failing CSS contract test**

Add:

```js
test("task detail subtask independent field buttons retain compact metadata styling", () => {
  assert.match(css, /\.task-detail-subtask-field-button\s*\{[^}]*border:\s*0[^}]*background:\s*transparent[^}]*cursor:\s*pointer/s);
  assert.match(css, /\.task-detail-subtask-field-button:focus-visible\s*\{/);
  assert.match(css, /\.task-detail-subtask-avatar-button\s*\{/);
});
```

**Step 2: Run the focused test and verify it fails**

Run:

```powershell
node --test --test-name-pattern="task detail subtask independent field buttons retain compact metadata styling" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because button reset and focus-visible styles are absent.

**Step 3: Add minimal button styles**

In `frontend/styles-ui-system.css`, adjacent to the existing subtask due/avatar rules, add:

```css
.task-detail-subtask-field-button {
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.task-detail-subtask-field-button:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

.task-detail-subtask-avatar-button {
  display: inline-grid;
  place-items: center;
  border-radius: 50%;
}
```

Use the repository's existing focus color token if `--color-primary-500` is not defined.

**Step 4: Run the CSS test and verify it passes**

Run the command from Step 2.

Expected: PASS.

### Task 4: Full regression and browser verification

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

**Step 1: Run the complete frontend contract suite**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: all tests PASS with zero failures.

**Step 2: Confirm the persistent local backend is reachable**

Run:

```powershell
Invoke-WebRequest -UseBasicParsing http://localhost:8080/ | Select-Object StatusCode
```

Expected: `StatusCode` is `200`. If not, inspect the existing `ProjectManagementBackend` scheduled task instead of adding a second launch mechanism.

**Step 3: Verify the interaction in the browser**

Open a task detail drawer containing a subtask with both a due date and assignee. Confirm:

- clicking the due-date text opens only the date picker;
- the subtask title remains plain text;
- selecting a date saves it and closes field mode;
- clicking the avatar opens only the assignee picker;
- selecting an assignee saves it and closes field mode;
- clicking blank space or pressing Escape closes the picker without changing the title;
- the controls retain their compact appearance and show keyboard focus.

**Step 4: Review the final diff and repository state**

Run:

```powershell
git diff -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git status --short
```

Expected: the diff is limited to this behavior, styles, and tests. Because `frontend/app.js` was already untracked before this feature, do not stage or commit the implementation automatically; report that constraint so unrelated pre-existing content is not accidentally committed.
