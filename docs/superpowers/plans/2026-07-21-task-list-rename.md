# Task List Rename Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persistently rename a task list through an inline sidebar input, saving on Enter or blur without breaking default task-list selection.

**Architecture:** Add a project-scoped `PATCH` resource backed by the store interface, memory store, and MySQL CLI store. The frontend puts the selected task-list row in an editing state, persists its trimmed name, then refreshes sidebar and select options. Default task fallback is changed from a name lookup to the project’s earliest task list so a renamed default list remains usable.

**Tech Stack:** Go `net/http`, in-memory/MySQL CLI stores, vanilla JavaScript/CSS, Go tests, Node.js built-in test runner.

---

### Task 1: Cover and implement the persistent rename API

**Files:**
- Modify: `backend/internal/app/app_test.go:852-885`
- Modify: `backend/internal/app/app.go:738-746,1248-1280`
- Modify: `backend/internal/store/interface.go:40-42`
- Modify: `backend/internal/store/memory.go:916-985,3249-3252`
- Modify: `backend/internal/store/mysql_cli.go:718-757`

- [ ] **Step 1: Add a failing API test for renaming a task list**

Extend `TestTaskListsAreProjectScopedAndUnique` after creating `发布前检查`:

```go
renamed := request(t, server, http.MethodPatch, "/api/v1/projects/1/task-lists/"+itoa(int(defaultList["id"].(float64))), map[string]any{"name": "任务清单 1"}, aliceToken)
if renamed.Code != http.StatusOK {
    t.Fatalf("rename task-list status = %d, body = %s", renamed.Code, renamed.Body.String())
}
if got := decodeJSON(t, renamed)["task_list"].(map[string]any)["name"]; got != "任务清单 1" {
    t.Fatalf("renamed task list name = %v, want 任务清单 1", got)
}
duplicateRename := request(t, server, http.MethodPatch, "/api/v1/projects/1/task-lists/"+itoa(int(defaultList["id"].(float64))), map[string]any{"name": "发布前检查"}, aliceToken)
if duplicateRename.Code != http.StatusConflict {
    t.Fatalf("duplicate rename status = %d, want %d; body = %s", duplicateRename.Code, http.StatusConflict, duplicateRename.Body.String())
}
```

- [ ] **Step 2: Run the API test to verify it fails before the resource exists**

Run:

```powershell
go test ./internal/app -run TestTaskListsAreProjectScopedAndUnique -count=1
```

Expected: FAIL because `PATCH /task-lists/{id}` is not routed.

- [ ] **Step 3: Add the store contract and PATCH resource**

Add the store method and input:

```go
UpdateTaskList(projectID int64, taskListID int64, input UpdateTaskListInput, actor domain.User) (domain.TaskList, error)

type UpdateTaskListInput struct {
    Name string `json:"name"`
}
```

Before the two-segment `task-lists` route, parse the three-segment resource and call:

```go
app.projectTaskListResource(w, r, projectID, taskListID)
```

The resource permits only `http.MethodPatch`, checks `app.store.CanCreateTask(user, projectID)`, decodes `store.UpdateTaskListInput`, calls `UpdateTaskList`, and returns `{ "task_list": item }` with `http.StatusOK`.

- [ ] **Step 4: Implement rename validation in both stores**

In `MemoryStore.UpdateTaskList`, trim the name; reject zero IDs or blank names, missing/mismatched project lists, and another same-project list whose name matches with `strings.EqualFold`; then set `Name` and `UpdatedAt`.

In `MySQLCLIStore.UpdateTaskList`, trim and validate inputs, query the target by ID and project, query case-insensitive duplicates excluding the target ID, execute:

```sql
UPDATE task_lists SET name = <escaped name> WHERE id = <task-list id> AND project_id = <project id>
```

Then reload and return the row via `taskListFromRow`.

- [ ] **Step 5: Run the backend API test**

Run:

```powershell
go test ./internal/app -run TestTaskListsAreProjectScopedAndUnique -count=1
```

Expected: PASS.

### Task 2: Keep default task-list fallback valid after a rename

**Files:**
- Modify: `backend/internal/app/app_test.go:887-946`
- Modify: `backend/internal/store/memory.go:977-983`
- Modify: `backend/internal/store/mysql_cli.go:785-792`

- [ ] **Step 1: Add a failing regression case for task creation after default-list rename**

In the task-list API test, after the successful rename, create a task without `task_list_id` and assert it receives the renamed list’s original ID:

```go
createdAfterRename := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "重命名后默认清单任务", "assignee_id": 2}, aliceToken)["task"].(map[string]any)
if got := int(createdAfterRename["task_list_id"].(float64)); got != int(defaultList["id"].(float64)) {
    t.Fatalf("default task list after rename = %d, want %v", got, defaultList["id"])
}
```

- [ ] **Step 2: Run the focused backend test to verify the fallback fails**

Run:

```powershell
go test ./internal/app -run TestTaskListsAreProjectScopedAndUnique -count=1
```

Expected: FAIL because the old fallback searches for the literal `默认分组` name.

- [ ] **Step 3: Select the earliest project task list instead of a literal name**

Replace `MemoryStore.defaultTaskListIDLocked` with a lowest-ID selection:

```go
var defaultID int64
for _, item := range store.taskLists {
    if item.ProjectID == projectID && (defaultID == 0 || item.ID < defaultID) {
        defaultID = item.ID
    }
}
return defaultID, defaultID != 0
```

In `MySQLCLIStore.CreateTask`, replace the name predicate with:

```sql
SELECT id FROM task_lists WHERE project_id = <project id> ORDER BY id LIMIT 1
```

- [ ] **Step 4: Run all backend tests**

Run:

```powershell
go test ./...
```

Expected: PASS.

### Task 3: Add inline rename behavior in the task-center sidebar

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:971-1194`
- Modify: `frontend/app.js:157-159,895-904,1463-1507,5008-5040`
- Modify: `frontend/styles-ui-system.css:2885-2916`
- Modify: `frontend/index.html:13-14,456`

- [ ] **Step 1: Add failing UI source assertions for rename**

Extend the existing task-list menu test to require:

```js
assert.match(taskListItemTemplate, /data-task-list-rename-input/);
assert.match(appJs, /function beginTaskListRename\(taskListID\)/);
assert.match(appJs, /function saveTaskListRename\(input\)/);
assert.match(appJs, /method:\s*"PATCH"/);
assert.match(appJs, /on\(elements\.taskListItems,\s*"focusout"/);
assert.match(appJs, /event\.key === "Escape"[\s\S]*?cancelTaskListRename\(\)/);
assert.match(uncommentedSystemCss, /\.task-list-rename-input/);
```

- [ ] **Step 2: Run the UI test to verify it fails**

Run:

```powershell
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because no row exposes an inline rename input or rename save helper.

- [ ] **Step 3: Render the selected row as a prefilled input**

Add `taskListRenameSaving` and `taskListEditingID` to state. In `renderTaskLists`, when `state.taskListEditingID` matches an item, replace the standard name button with:

```html
<input class="task-list-rename-input" type="text" maxlength="128" value="${escapeHTML(item.name)}" aria-label="任务清单名称" data-task-list-rename-input data-task-list-id="${item.id}" />
```

Do not render that row’s more trigger while it is being edited.

- [ ] **Step 4: Implement rename state transitions and persistence**

Implement:

```js
function beginTaskListRename(taskListID) { /* close menu, set taskListEditingID, render, focus and select input */ }
function cancelTaskListRename() { /* clear editing state, feedback, then render */ }
async function saveTaskListRename(input) { /* trim; cancel blank/unchanged; PATCH; replace state item; refresh sidebar and picker */ }
```

The delegated task-list click handler begins editing only for `data-task-list-more-action="rename"`. The delegated `focusout` listener calls `saveTaskListRename(input)`; the delegated keydown handler saves on Enter and cancels on Escape. On request failure, set the existing task-list feedback and keep focus in the input.

- [ ] **Step 5: Style the inline input and bump client cache versions**

Style `.task-list-rename-input` with the same 32px height, blue border, white surface, and focus ring as the existing task-list creation input, at the full task-list-row width. Update the CSS and app cache version in `frontend/index.html` so running browsers load the new scripts and styles.

- [ ] **Step 6: Run UI syntax and regression tests**

Run:

```powershell
node --check frontend\app.js
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: syntax succeeds and all UI tests pass.

### Task 4: Verify the end-to-end behavior and preserve the workspace

**Files:**
- Verify only: `backend/internal/app/app_test.go`, `frontend/app.js`, `frontend/styles-ui-system.css`, `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the final verification suite**

Run:

```powershell
go test ./...
node --check frontend\app.js
node --test frontend\tests\ui-design-system.test.mjs
git diff --check
```

Expected: all commands exit with code 0.

- [ ] **Step 2: Verify the live interaction**

Open task center with a task list present, click `⋯` then “重命名”, confirm its name becomes a focused prefilled input, enter a distinct name and click blank space, then reload and confirm the renamed label remains.

- [ ] **Step 3: Preserve the user-owned working tree**

Do not stage, commit, merge, push, reset, or clean the repository. This work runs directly in the existing dirty `master` workspace.
