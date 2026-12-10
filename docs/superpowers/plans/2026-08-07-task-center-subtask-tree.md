# Task Center Subtask Tree Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render direct subtasks beneath their parent task in the Task Center, with an accessible disclosure triangle, direct-child completion count, and per-task comment count while preserving every existing table field and editor.

**Architecture:** Keep the project task list API flat and enrich each task with a computed `comment_count`. Derive a validated two-level hierarchy from `parent_task_id` in the frontend, run matching and sorting at task level, group only roots, and render expanded children immediately after their parent. Store expanded IDs only in memory and migrate the persisted field configuration once so the old subtask-progress column is hidden by default but remains user-selectable.

**Tech Stack:** Go 1.26 HTTP/store layers, vanilla JavaScript, HTML/CSS, Node.js built-in test runner, Go `testing`.

---

## Repository safety note

At plan-writing time, `frontend/app.js` and the relevant `backend/internal/...` source files are existing untracked files, while `frontend/index.html`, `frontend/styles-ui-system.css`, and `frontend/tests/ui-design-system.test.mjs` already contain user-owned modifications. Implementation must preserve those contents and must not stage or commit them without explicit user authorization.

Every task therefore ends with a verification checkpoint. A commit command is shown only for use after the executor confirms the listed files are safe to stage in a clean or explicitly authorized baseline. Otherwise, skip the commit and report the checkpoint.

## File map

- Modify `backend/internal/domain/models.go`: expose the computed task-list comment count.
- Modify `backend/internal/store/memory.go`: calculate each task's own comment count while listing tasks.
- Modify `backend/internal/store/mysql_cli.go`: fetch active task comment counts in the list query and map the result.
- Modify `backend/internal/app/app_test.go`: cover the observable list API contract through the memory-backed test server.
- Modify `backend/internal/store/mysql_cli_test.go`: cover SQL projection and row mapping without a live MySQL server.
- Modify `frontend/app.js`: hierarchy derivation, match closure, sorting/grouping integration, disclosure state, markup, interaction lifecycle, and field-configuration migration.
- Modify `frontend/styles-ui-system.css`: disclosure, tree connector, title layout, count badges, truncation, focus, and narrow-view behavior.
- Modify `frontend/tests/ui-design-system.test.mjs`: executable helper tests plus markup, event, CSS, migration, and cache-version contracts.
- Modify `frontend/index.html`: publish a fresh asset version for the JavaScript/CSS change.

### Task 1: Add the memory-backed task-list comment count contract

**Files:**
- Modify: `backend/internal/app/app_test.go:815-878`
- Modify: `backend/internal/domain/models.go:185-216`
- Modify: `backend/internal/store/memory.go:1070-1085`

- [ ] **Step 1: Write the failing API test**

Add near the existing task lifecycle tests:

```go
func TestTaskListReturnsEachTasksOwnCommentCount(t *testing.T) {
	server := app.NewTestServer()
	aliceToken := login(t, server, "alice", "alice123")
	parent := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "Comment count parent", "type": "development", "priority": "P2",
	}, aliceToken)["task"].(map[string]any)
	parentID := int(parent["id"].(float64))
	child := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "Comment count child", "type": "development", "priority": "P2",
		"parent_task_id": parentID,
	}, aliceToken)["task"].(map[string]any)
	childID := int(child["id"].(float64))
	empty := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "No comments", "type": "development", "priority": "P2",
	}, aliceToken)["task"].(map[string]any)
	emptyID := int(empty["id"].(float64))
	for _, content := range []string{"parent one", "parent two"} {
		postJSON(t, server, "/api/v1/tasks/"+itoa(parentID)+"/comments", map[string]any{"content": content}, aliceToken)
	}
	postJSON(t, server, "/api/v1/tasks/"+itoa(childID)+"/comments", map[string]any{"content": "child only"}, aliceToken)
	body := getJSON(t, server, "/api/v1/projects/1/tasks", aliceToken)
	counts := map[int]int{}
	for _, item := range body["tasks"].([]any) {
		task := item.(map[string]any)
		counts[int(task["id"].(float64))] = int(task["comment_count"].(float64))
	}
	if counts[parentID] != 2 || counts[childID] != 1 || counts[emptyID] != 0 {
		t.Fatalf("comment counts = %v, want parent=2 child=1 empty=0", counts)
	}
}
```

- [ ] **Step 2: Run the focused test and verify RED**

Run from `backend/`:

```powershell
go test ./internal/app -run TestTaskListReturnsEachTasksOwnCommentCount -count=1
```

Expected: FAIL because `comment_count` is absent.

- [ ] **Step 3: Add the domain field and memory calculation**

Add to `domain.Task` after `ParentTaskID`:

```go
CommentCount int `json:"comment_count"`
```

Add immediately before `MemoryStore.ListTasks`:

```go
func (store *MemoryStore) taskCommentCountLocked(taskID int64) int {
	count := 0
	for _, comment := range store.comments {
		if comment.TargetType == "task" && comment.TargetID == taskID {
			count++
		}
	}
	return count
}
```

Inside `ListTasks`, assign before appending:

```go
store.hydrateTaskFollowersLocked(&task)
task.CommentCount = store.taskCommentCountLocked(task.ID)
tasks = append(tasks, task)
```

- [ ] **Step 4: Run focused and package tests and verify GREEN**

```powershell
go test ./internal/app -run TestTaskListReturnsEachTasksOwnCommentCount -count=1
go test ./internal/app ./internal/store -count=1
```

Expected: both commands PASS.

- [ ] **Step 5: Checkpoint and optional authorized commit**

```powershell
git diff --check -- backend/internal/domain/models.go backend/internal/store/memory.go backend/internal/app/app_test.go
git status --short -- backend/internal/domain/models.go backend/internal/store/memory.go backend/internal/app/app_test.go
```

```powershell
git add -- backend/internal/domain/models.go backend/internal/store/memory.go backend/internal/app/app_test.go
git commit -m "feat: expose task comment counts"
```

### Task 2: Add MySQL list projection and mapping

**Files:**
- Modify: `backend/internal/store/mysql_cli_test.go:75-130`
- Modify: `backend/internal/store/mysql_cli.go:22,809-821,2596-2623`

- [ ] **Step 1: Write failing SQL and row-mapping tests**

```go
func TestTaskListProjectionCountsOnlyActiveTaskComments(t *testing.T) {
	for _, required := range []string{
		"comments.target_type = 'task'",
		"comments.target_id = tasks.id",
		"comments.deleted_at IS NULL",
		"AS comment_count",
	} {
		if !strings.Contains(taskListSelectColumns, required) {
			t.Fatalf("taskListSelectColumns = %q, want %q", taskListSelectColumns, required)
		}
	}
}

func TestTaskFromRowMapsCommentCount(t *testing.T) {
	task := taskFromRow(map[string]string{"comment_count": "7"})
	if task.CommentCount != 7 {
		t.Fatalf("CommentCount = %d, want 7", task.CommentCount)
	}
	withoutCount := taskFromRow(map[string]string{})
	if withoutCount.CommentCount != 0 {
		t.Fatalf("CommentCount = %d, want 0 for detail queries", withoutCount.CommentCount)
	}
}
```

- [ ] **Step 2: Run the focused tests and verify RED**

```powershell
go test ./internal/store -run "TestTaskListProjectionCountsOnlyActiveTaskComments|TestTaskFromRowMapsCommentCount" -count=1
```

Expected: FAIL because the list projection and mapping are absent.

- [ ] **Step 3: Implement the list-only projection**

Keep detail queries on `taskSelectColumns` and add:

```go
const taskListSelectColumns = taskSelectColumns + ", (SELECT COUNT(*) FROM comments WHERE comments.target_type = 'task' AND comments.target_id = tasks.id AND comments.deleted_at IS NULL) AS comment_count"
```

Change only `MySQLCLIStore.ListTasks`:

```go
rows, err := store.queryRows(fmt.Sprintf("SELECT %s FROM tasks WHERE project_id = %d AND deleted_at IS NULL ORDER BY id", taskListSelectColumns, projectID))
```

Map the optional value in `taskFromRow`:

```go
CommentCount: toInt(row["comment_count"]),
```

Add this integer helper beside `toInt64`:

```go
func toInt(value string) int {
	parsed, _ := strconv.Atoi(strings.TrimSpace(value))
	return parsed
}
```

- [ ] **Step 4: Run store tests and verify GREEN**

```powershell
go test ./internal/store -count=1
```

Expected: PASS, including existing `completed_at` tests.

- [ ] **Step 5: Checkpoint and optional authorized commit**

```powershell
git diff --check -- backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go
git status --short -- backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go
```

```powershell
git add -- backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go
git commit -m "feat: count task comments in mysql lists"
```

### Task 3: Derive a safe two-level hierarchy and match closure

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:659-1010`
- Modify: `frontend/app.js:6825-6860`

- [ ] **Step 1: Write an executable hierarchy test**

```js
test("task center hierarchy keeps matching parents and safely flattens invalid depth", () => {
  const source = extractFunctionBody(appJs, /function\s+buildTaskCenterHierarchy\s*\(\s*tasks\s*,\s*matchedTaskIDs\s*\)\s*\{/);
  const buildTaskCenterHierarchy = new Function(
    `return function buildTaskCenterHierarchy(tasks, matchedTaskIDs) {${source}};`,
  )();
  const tasks = [
    { id: 1, parent_task_id: 0, title: "parent", status: "new" },
    { id: 2, parent_task_id: 1, title: "done child", status: "done" },
    { id: 3, parent_task_id: 1, title: "open child", status: "new" },
    { id: 4, parent_task_id: 999, title: "orphan", status: "new" },
    { id: 5, parent_task_id: 2, title: "third level", status: "new" },
    { id: 6, parent_task_id: 6, title: "self cycle", status: "new" },
    { id: 7, parent_task_id: 8, title: "cycle a", status: "new" },
    { id: 8, parent_task_id: 7, title: "cycle b", status: "new" },
  ];
  const all = buildTaskCenterHierarchy(tasks, new Set(tasks.map((task) => task.id)));
  assert.deepEqual(all.map((node) => node.task.id), [1, 4, 5, 6, 7, 8]);
  assert.deepEqual(all[0].children.map((task) => task.id), [2, 3]);
  assert.equal(all[0].completed, 1);
  assert.equal(all[0].total, 2);
  const childMatch = buildTaskCenterHierarchy(tasks, new Set([2]));
  assert.deepEqual(childMatch.map((node) => node.task.id), [1]);
  assert.deepEqual(childMatch[0].visibleChildren.map((task) => task.id), [2]);
  const parentMatch = buildTaskCenterHierarchy(tasks, new Set([1]));
  assert.deepEqual(parentMatch.map((node) => node.task.id), [1]);
  assert.deepEqual(parentMatch[0].visibleChildren, []);
});
```

- [ ] **Step 2: Run the focused test and verify RED**

```powershell
node --test --test-name-pattern="task center hierarchy" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `buildTaskCenterHierarchy` is missing.

- [ ] **Step 3: Add the pure hierarchy helper**

```js
function buildTaskCenterHierarchy(tasks, matchedTaskIDs) {
  const orderedTasks = [];
  const tasksByID = new Map();
  (Array.isArray(tasks) ? tasks : []).forEach((task) => {
    const taskID = Number(task?.id);
    if (!Number.isInteger(taskID) || taskID <= 0 || tasksByID.has(taskID)) return;
    tasksByID.set(taskID, task);
    orderedTasks.push(task);
  });
  const matchedIDs = matchedTaskIDs instanceof Set
    ? new Set([...matchedTaskIDs].map(Number))
    : new Set(orderedTasks.map((task) => Number(task.id)));
  const roots = [];
  const childrenByParentID = new Map();
  orderedTasks.forEach((task) => {
    const taskID = Number(task.id);
    const parentID = Number(task.parent_task_id || 0);
    const parent = tasksByID.get(parentID);
    const isDirectChild = parentID > 0
      && parentID !== taskID
      && parent
      && Number(parent.parent_task_id || 0) === 0;
    if (!isDirectChild) {
      roots.push(task);
      return;
    }
    const children = childrenByParentID.get(parentID) || [];
    children.push(task);
    childrenByParentID.set(parentID, children);
  });
  return roots.flatMap((task) => {
    const taskID = Number(task.id);
    const children = childrenByParentID.get(taskID) || [];
    const visibleChildren = children.filter((child) => matchedIDs.has(Number(child.id)));
    if (!matchedIDs.has(taskID) && visibleChildren.length === 0) return [];
    return [{
      task,
      children,
      visibleChildren,
      completed: children.filter((child) => ["done", "closed"].includes(child.status)).length,
      total: children.length,
    }];
  });
}
```

This deliberately treats orphaned tasks, self-cycles, mutual cycles, and children of children as roots. It never recurses.

- [ ] **Step 4: Run focused and syntax tests and verify GREEN**

```powershell
node --test --test-name-pattern="task center hierarchy" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: both commands PASS.

- [ ] **Step 5: Checkpoint and optional authorized commit**

```powershell
git diff --check -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git status --short -- frontend/app.js frontend/tests/ui-design-system.test.mjs
```

```powershell
git add -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: derive task center hierarchy"
```

### Task 4: Integrate filtering, sorting, grouping, expansion state, and task counts

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:659-1010`
- Modify: `frontend/app.js:170-240,5143-5155,6842-6878,7057-7079,7480-7535`

- [ ] **Step 1: Write failing integration contracts**

```js
test("task center filters matches before grouping roots and sorting each hierarchy level", () => {
  const renderTasks = extractFunctionBody(appJs, /function\s+renderTasks\s*\(\s*tasks\s*\)\s*\{/);
  assert.match(renderTasks, /matchedTasks[\s\S]*?matchedTaskIDs[\s\S]*?buildTaskCenterHierarchy/);
  assert.match(renderTasks, /taskCount\.textContent\s*=\s*String\(matchedTasks\.length\)/);
  assert.match(renderTasks, /sortTasksByTaskCenterMode\([\s\S]*?buildTaskCenterHierarchy/);
  const table = extractFunctionBody(appJs, /function\s+renderTaskTable\s*\(\s*hierarchy\s*\)\s*\{/);
  assert.match(table, /groupTasksByTaskCenterMode\(hierarchy\.map\(\(node\)\s*=>\s*node\.task\)\)/);
  assert.match(table, /renderTaskTreeNodeRows/);
  const loadTasks = extractFunctionBody(appJs, /async\s+function\s+loadTasks\s*\([^)]*\)\s*\{/);
  assert.match(loadTasks, /\/api\/v1\/projects\/\$\{projectID\}\/tasks`/);
  assert.doesNotMatch(loadTasks, /queryString\(state\.filters\.tasks\)/);
  assert.match(renderTasks, /filterTasksByLoadedTaskQuery/);
});

test("task center expansion is memory-only and pruned on project changes", () => {
  assert.match(appJs, /const\s+taskCenterExpandedParentIDs\s*=\s*new Set\(\)/);
  assert.match(appJs, /function\s+clearProjectScopedData[\s\S]*?taskCenterExpandedParentIDs\.clear\(\)/);
  assert.match(appJs, /function\s+pruneTaskCenterExpandedParentIDs[\s\S]*?\.delete\(/);
  assert.doesNotMatch(appJs, /localStorage\.(?:getItem|setItem)\([^\n]*taskCenterExpandedParent/);
});
```

- [ ] **Step 2: Run the focused tests and verify RED**

```powershell
node --test --test-name-pattern="task center filters|task center expansion" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because hierarchy state is not integrated.

- [ ] **Step 3: Add memory-only state and pruning**

Declare next to task table editing state:

```js
const taskCenterExpandedParentIDs = new Set();
```

Add:

```js
function pruneTaskCenterExpandedParentIDs(hierarchy) {
  const expandableIDs = new Set(
    hierarchy
      .filter((node) => node.visibleChildren.length > 0)
      .map((node) => Number(node.task.id)),
  );
  [...taskCenterExpandedParentIDs].forEach((taskID) => {
    if (!expandableIDs.has(Number(taskID))) taskCenterExpandedParentIDs.delete(taskID);
  });
}
```

Add `taskCenterExpandedParentIDs.clear();` immediately after `state.tasks = [];` in `clearProjectScopedData()`.

Add a local equivalent of the existing backend list-query matching so the browser always retains the full project task set needed for parent context and `x/x`:

```js
function filterTasksByLoadedTaskQuery(tasks) {
  const taskItems = Array.isArray(tasks) ? tasks : [];
  const filters = state.filters.tasks || {};
  const keyword = String(filters.q || "").trim().toLocaleLowerCase();
  return taskItems.filter((task) => {
    if (filters.status && task.status !== filters.status) return false;
    if (filters.type && task.type !== filters.type) return false;
    if (filters.priority && task.priority !== filters.priority) return false;
    if (Number(filters.assignee_id || 0) > 0 && Number(task.assignee_id) !== Number(filters.assignee_id)) return false;
    if (keyword) {
      const text = `${task.title || ""} ${task.description || ""}`.toLocaleLowerCase();
      if (!text.includes(keyword)) return false;
    }
    return true;
  });
}
```

Change `loadTasks` to fetch the complete flat list:

```js
const result = await api(`/api/v1/projects/${projectID}/tasks`);
```

- [ ] **Step 4: Replace the list pipeline and root-only grouping**

Replace `renderTasks`:

```js
function renderTasks(tasks) {
  const isActivity = state.taskCenterFilter === "activity" && !state.taskCenterTaskListID;
  setTaskActivityTimelineMode(isActivity);
  if (isActivity) {
    renderTaskActivityTimeline(state.taskActivityLogs);
    return;
  }
  const taskItems = Array.isArray(tasks) ? tasks : [];
  const matchedTasks = filterTasksByTaskCenterConditions(
    filterTasksByStatusScope(filterTasksBySelectedTaskList(filterTasksByLoadedTaskQuery(taskItems))),
  );
  const matchedTaskIDs = new Set(matchedTasks.map((task) => Number(task.id)));
  const sortedTasks = sortTasksByTaskCenterMode(taskItems);
  const hierarchy = buildTaskCenterHierarchy(sortedTasks, matchedTaskIDs);
  pruneTaskCenterExpandedParentIDs(hierarchy);
  if (elements.taskCount && !state.projectStats) {
    elements.taskCount.textContent = String(matchedTasks.length);
  }
  renderTaskTable(hierarchy);
}
```

Replace `renderTaskTable`:

```js
function renderTaskTable(hierarchy) {
  if (!elements.taskTableHead || !elements.taskRows) return;
  const visibleFieldKeys = getTaskFieldOrder().filter((fieldKey) => taskFieldVisibility.has(fieldKey));
  const nodesByTaskID = new Map(hierarchy.map((node) => [Number(node.task.id), node]));
  const taskGroups = groupTasksByTaskCenterMode(hierarchy.map((node) => node.task));
  elements.taskTableHead.innerHTML = `
    <tr>
      <th>任务标题</th>
      ${visibleFieldKeys.map((fieldKey) => `<th data-task-field-key="${fieldKey}">${escapeHTML(taskFieldDefinitions[fieldKey].label)}</th>`).join("")}
    </tr>
  `;
  elements.taskRows.innerHTML = renderTaskGroupRows(
    taskGroups,
    visibleFieldKeys,
    (task) => renderTaskTreeNodeRows(nodesByTaskID.get(Number(task.id)), visibleFieldKeys),
    escapeHTML,
  ) || emptyRow(visibleFieldKeys.length + 1, "暂无任务");
  renderTaskQuickCreateRow(visibleFieldKeys);
  initializeGlobalColumnResizers(elements.taskTable);
}
```

Until Task 5 adds expanded child markup, add this safe default-collapsed renderer so Task 4 remains runnable:

```js
function renderTaskTreeNodeRows(node, visibleFieldKeys) {
  return node ? renderTaskTableRow(node.task, visibleFieldKeys) : "";
}
```

The already stable `sortTasksByTaskCenterMode` order now applies independently to roots and each child list because hierarchy construction walks the sorted flat array. Grouping receives only roots, so children follow the parent's group and do not inflate group counts.

- [ ] **Step 5: Run integration tests and checkpoint**

```powershell
node --test --test-name-pattern="task center filters|task center expansion|task center grouping" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: all commands PASS. Update older grouping source-contract expectations from `renderTaskTable(tasks)` to `renderTaskTable(hierarchy)` while retaining executable bucket-order assertions.

```powershell
git add -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: integrate task tree filtering and grouping"
```

### Task 5: Render tree rows and add an independent disclosure interaction

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:8370-8460,9780-9935`
- Modify: `frontend/app.js:6939-6988,9062-9076,10505-10564`

- [ ] **Step 1: Write failing markup and interaction tests**

```js
test("task center parent rows render disclosure progress and own comment metadata", () => {
  const title = extractFunctionBody(appJs, /function\s+renderTaskTitleCell\s*\(\s*task\s*,\s*treeContext\s*\)\s*\{/);
  assert.match(title, /data-task-tree-toggle/);
  assert.match(title, /aria-expanded="\$\{isExpanded\}"/);
  assert.match(title, /\$\{treeContext\.completed\}\s*\/\s*\$\{treeContext\.total\}/);
  assert.match(title, /commentCount\s*>\s*0[\s\S]*?task-tree-comment-count/);
  assert.match(title, /data-task-title-inline-edit[\s\S]*?data-task-detail-trigger/);
  const commentCountSource = extractFunctionBody(appJs, /function\s+taskCommentCount\s*\(\s*task\s*\)\s*\{/);
  const taskCommentCount = new Function(`return function taskCommentCount(task) {${commentCountSource}};`)();
  const renderTaskTitleCell = new Function(
    "taskTitleInlineEdit",
    "taskCommentCount",
    "taskDetailIcon",
    "taskStatusOption",
    "escapeHTML",
    `return function renderTaskTitleCell(task, treeContext) {${title}};`,
  )(null, taskCommentCount, (name) => `<svg data-icon="${name}"></svg>`, () => ({ tone: "new" }), String);
  const parent = renderTaskTitleCell(
    { id: 1, title: "Parent", status: "new", comment_count: 2 },
    { completed: 1, total: 3, visibleChildren: [{ id: 2 }], isChild: false, isExpanded: false },
  );
  assert.match(parent, /data-task-tree-toggle/);
  assert.match(parent, /aria-expanded="false"/);
  assert.match(parent, />1 \/ 3</);
  assert.match(parent, /task-tree-comment-count[\s\S]*?>2</);
  const child = renderTaskTitleCell(
    { id: 2, title: "Child", status: "new", comment_count: 1 },
    { isChild: true },
  );
  assert.doesNotMatch(child, /data-task-tree-toggle|task-tree-progress/);
  assert.match(child, /task-tree-comment-count[\s\S]*?>1</);
  const zero = renderTaskTitleCell({ id: 3, title: "Zero", status: "new", comment_count: 0 }, { isChild: true });
  assert.doesNotMatch(zero, /task-tree-comment-count/);
});

test("task center child rows keep every configured field and tree ownership", () => {
  const row = extractFunctionBody(appJs, /function\s+renderTaskTableRow\s*\(\s*task\s*,\s*visibleFieldKeys\s*,\s*treeContext\s*\)\s*\{/);
  assert.match(row, /visibleFieldKeys[\s\S]*?taskFieldDefinitions/);
  assert.match(row, /is-subtask/);
  assert.match(row, /data-parent-task-id/);
  assert.match(row, /renderTaskTitleCell\(task,\s*treeContext\)/);
});

test("task center disclosure commits an edited child before collapse", () => {
  const toggle = extractFunctionBody(appJs, /async\s+function\s+toggleTaskCenterParent\s*\(\s*parentTaskID\s*\)\s*\{/);
  assert.match(toggle, /taskEditSession[\s\S]*?data-parent-task-id/);
  assert.match(toggle, /await\s+commitTaskEditSession\(["']collapse["']\)/);
  assert.match(toggle, /saved\s*===\s*false[\s\S]*?return false/);
  assert.match(toggle, /taskCenterExpandedParentIDs\.(?:add|delete)/);
  assert.match(appJs, /on\(elements\.taskRows,\s*["']click["'][\s\S]*?data-task-tree-toggle[\s\S]*?toggleTaskCenterParent/);
  const expanded = new Set([9]);
  let renders = 0;
  const editingSession = {
    root: { closest: () => ({ dataset: { parentTaskId: "9" } }) },
  };
  const makeToggle = (commitResult) => new Function(
    "taskCenterExpandedParentIDs",
    "taskEditSession",
    "commitTaskEditSession",
    "renderTasks",
    "state",
    `return async function toggleTaskCenterParent(parentTaskID) {${toggle}};`,
  )(expanded, editingSession, async () => commitResult, () => { renders += 1; }, { tasks: [] });
  return makeToggle(false)(9).then((failed) => {
    assert.equal(failed, false);
    assert.equal(expanded.has(9), true);
    assert.equal(renders, 0);
    return makeToggle(true)(9);
  }).then((saved) => {
    assert.equal(saved, true);
    assert.equal(expanded.has(9), false);
    assert.equal(renders, 1);
  });
});
```

- [ ] **Step 2: Run the focused tests and verify RED**

```powershell
node --test --test-name-pattern="task center parent rows|task center child rows|task center disclosure" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because tree markup and toggle lifecycle are absent.

- [ ] **Step 3: Add the shared icon and count normalizer**

Add a `comment` entry to `taskDetailIcon`:

```js
comment: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5.5h14v10H9l-4 3v-13Z"/><path d="M8 9h8M8 12h5"/></svg>',
```

Add:

```js
function taskCommentCount(task) {
  const count = Number(task?.comment_count);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}
```

- [ ] **Step 4: Render parent metadata and child ownership without removing editors**

Change `renderTaskTitleCell` and `renderTaskTableRow` to accept `treeContext`. Replace the editing title branch with this child-aware version:

```js
const isChild = Boolean(treeContext?.isChild);
const isEditing = Number(taskTitleInlineEdit?.taskID) === Number(task.id);
if (isEditing) {
  const value = taskTitleInlineEdit?.value ?? task.title ?? "";
  return `
    <td class="task-title-cell task-title-cell-editing${isChild ? " task-tree-child-title" : ""}" data-task-id="${task.id}">
      <input class="task-title-inline-input" type="text" value="${escapeHTML(value)}" data-task-title-inline-input data-task-id="${task.id}" aria-label="编辑任务标题" maxlength="255" ${taskTitleInlineEdit?.saving ? "disabled" : ""} />
    </td>`;
}
```

Then use this normal title branch:

```js
const isExpanded = Boolean(treeContext?.isExpanded);
const hasVisibleChildren = Number(treeContext?.visibleChildren?.length || 0) > 0;
const commentCount = taskCommentCount(task);
const toggle = !isChild && hasVisibleChildren
  ? `<button class="task-tree-toggle" type="button" data-task-tree-toggle data-task-id="${task.id}" aria-expanded="${isExpanded}" aria-label="${isExpanded ? "收起" : "展开"}子任务：${taskTitle}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4"/></svg></button>`
  : '<span class="task-tree-toggle-spacer" aria-hidden="true"></span>';
const progress = !isChild && Number(treeContext?.total || 0) > 0
  ? `<span class="task-tree-progress" aria-label="子任务完成 ${treeContext.completed}/${treeContext.total}">${taskDetailIcon("subtask")}<span>${treeContext.completed} / ${treeContext.total}</span></span>`
  : "";
const comments = commentCount > 0
  ? `<span class="task-tree-comment-count" aria-label="评论 ${commentCount} 条">${taskDetailIcon("comment")}<span>${commentCount}</span></span>`
  : "";
return `
  <td class="task-title-cell${isChild ? " task-tree-child-title" : ""}">
    <span class="task-tree-title-layout">
      ${toggle}
      <span class="task-tree-status status-${taskStatusOption(task.status).tone}" aria-hidden="true"></span>
      <button class="task-title-inline-edit" type="button" data-task-title-inline-edit data-task-id="${task.id}" aria-label="编辑任务标题：${taskTitle}" title="编辑任务标题">${taskTitle}</button>
      <span class="task-tree-title-meta">${progress}${comments}</span>
    </span>
    <button class="task-detail-trigger task-title-detail-hit-area" type="button" data-task-detail-trigger data-task-id="${task.id}" aria-label="查看任务详情：${taskTitle}" title="查看任务详情"></button>
  </td>`;
```

Replace Task 4's default-collapsed `renderTaskTreeNodeRows` with:

```js
function renderTaskTreeNodeRows(node, visibleFieldKeys) {
  if (!node) return "";
  const parentTaskID = Number(node.task.id);
  const isExpanded = taskCenterExpandedParentIDs.has(parentTaskID);
  const parentRow = renderTaskTableRow(node.task, visibleFieldKeys, { ...node, isChild: false, isExpanded });
  if (!isExpanded) return parentRow;
  return parentRow + node.visibleChildren.map((task, index) => renderTaskTableRow(task, visibleFieldKeys, {
    isChild: true,
    parentTaskID,
    isLastChild: index === node.visibleChildren.length - 1,
  })).join("");
}
```

Keep the existing `const cells` expression byte-for-byte, from its declaration through the final `.join("")`, so all current field definitions and editors remain active. After that expression, replace the row wrapper with:

```js
const isChild = Boolean(treeContext?.isChild);
const parentAttribute = isChild ? ` data-parent-task-id="${treeContext.parentTaskID}"` : "";
return `
  <tr class="task-table-row${isChild ? " is-subtask" : ""}${treeContext?.isLastChild ? " is-last-subtask" : ""}${state.taskDetail?.task?.id === task.id ? " active" : ""}" data-task-id="${task.id}"${parentAttribute}>
    ${renderTaskTitleCell(task, treeContext)}
    ${cells}
  </tr>
`;
```

- [ ] **Step 5: Add the guarded toggle and run tests**

Add:

```js
async function toggleTaskCenterParent(parentTaskID) {
  const taskID = Number(parentTaskID);
  if (!Number.isInteger(taskID) || taskID <= 0) return false;
  const isCollapsing = taskCenterExpandedParentIDs.has(taskID);
  const editingChildRow = taskEditSession?.root?.closest?.(".task-table-row[data-parent-task-id]");
  if (isCollapsing && Number(editingChildRow?.dataset.parentTaskId) === taskID) {
    const saved = await commitTaskEditSession("collapse");
    if (saved === false) return false;
  }
  if (isCollapsing) taskCenterExpandedParentIDs.delete(taskID);
  else taskCenterExpandedParentIDs.add(taskID);
  renderTasks(state.tasks);
  return true;
}
```

Place first in the existing `elements.taskRows` click handler:

```js
const treeToggle = event.target.closest("[data-task-tree-toggle]");
if (treeToggle && elements.taskRows?.contains(treeToggle)) {
  event.preventDefault();
  event.stopPropagation();
  void toggleTaskCenterParent(treeToggle.dataset.taskId);
  return;
}
```

Native button behavior supplies `Enter` and `Space` without a duplicate key handler. Run:

```powershell
node --test --test-name-pattern="task center parent rows|task center child rows|task center disclosure|task title hover|task table renders creators" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: all commands PASS.

```powershell
git add -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: render expandable task tree rows"
```

### Task 6: Style the tree and migrate field visibility once

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:1576-1611`
- Modify: `frontend/app.js:1876-1877,2038-2126`
- Modify: `frontend/styles-ui-system.css:2861-2902,7110-7225`
- Modify: `frontend/index.html:10,2803`

- [ ] **Step 1: Write failing migration, CSS, and cache-version tests**

```js
test("task tree hides the legacy progress field once without overriding later user choice", () => {
  assert.doesNotMatch(
    appJs.match(/const\s+taskDefaultFieldVisibility\s*=\s*\[[^\]]*\]/)?.[0] ?? "",
    /subtask-progress/,
  );
  assert.match(appJs, /const\s+taskFieldConfigurationVersion\s*=\s*2/);
  assert.match(appJs, /configurationVersion\s*<\s*taskFieldConfigurationVersion[\s\S]*?taskFieldVisibility\.delete\(["']subtask-progress["']\)/);
  assert.match(appJs, /JSON\.stringify\(\{\s*version:\s*taskFieldConfigurationVersion,\s*visibleKeys,\s*order\s*\}\)/);
});

test("task tree styles preserve counts connectors truncation and keyboard focus", () => {
  for (const selector of [
    "body.ui-a-theme #tasksView .task-tree-toggle",
    "body.ui-a-theme #tasksView .task-tree-title-layout",
    "body.ui-a-theme #tasksView .task-tree-title-meta",
    "body.ui-a-theme #tasksView .task-table-row.is-subtask .task-tree-child-title",
    "body.ui-a-theme #tasksView .task-tree-toggle:focus-visible",
  ]) {
    assert.notEqual(declarationsForExactSelector(uncommentedSystemCss, selector).join(";"), "", `${selector} must be styled`);
  }
  assert.match(uncommentedSystemCss, /task-tree-title-layout[\s\S]*?min-width:\s*0/);
  assert.match(uncommentedSystemCss, /task-title-inline-edit[\s\S]*?text-overflow:\s*ellipsis/);
  assert.match(uncommentedSystemCss, /task-tree-title-meta[\s\S]*?flex-shrink:\s*0/);
  assert.ok(hasVisibleOutline(declarationsForExactSelector(uncommentedSystemCss, "body.ui-a-theme #tasksView .task-tree-toggle:focus-visible").join(";")));
});

test("task tree publishes a fresh asset version", () => {
  assert.equal((uncommentedHtml.match(/20260807-task-center-subtask-tree-v1/g) || []).length, 2);
});
```

In the existing default-visibility contract, replace the old expected declaration with this exact regex so the regression test agrees with the approved default while still requiring the field object itself to remain registered:

```js
/const\s+taskDefaultFieldVisibility\s*=\s*\[\s*"status"\s*,\s*"priority"\s*,\s*"assignee"\s*,\s*"start-at"\s*,\s*"due-at"\s*,\s*"task-list"\s*,\s*"creator"\s*,?\s*\]/
```

- [ ] **Step 2: Run the focused tests and verify RED**

```powershell
node --test --test-name-pattern="task tree hides|task tree styles|task tree publishes" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the migration and styles are absent.

- [ ] **Step 3: Implement versioned field migration**

Change defaults and add a version:

```js
const taskFieldConfigurationVersion = 2;
const taskDefaultFieldVisibility = ["status", "priority", "assignee", "start-at", "due-at", "task-list", "creator"];
```

Initialize `let fieldConfigurationNeedsSave = false;` once in `loadTaskFieldConfiguration`. After a valid stored object is loaded, run:

```js
const configurationVersion = Number(configuration.version || 1);
if (configurationVersion < taskFieldConfigurationVersion) {
  taskFieldVisibility.delete("subtask-progress");
  fieldConfigurationNeedsSave = true;
}
```

Apply the same deletion/save flag when migrating the legacy visibility array. Replace the existing priority-only save block with:

```js
if (priorityWasMissingFromStoredConfiguration && taskFieldDefinitions.priority) {
  taskFieldVisibility.add("priority");
  taskFieldOrder = normalizeTaskFieldOrder([...taskFieldOrder, "priority"]);
  fieldConfigurationNeedsSave = true;
}
if (fieldConfigurationNeedsSave) saveTaskFieldConfiguration();
renderTaskFieldConfiguration();
```

Save the versioned payload:

```js
localStorage.setItem(
  taskFieldConfigurationStorageKey(),
  JSON.stringify({ version: taskFieldConfigurationVersion, visibleKeys, order }),
);
```

Version 2 is the guard that lets a user re-enable `subtask-progress` without a later reload hiding it again.

- [ ] **Step 4: Add the Task Center tree styles and fresh asset version**

Append after the existing Task Center title/table styles:

```css
body.ui-a-theme #tasksView .task-tree-title-layout {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
  pointer-events: none;
}

body.ui-a-theme #tasksView .task-tree-toggle,
body.ui-a-theme #tasksView .task-tree-toggle-spacer {
  flex: 0 0 18px;
  width: 18px;
  height: 22px;
}

body.ui-a-theme #tasksView .task-tree-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  color: #718096;
  background: transparent;
  border: 0;
  border-radius: 3px;
  cursor: pointer;
  pointer-events: auto;
}

body.ui-a-theme #tasksView .task-tree-toggle svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  transition: transform 120ms ease;
}

body.ui-a-theme #tasksView .task-tree-toggle[aria-expanded="true"] svg {
  transform: rotate(90deg);
}

body.ui-a-theme #tasksView .task-tree-toggle:focus-visible {
  outline: 2px solid #246BFD;
  outline-offset: 1px;
}

body.ui-a-theme #tasksView .task-tree-status {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  border: 2px solid #94A3B8;
  border-radius: 50%;
  box-sizing: border-box;
}

body.ui-a-theme #tasksView .task-tree-status.status-done,
body.ui-a-theme #tasksView .task-tree-status.status-fixed,
body.ui-a-theme #tasksView .task-tree-status.status-verified {
  border-color: #22B96B;
  background: #22B96B;
  box-shadow: inset 0 0 0 3px #FFFFFF;
}

body.ui-a-theme #tasksView .task-tree-title-layout .task-title-inline-edit {
  min-width: 0;
  flex: 1 1 auto;
  pointer-events: auto;
}

body.ui-a-theme #tasksView .task-tree-title-meta,
body.ui-a-theme #tasksView .task-tree-progress,
body.ui-a-theme #tasksView .task-tree-comment-count {
  display: inline-flex;
  align-items: center;
}

body.ui-a-theme #tasksView .task-tree-title-meta {
  flex: 0 0 auto;
  flex-shrink: 0;
  gap: 8px;
  color: #718096;
}

body.ui-a-theme #tasksView .task-tree-progress,
body.ui-a-theme #tasksView .task-tree-comment-count {
  gap: 3px;
  white-space: nowrap;
}

body.ui-a-theme #tasksView .task-tree-title-meta svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
}

body.ui-a-theme #tasksView .task-table-row.is-subtask .task-tree-child-title {
  padding-left: 46px;
}

body.ui-a-theme #tasksView .task-table-row.is-subtask .task-tree-child-title::before {
  content: "";
  position: absolute;
  left: 28px;
  top: -1px;
  height: calc(50% + 1px);
  width: 14px;
  border-left: 1px solid #D7DEE8;
  border-bottom: 1px solid #D7DEE8;
  border-bottom-left-radius: 5px;
  pointer-events: none;
}

body.ui-a-theme #tasksView .task-table-row.is-subtask:not(.is-last-subtask) .task-tree-child-title::before {
  border-bottom-left-radius: 0;
}

body.ui-a-theme #tasksView .task-table-row.is-subtask:not(.is-last-subtask) .task-tree-child-title::after {
  content: "";
  position: absolute;
  left: 28px;
  top: 50%;
  bottom: -1px;
  border-left: 1px solid #D7DEE8;
  pointer-events: none;
}

@media (max-width: 900px) {
  body.ui-a-theme #tasksView .task-tree-title-meta { gap: 5px; }
  body.ui-a-theme #tasksView .task-tree-progress,
  body.ui-a-theme #tasksView .task-tree-comment-count { font-size: 12px; }
}
```

Update both asset URLs in `frontend/index.html` to `20260807-task-center-subtask-tree-v1`. Mechanically replace every exact occurrence of `20260806-task-detail-blank-save-v1` in `frontend/tests/ui-design-system.test.mjs` with `20260807-task-center-subtask-tree-v1`; these are existing cache-coherency assertions, not behavior changes. Verify the old literal is gone:

```powershell
rg -n "20260806-task-detail-blank-save-v1" frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Expected: no matches.

- [ ] **Step 5: Run focused tests and checkpoint**

```powershell
node --test --test-name-pattern="task tree hides|task tree styles|task tree publishes|task field visibility" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs frontend/index.html
```

Expected: all commands PASS.

```powershell
git add -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs frontend/index.html
git commit -m "feat: style task center subtask tree"
```

### Task 7: Full regression and real-browser acceptance

**Files:**
- Verify: every file in the file map

- [ ] **Step 1: Run backend regression tests**

From `backend/`:

```powershell
go test ./... -count=1
```

Expected: all Go packages PASS.

- [ ] **Step 2: Run frontend regression and static checks**

From the repository root:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check
```

Expected: all Node tests PASS; both checks exit `0`.

- [ ] **Step 3: Confirm the persistent service**

Use the repository's existing persistent-start mechanism, then confirm page and API reachability:

```powershell
Invoke-WebRequest -UseBasicParsing http://localhost:8080/ | Select-Object StatusCode
Invoke-WebRequest -UseBasicParsing http://localhost:8080/api/v1/health | Select-Object StatusCode
```

Expected: both status codes are `200`. Do not substitute a foreground process that exits with the shell.

- [ ] **Step 4: Perform real browser acceptance through visible UI**

Use `browser:control-in-app-browser` and verify this exact sequence:

1. Open Task Center and choose the project containing parent “登录异常” and child “123456”.
2. Confirm “123456” is not a separate root row on initial load.
3. Confirm the parent disclosure is collapsed and has `aria-expanded="false"`.
4. Confirm the parent title displays direct-child `x/x` matching actual child status.
5. Confirm zero comments render no comment badge and nonzero comments show only that row's own count.
6. Expand and collapse by mouse, then by keyboard with `Enter` and `Space`.
7. Confirm children appear directly below the parent with vertical/elbow connector and every configured column aligned.
8. Edit the child title and one child field, save, refresh, and confirm persistence.
9. While editing a child field, collapse the parent; a successful save must finish before collapse, while a failed save must leave the tree open.
10. Exercise task-list/status/custom filters, one date sort, grouped mode, and ungrouped mode. A matching child must retain its parent context and must not move to a group based on the child's field.
11. Re-enable “子任务进度” in field configuration, refresh, and confirm that choice persists. Hide it again to restore the requested view.
12. Keyboard-focus the disclosure and confirm a visible focus ring.
13. Require zero new console errors or warnings caused by the feature.

- [ ] **Step 5: Inspect final ownership and report side effects**

```powershell
git status --short
git diff --stat
git diff --check
```

Expected: intended workspace files changed, no whitespace errors, and all pre-existing user files remain present. Report any comment/edit records created during browser acceptance as business-data side effects.

Only after explicit authorization for a final implementation commit:

```powershell
git add -- backend/internal/domain/models.go backend/internal/store/memory.go backend/internal/store/mysql_cli.go backend/internal/app/app_test.go backend/internal/store/mysql_cli_test.go frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs frontend/index.html
git diff --cached --name-only
git commit -m "feat: show subtasks as task center tree"
```

Before committing, the staged-name review must list exactly those nine files.
