# 任务详情子任务行内编辑 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow an existing subtask row to edit its title, due date, and assignee inline.

**Architecture:** Add one subtask-edit draft state beside the existing creation draft. Render either the compact read row or an inline editor, persist each changed field through the existing task fields endpoint, then refresh the parent detail.

**Tech Stack:** Vanilla JavaScript, CSS, REST `PATCH /api/v1/tasks/{id}/fields`, Node.js built-in tests.

---

### Task 1: Inline title editing and save lifecycle

**Files:**
- Modify: `frontend/app.js:renderTaskDetailSubtaskComposer`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add failing behavior contracts**

Require a dedicated state object containing `taskID`, `title`, `dueDate`, `assigneeID`, and `panel`; require clickable title markup; require edit-mode title input; require Enter/blur/blank save and Escape cancel handlers.

```js
assert.match(appJs, /let taskDetailSubtaskEditDraft = \{ taskID: 0, title: "", dueDate: "", assigneeID: 0, panel: "" \}/);
assert.match(subtaskRenderer, /data-task-detail-subtask-title/);
assert.match(subtaskRenderer, /data-task-detail-subtask-edit-title/);
```

- [ ] **Step 2: Run the focused test and confirm RED**

```powershell
node --test --test-name-pattern="task detail.*subtask.*edit" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because existing rows have no editable title state or input.

- [ ] **Step 3: Implement title edit state and rendering**

On title click, copy the selected subtask into the edit draft and rerender. Render an input with the current title plus date/assignee action slots. Escape resets the draft without a request.

- [ ] **Step 4: Persist title changes**

Add a helper that trims the title, rejects empty values, and sends:

```js
await api(`/api/v1/tasks/${taskID}/fields`, {
  method: "PATCH",
  body: { title },
});
```

After success, reset edit state and call `refreshTaskDetailDrawer(parentTaskID)`. On failure, keep the editor open and report the error.

- [ ] **Step 5: Run focused tests GREEN**

```powershell
node --test --test-name-pattern="task detail.*subtask" frontend/tests/ui-design-system.test.mjs
```

Expected: all matching tests pass.

### Task 2: Due-date and assignee editing

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add failing date/assignee contracts**

Require edit-row action buttons matching the new-subtask calendar/person controls, plus date and member panels bound to the edit draft. Require field saves to use `due_date` and `assignee_id`.

- [ ] **Step 2: Run focused test and confirm RED**

```powershell
node --test --test-name-pattern="task detail.*subtask.*edit" frontend/tests/ui-design-system.test.mjs
```

- [ ] **Step 3: Implement field controls and immediate saves**

Reuse `taskDetailSelectableUsers`, task icons, and picker styling. Date selection sends `{ due_date: value }`; member selection sends `{ assignee_id: id }`. Close the panel after a successful save and refresh the parent detail.

- [ ] **Step 4: Add scoped edit-row CSS**

Keep the six-dot handle column fixed. Let the title input fill remaining width and place calendar/person controls at the right, using the same 28px action dimensions as the new-subtask row.

- [ ] **Step 5: Run full verification**

```powershell
node --check frontend/app.js
node --test --test-reporter=dot frontend/tests/*.test.mjs
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all commands exit 0.

- [ ] **Step 6: Commit only if file hunks are isolated**

```powershell
git add -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: edit task detail subtasks inline"
```

If these files contain unrelated user changes, leave the implementation uncommitted.
