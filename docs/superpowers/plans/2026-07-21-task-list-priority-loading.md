# 任务清单优先加载 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在刷新或切换项目时优先显示任务清单分组。

**Architecture:** `refreshAll` 在项目列表返回后立即启动项目范围刷新，并使其与全局无依赖加载器并发。`refreshProjectWork` 同时启动任务清单、项目报告和其余项目范围加载器，再通过 `Promise.all` 保留原有的“刷新完成”等待语义。加载器继续使用相同的项目上下文来拒绝过期响应。

**Tech Stack:** 原生 JavaScript、Node.js `node:test`。

---

### Task 1: 任务清单加载优先级

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`

- [x] **Step 1: Write the failing test**

```js
const taskListRequestIndex = refreshProjectWorkSource.indexOf(
  "const taskListsRequest = loadTaskLists(context);",
);
const statsRequestIndex = refreshProjectWorkSource.indexOf(
  "loadProjectStats(context)",
);
assert.ok(
  taskListRequestIndex >= 0 && taskListRequestIndex < statsRequestIndex,
  "任务清单请求必须在无关项目数据请求之前启动",
);
assert.match(
  refreshProjectWorkSource,
  /await\s+Promise\.all\(\s*\[[\s\S]*?taskListsRequest[\s\S]*?\]\s*\)/,
  "刷新流程必须等待已启动的任务清单请求完成",
);
```

- [x] **Step 2: Run test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because `taskListsRequest` is not started before `loadProjectStats` and the refresh uses sequential awaits.

- [x] **Step 3: Write minimal implementation**

```js
const projectReportRequest = loadProjectReport(context);
const taskListsRequest = loadTaskLists(context);
await Promise.all([
  taskListsRequest,
  loadProjectStats(context),
  loadMembers({ quiet: true }, context),
  loadModules({ quiet: true, context }),
  loadVersions({ quiet: true, context }),
  loadTasks(context),
  loadTaskBoard(context),
  loadBugBoard(context),
  loadBugs(context),
  loadTestCases(context),
  loadAIJobs(context),
  loadTestRuns(context),
  loadWorkLogs(context),
  loadActivity(context),
]);
await projectReportRequest;
```

- [x] **Step 4: Run test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: PASS with zero failures.

### Task 3: 任务清单标题与分组同步显示

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: Write and verify the failing test**

```js
assert.match(taskTree, /<div id="taskListGroup" class="task-tree-group task-tree-lists" hidden>/);
assert.match(clearProjectScopedDataSource, /setTaskListGroupVisible\(false\)/);
assert.match(taskListLoaderSource, /finally\s*\{[\s\S]*?setTaskListGroupVisible\(true\)/);
```

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Observed: FAIL because the static title group was visible before `loadTaskLists` completed.

- [x] **Step 2: Implement and verify the synchronized container**

```js
function setTaskListGroupVisible(visible) {
  if (!elements.taskListGroup) return;
  elements.taskListGroup.hidden = !visible;
}
```

The project-reset path calls the helper with `false`; the `loadTaskLists` `finally` block calls it with `true` for the current project.

Run: `node --test frontend/tests/ui-design-system.test.mjs && node --check frontend/app.js`

Observed: PASS.

- [x] **Step 5: Verify JavaScript syntax**

Run: `node --check frontend/app.js`

Expected: exit code 0.

### Task 2: 初始刷新优先级

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`

- [x] **Step 1: Write the failing test**

```js
assert.ok(
  projectWorkStartIndex > projectsLoadIndex && projectWorkStartIndex < approvalsStartIndex,
  "项目刷新必须在项目列表完成后、无关全局请求之前启动",
);
```

- [x] **Step 2: Run test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the initial refresh waits for global requests before it starts `refreshProjectWork`.

- [x] **Step 3: Write minimal implementation**

```js
const healthRequest = loadSystemHealth();
await loadProjects();
let projectWorkRequest;
if (state.projects.length > 0) {
  projectWorkRequest = refreshProjectWork();
} else {
  projectWorkRequest = Promise.all([loadWorkLogs(), loadMyWork()]);
}
await Promise.all([healthRequest, projectWorkRequest, loadUsers({ quiet: true }), loadProjectApprovals(), loadProjectGroups()]);
```

- [x] **Step 4: Run test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: PASS with zero failures.
