# 任务字段与任务清单 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将任务中心改为六列表格与轻量新建任务弹窗，并加入可持久化、项目级的任务清单及关注人关联。

**Architecture:** 后端在既有 `Store` 抽象中加入项目任务清单、任务日期和关注人持久化；`MemoryStore` 与 `MySQLCLIStore` 维持同一 API 行为。前端从项目上下文载入任务清单和成员，用原生日期控件及侧栏内联输入完成创建；任务表只消费新字段而不改变任务详情、看板和编辑流。

**Tech Stack:** Go 标准库 HTTP/JSON、内存 Store、MySQL CLI Store、MySQL 迁移 SQL、原生 HTML/CSS/JavaScript、Node `node:test`。

---

## 文件结构与边界

- `backend/internal/domain/models.go`：任务、任务清单与关注人关系的 JSON 领域模型。
- `backend/internal/store/interface.go`：任务清单读写的 Store 合约。
- `backend/internal/store/memory.go`：内存模式下的默认清单、唯一性、任务字段和关注人保存。
- `backend/internal/store/mysql_cli.go`：MySQL 任务清单、任务新字段和关注人查询/写入。
- `backend/migrations/001_initial_schema.sql`：新增表、字段、索引，并为已存在项目补建默认清单。
- `backend/internal/app/app.go`：`/task-lists` 路由和 GET/POST 权限处理。
- `backend/internal/app/app_test.go`：端到端 API 合约、项目隔离和校验回归。
- `frontend/index.html`：六列任务表、任务清单侧栏输入与新建任务字段。
- `frontend/styles-ui-system.css`：任务表、内联输入与弹窗表单的统一主题样式。
- `frontend/app.js`：加载/渲染任务清单、提交表单、默认值、表格显示和 Enter/blur/Escape 行为。
- `frontend/tests/ui-design-system.test.mjs`：静态 UI/交互合约，防止旧字段或旧列回归。

> 当前工作树含用户所有的未跟踪源文件（包括 `backend/` 与 `frontend/app.js`）。实施时只修改本计划所列文件，先用 `git status --short` 识别已有内容；不要将整棵未跟踪目录加入暂存区，也不要使用 reset/checkout。除非用户另行授权整理工作树，本计划的提交步骤仅适用于已跟踪且没有用户改动的文件。

### Task 1: 先写前端任务中心契约测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:444-600`
- Modify: `frontend/tests/ui-design-system.test.mjs:600-650`

- [ ] **Step 1: 用六列表头和弹窗字段替换旧的静态断言。**

  在现有 “task center creates tasks” 测试中保留 modal 可访问性、取消、遮罩关闭、重复提交和 `finally` 断言，删除旧的 `project_id/type/priority` 可见字段断言，并加入如下契约：

  ```js
  const taskHeaders = ["任务标题", "负责人", "开始时间", "截止时间", "所属清单", "创建人"];
  const taskTable = taskListPanel.match(/<table>[\s\S]*?<\/table>/)?.[0] ?? "";
  assert.deepEqual(
    [...taskTable.matchAll(/<th>([^<]+)<\/th>/g)].map((match) => match[1]),
    taskHeaders,
  );
  assert.doesNotMatch(taskTable, /<th>(?:ID|类型|状态|操作)<\/th>/);

  const taskCreateFields = [
    "project_id", "title", "assignee_id", "start_date", "due_date", "task_list_id", "description", "follower_ids",
  ];
  for (const name of taskCreateFields) {
    assert.equal([...taskCreateForm.matchAll(new RegExp(`\\bname="${name}"`, "g"))].length, 1);
  }
  assert.match(taskCreateForm, /<input name="project_id" type="hidden"/);
  assert.match(taskCreateForm, /<input name="start_date" type="date" required/);
  assert.match(taskCreateForm, /<input name="due_date" type="date"/);
  assert.match(taskCreateForm, /<select name="follower_ids" multiple/);
  assert.doesNotMatch(taskCreateForm, /name="(?:type|priority)"/);
  ```

- [ ] **Step 2: 为任务清单侧栏标记与脚本交互写失败断言。**

  在任务结构树测试中要求稳定 DOM 标识，并在脚本合约中约束同一保存函数被 Enter 和 blur 使用、Esc 取消、空名称不发请求：

  ```js
  assert.match(taskTree, /id="taskListAddButton"/);
  assert.match(taskTree, /id="taskListCreateRow" hidden/);
  assert.match(taskTree, /id="taskListCreateInput"/);
  assert.match(taskTree, /id="taskListItems"/);
  assert.match(appJs, /function saveTaskListFromInput\(\)[\s\S]*?const name = elements\.taskListCreateInput\.value\.trim\(\);/);
  assert.match(appJs, /on\(elements\.taskListCreateInput, "blur", saveTaskListFromInput\);/);
  assert.match(appJs, /event\.key === "Enter"[\s\S]*?saveTaskListFromInput\(\)/);
  assert.match(appJs, /event\.key === "Escape"[\s\S]*?hideTaskListCreateInput\(\)/);
  ```

- [ ] **Step 3: 运行前端契约测试，确认它因旧实现而失败。**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: FAIL，错误应指向旧表头、缺少日期/清单/关注人字段，或缺少 `taskListCreateInput` 标识；此时不修改断言使其通过。

### Task 2: 为任务清单与任务扩展写 API 失败测试

**Files:**
- Modify: `backend/internal/app/app_test.go:788-850`（在任务生命周期测试后新增独立测试）

- [ ] **Step 1: 新增项目级任务清单 API 测试。**

  增加 `TestTaskListsAreProjectScopedAndUnique`。使用 Alice 的 token，先读取项目 1 清单、断言含默认分组；随后创建 `发布前检查`，再以同名 POST 断言 `400`，并让另一个项目创建同名清单成功。测试主体采用项目中既有 helper：

  ```go
  lists := getJSON(t, server, "/api/v1/projects/1/task-lists", aliceToken)
  defaultList := lists["task_lists"].([]any)[0].(map[string]any)
  if defaultList["name"] != "默认分组" { t.Fatalf("default list = %v", defaultList) }

  created := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{"name": "发布前检查"}, aliceToken)
  if created["task_list"].(map[string]any)["name"] != "发布前检查" { t.Fatal("list was not created") }
  duplicate := request(t, server, http.MethodPost, "/api/v1/projects/1/task-lists", map[string]any{"name": "发布前检查"}, aliceToken)
  if duplicate.Code != http.StatusBadRequest { t.Fatalf("duplicate status = %d, want 400", duplicate.Code) }
  ```

- [ ] **Step 2: 新增带日期、清单和关注人的任务创建测试。**

  新增 `TestTaskCreationPersistsDatesListAndFollowers`：给项目 1 加入 Bob；读取默认清单 ID；POST 一个带 `start_date`、`due_date`、`task_list_id`、`assignee_id` 与 `follower_ids: []int{3}` 的任务；对创建响应和随后 GET 的任务均断言新字段与 `created_by`。同时覆盖两个失败请求：截止日期早于开始日期、使用另一个项目的清单 ID，二者均为 `400`。

  ```go
  task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
      "title": "日期与清单任务", "assignee_id": 2,
      "start_date": "2026-07-17", "due_date": "2026-07-18",
      "task_list_id": defaultList["id"], "follower_ids": []int{3},
  }, aliceToken)["task"].(map[string]any)
  if task["start_date"] != "2026-07-17" || task["due_date"] != "2026-07-18" { t.Fatalf("dates = %v", task) }
  if int(task["created_by"].(float64)) != 2 { t.Fatalf("creator = %v", task["created_by"]) }
  if got := task["follower_ids"].([]any); len(got) != 1 || int(got[0].(float64)) != 3 { t.Fatalf("followers = %v", got) }
  ```

- [ ] **Step 3: 运行后端测试，确认路由和字段尚未实现。**

  Run (from `backend`): `go test ./internal/app -run 'TestTaskListsAreProjectScopedAndUnique|TestTaskCreationPersistsDatesListAndFollowers' -count=1`

  Expected: FAIL；最早应是 `/task-lists` 返回 404 或创建任务响应没有新字段。

### Task 3: 实现领域模型和 MemoryStore 合约

**Files:**
- Modify: `backend/internal/domain/models.go:179-207`
- Modify: `backend/internal/store/interface.go:38-46`
- Modify: `backend/internal/store/memory.go:174-275,565-606,908-978,3091-3110`

- [ ] **Step 1: 扩展领域类型和创建输入。**

  在 `Task` 的 `DueDate` 前增加 `StartDate`，在 `DueDate` 后增加 `TaskListID` 和可回读的 `FollowerIDs`；在 `Task` 后定义 `TaskList` 和 `TaskFollower`，并扩展 `CreateTaskInput`：

  ```go
  StartDate   string  `json:"start_date"`
  DueDate     string  `json:"due_date"`
  TaskListID  int64   `json:"task_list_id"`
  FollowerIDs []int64 `json:"follower_ids"`

  type TaskList struct {
      ID int64 `json:"id"`; ProjectID int64 `json:"project_id"`; Name string `json:"name"`
      CreatedBy int64 `json:"created_by"`; CreatedAt time.Time `json:"created_at"`; UpdatedAt time.Time `json:"updated_at"`
  }
  type TaskFollower struct { TaskID int64 `json:"task_id"`; UserID int64 `json:"user_id"`; CreatedAt time.Time `json:"created_at"` }
  ```

  在 `Store` 的任务方法前加入：

  ```go
  ListTaskLists(projectID int64) []domain.TaskList
  CreateTaskList(input CreateTaskListInput, actor domain.User) (domain.TaskList, error)
  ```

  并定义 `CreateTaskListInput { ProjectID int64; Name string }`。

- [ ] **Step 2: 让 MemoryStore 维护默认清单、唯一名称及关注人关系。**

  在 `MemoryStore` 增加 `taskLists map[int64]domain.TaskList`、`taskFollowers map[int64]map[int64]domain.TaskFollower` 与 `nextTaskListID`；构造器初始化 map、给 seed 项目 1 调用 `createDefaultTaskListLocked(1, 1, now)`。在 `createProjectLocked` 创建 owner member 后也调用同一 helper。

  实现以下关键逻辑，名称比较用 `strings.EqualFold`，返回值按 ID 排序：

  ```go
  func (store *MemoryStore) CreateTaskList(input CreateTaskListInput, actor domain.User) (domain.TaskList, error) {
      name := strings.TrimSpace(input.Name)
      if input.ProjectID == 0 || name == "" { return domain.TaskList{}, errors.New("project_id and name are required") }
      store.mu.Lock(); defer store.mu.Unlock()
      if _, ok := store.projects[input.ProjectID]; !ok { return domain.TaskList{}, ErrNotFound }
      for _, item := range store.taskLists {
          if item.ProjectID == input.ProjectID && strings.EqualFold(item.Name, name) { return domain.TaskList{}, errors.New("task list name already exists") }
      }
      now := time.Now().UTC()
      item := domain.TaskList{ID: store.nextTaskListID, ProjectID: input.ProjectID, Name: name, CreatedBy: actor.ID, CreatedAt: now, UpdatedAt: now}
      store.nextTaskListID++; store.taskLists[item.ID] = item
      return item, nil
  }
  ```

- [ ] **Step 3: 在内存创建任务路径中做归属、日期和成员校验并保存新数据。**

  在持锁后验证 `task_list_id` 属于输入项目、负责人和每位关注人都是项目成员；将重复的关注人 ID 去重。日期仅接受 `2006-01-02`，开始日期为空或截止早于开始均返回普通校验错误。实现一个纯 helper，避免 Update/未来 API 复制日期规则：

  ```go
  func normalizeTaskDates(startDate, dueDate string) (string, string, error) {
      startDate, dueDate = strings.TrimSpace(startDate), strings.TrimSpace(dueDate)
      if startDate == "" { return "", "", errors.New("start_date is required") }
      start, err := time.Parse("2006-01-02", startDate); if err != nil { return "", "", errors.New("invalid start_date") }
      if dueDate == "" { return start.Format("2006-01-02"), "", nil }
      due, err := time.Parse("2006-01-02", dueDate); if err != nil || due.Before(start) { return "", "", errors.New("due_date must not be before start_date") }
      return start.Format("2006-01-02"), due.Format("2006-01-02"), nil
  }
  ```

  用规范化日期设置 `Task.StartDate`、`Task.DueDate`、`Task.TaskListID`，保存 `taskFollowers[task.ID]`，并在 `ListTasks` 和 `TaskByID` 返回副本前调用 `hydrateTaskFollowersLocked(&task)` 设置有序的 `FollowerIDs`。

- [ ] **Step 4: 运行新增 API 测试，确认 MemoryStore 合约还缺 HTTP 层而不会静默通过。**

  Run (from `backend`): `go test ./internal/app -run 'TestTaskListsAreProjectScopedAndUnique|TestTaskCreationPersistsDatesListAndFollowers' -count=1`

  Expected: FAIL，原因应限于应用路由尚未调用新 Store 方法；不应出现 Go 编译错误。

### Task 4: 实现 MySQL schema 与 MySQLCLIStore

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql:127-160,436-447` 
- Modify: `backend/internal/store/mysql_cli.go:420-443,715-763,2227-2250`

- [ ] **Step 1: 迁移 schema 并补齐已有项目的默认清单。**

  在 `tasks` 之后创建两个表，并在已有列兼容块中增加任务字段。每个名称在项目内唯一；关注人关系在任务内唯一：

  ```sql
  CREATE TABLE IF NOT EXISTS task_lists (
    id BIGINT PRIMARY KEY AUTO_INCREMENT, project_id BIGINT NOT NULL, name VARCHAR(128) NOT NULL,
    created_by BIGINT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_task_lists_project_name (project_id, name), INDEX idx_task_lists_project (project_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  CREATE TABLE IF NOT EXISTS task_followers (
    task_id BIGINT NOT NULL, user_id BIGINT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (task_id, user_id), INDEX idx_task_followers_user (user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

  CALL add_column_if_missing('tasks', 'start_date', 'start_date DATE NULL AFTER reporter_id');
  CALL add_column_if_missing('tasks', 'task_list_id', 'task_list_id BIGINT NOT NULL DEFAULT 0 AFTER due_date');
  INSERT INTO task_lists (project_id, name, created_by)
  SELECT p.id, '默认分组', p.owner_id FROM projects p
  WHERE NOT EXISTS (SELECT 1 FROM task_lists tl WHERE tl.project_id = p.id AND tl.name = '默认分组');
  ```

- [ ] **Step 2: 加入 MySQL 清单读写并在新建项目时创建默认清单。**

  按 `ListModules`/`CreateModule` 的 SQL CLI 模式实现 `ListTaskLists` 和 `CreateTaskList`。`CreateTaskList` 先确认项目存在和 actor 可查看该项目，`INSERT` 使用 `sqlString(name)`；对 MySQL duplicate-key 错误返回 `errors.New("task list name already exists")`。在 `CreateProject` 的 owner member 成功后执行：

  ```go
  if _, err := store.CreateTaskList(CreateTaskListInput{ProjectID: id, Name: "默认分组"}, owner); err != nil {
      return domain.Project{}, err
  }
  ```

  添加 `taskListFromRow`，字段为 `id, project_id, name, created_by, created_at, updated_at`。

- [ ] **Step 3: 扩展 SQL 任务查询、插入与关注人回读。**

  所有读取任务的 SELECT（`ListTasks`、`TaskByID` 和 `mustTask` 所用路径）都选择 `start_date, due_date, task_list_id`；`taskFromRow` 映射这三个字段。`CreateTask` 使用 Task 3 的同一 `normalizeTaskDates`，先查询 `task_lists` 验证项目归属，再以一次 INSERT 保存新列：

  ```go
  "INSERT INTO tasks (project_id, module_id, version_id, title, description, type, status, priority, assignee_id, start_date, due_date, task_list_id, created_by, updated_by) VALUES (%d, %d, %d, %s, %s, %s, %s, %s, %d, %s, %s, %d, %d, %d); SELECT LAST_INSERT_ID() AS id;"
  ```

  对去重且经项目成员验证的 `FollowerIDs` 执行 `INSERT INTO task_followers (task_id, user_id) VALUES (...)`。实现 `taskFollowerIDs(taskID int64) []int64`（`ORDER BY user_id`），在 `ListTasks` 的每个 task 和 `TaskByID` 返回前填入 `FollowerIDs`。

- [ ] **Step 4: 执行格式化与后端测试。**

  Run (from repository root): `gofmt -w backend/internal/domain/models.go backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/mysql_cli.go`; then run (from `backend`): `go test ./internal/app -run 'TestTaskListsAreProjectScopedAndUnique|TestTaskCreationPersistsDatesListAndFollowers' -count=1`

  Expected: PASS，两个 API 测试全部通过。

### Task 5: 接入 HTTP 路由、权限与响应

**Files:**
- Modify: `backend/internal/app/app.go:735-746,1210-1242`
- Modify: `backend/internal/app/app_test.go`（Task 2 的同一测试） 

**HTTP contract:** `GET /api/v1/projects/{projectID}/task-lists` 返回 `{ "task_lists": [...] }`；`POST /api/v1/projects/{projectID}/task-lists` 接收 `{ "name": "..." }` 并返回 `201 { "task_list": {...} }`。

- [ ] **Step 1: 在项目资源分派中注册任务清单。**

  在 `/tasks` 分支之前加入：

  ```go
  if len(parts) == 2 && parts[1] == "task-lists" {
      app.projectTaskLists(w, r, projectID)
      return
  }
  ```

- [ ] **Step 2: 实现 GET/POST handler。**

  新增 `projectTaskLists`，实现与 `projectModules` 一致的认证结构；GET 要求 `CanViewProject`，POST 要求 `CanCreateTask`，并强制用 URL 中 project ID 覆盖 body：

  ```go
  func (app *App) projectTaskLists(w http.ResponseWriter, r *http.Request, projectID int64) {
      user, ok := app.currentUser(w, r); if !ok { return }
      switch r.Method {
      case http.MethodGet:
          if !app.store.CanViewProject(user, projectID) { writeError(w, http.StatusForbidden, "project membership required"); return }
          writeJSON(w, http.StatusOK, map[string]any{"task_lists": app.store.ListTaskLists(projectID)})
      case http.MethodPost:
          if !app.store.CanCreateTask(user, projectID) { writeError(w, http.StatusForbidden, "project task permission required"); return }
          var input store.CreateTaskListInput
          if err := decodeJSON(r, &input); err != nil { writeError(w, http.StatusBadRequest, "invalid json"); return }
          input.ProjectID = projectID
          item, err := app.store.CreateTaskList(input, user)
          if err != nil { writeStoreError(w, err); return }
          writeJSON(w, http.StatusCreated, map[string]any{"task_list": item})
      default: writeError(w, http.StatusMethodNotAllowed, "method not allowed")
      }
  }
  ```

- [ ] **Step 3: 重新运行 API 测试和完整 app 包测试。**

  Run (from `backend`): `go test ./internal/app -count=1`

  Expected: PASS，包括既有任务生命周期测试与 Task 2 新增测试。

### Task 6: 更新任务中心 HTML 与全局样式

**Files:**
- Modify: `frontend/index.html:131-182,900-935,2245-2295`
- Modify: `frontend/styles-ui-system.css:2570-2625`（以及同主题下新增任务清单规则）
- Modify: `frontend/tests/ui-design-system.test.mjs`（Task 1 的测试）

- [ ] **Step 1: 使任务清单区域拥有可访问、可渲染的容器。**

  将既有 `task-tree-lists` 内容替换为稳定结构；输入行默认隐藏，错误区域使用 `role="alert"`：

  ```html
  <div class="task-tree-group task-tree-lists">
    <div class="task-tree-heading">
      <span>任务清单</span>
      <button id="taskListAddButton" class="task-tree-add" type="button" aria-label="新建任务清单">+</button>
    </div>
    <div id="taskListCreateRow" class="task-list-create-row" hidden>
      <input id="taskListCreateInput" type="text" maxlength="128" placeholder="任务清单 1" aria-label="任务清单名称" />
    </div>
    <p id="taskListCreateFeedback" class="task-list-create-feedback" role="alert" hidden></p>
    <div id="taskListItems" class="task-list-items"></div>
  </div>
  ```

- [ ] **Step 2: 彻底替换任务表头与新建弹窗字段。**

  任务表 `<thead>` 仅保留六列：`任务标题`、`负责人`、`开始时间`、`截止时间`、`所属清单`、`创建人`。弹窗把项目选择改成隐藏字段，并按下列顺序放入表单（不渲染类型、优先级）：

  ```html
  <input name="project_id" type="hidden" />
  <label>任务标题<input name="title" required placeholder="输入任务标题，回车确认" /></label>
  <label>负责人<select name="assignee_id" data-task-assignee-picker required></select></label>
  <label>开始时间<input name="start_date" type="date" required /></label>
  <label>截止时间<input name="due_date" type="date" /></label>
  <label>所属清单<select name="task_list_id" data-task-list-picker required></select></label>
  <label class="task-create-field-full">描述<textarea name="description" rows="4"></textarea></label>
  <label class="task-create-field-full">关注人<select name="follower_ids" data-task-follower-picker multiple></select></label>
  ```

- [ ] **Step 3: 添加仅作用于新结构的样式。**

  保持全局按钮变量不变；新增 `.task-list-create-row input` 的 32px 高度、蓝色 focus ring 与 `.task-list-create-feedback` 的错误色。让 `.task-create-modal-form` 继续两列 grid，给 `.task-create-field-full` 设置 `grid-column: 1 / -1`，并让 `select[multiple]` 有可用最小高度。使用如下选择器，避免污染其他表单：

  ```css
  body.ui-a-theme .task-list-create-row { padding: 0 8px 4px; }
  body.ui-a-theme .task-list-create-row input { width: 100%; height: 32px; border: 1px solid #246BFD; border-radius: 6px; }
  body.ui-a-theme .task-list-create-feedback { margin: 0 12px 6px; color: var(--ui-danger); font-size: 12px; }
  body.ui-a-theme .task-create-modal-form .task-create-field-full { grid-column: 1 / -1; }
  body.ui-a-theme .task-create-modal-form select[multiple] { min-height: 84px; }
  ```

- [ ] **Step 4: 运行前端契约测试，确认结构断言通过、行为断言仍等待脚本。**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: 仅与未实现的 `app.js` 任务清单/日期 payload 行为相关的断言失败；HTML、表头、modal 字段和 CSS 断言通过。

### Task 7: 实现前端加载、创建与渲染交互

**Files:**
- Modify: `frontend/app.js:80-145,309-345,805-900,1708-1757,2460-2515,2592-2615,2806-2813,2928-2948,3957-3975,4471-4508`
- Modify: `frontend/tests/ui-design-system.test.mjs`（Task 1 的契约）

- [ ] **Step 1: 加入状态、元素引用和项目刷新逻辑。**

  在 `state` 加入 `taskLists: []`；在 `elements` 加入 `taskListAddButton`、`taskListCreateRow`、`taskListCreateInput`、`taskListCreateFeedback` 与 `taskListItems`。新增与 `loadTasks` 同样使用项目请求上下文的函数：

  ```js
  async function loadTaskLists(context = createProjectRequestContext()) {
    const projectID = context.projectID;
    if (!projectID || !context.isCurrent()) return;
    const result = await api(`/api/v1/projects/${projectID}/task-lists`);
    if (!context.isCurrent()) return;
    state.taskLists = result.task_lists || [];
    renderTaskLists(state.taskLists);
    renderTaskListPickerOptions(state.taskLists);
  }
  ```

  在 `clearProjectScopedData` 清空 `state.taskLists` 并清空相关 DOM；在 `refreshProjectWork` 的 `loadMembers` 后、`loadTasks` 前 `await loadTaskLists(context)`。

- [ ] **Step 2: 以当前用户为默认负责人，并填充清单/关注人选择器。**

  在 `renderUsers` 后或独立函数中渲染 `select[data-task-assignee-picker]` 与 `select[data-task-follower-picker]`，选项只取 active users；负责人首选 `state.user.id`，若不在选项中再选第一个。`renderTaskListPickerOptions` 使用清单 ID/name，首选名称为 `默认分组` 的项目。打开弹窗时先确保当前项目有效、执行 `await Promise.all([loadTaskLists(context), loadUsers({ quiet: true })])`，再 reset、写入隐藏 `project_id`、今日日期与默认下拉值。

  ```js
  function todayISODate() { return new Date().toISOString().slice(0, 10); }
  function setTaskCreateDefaults(projectID) {
    elements.taskForm.elements.project_id.value = String(projectID);
    elements.taskForm.elements.start_date.value = todayISODate();
    const preferred = String(state.user?.id || "");
    elements.taskForm.elements.assignee_id.value = preferred || elements.taskForm.elements.assignee_id.options[0]?.value || "";
    const defaultList = state.taskLists.find((item) => item.name === "默认分组") || state.taskLists[0];
    elements.taskForm.elements.task_list_id.value = defaultList ? String(defaultList.id) : "";
  }
  ```

- [ ] **Step 3: 实现侧栏的输入、blur/Enter/Escape 与重名恢复。**

  点击 `taskListAddButton` 时，仅在有效项目时展示 `taskListCreateRow`、清空反馈并 focus。保存函数须在请求期间以一个布尔值防止 Enter 后 blur 再发一次；空名称调用隐藏函数而不请求。成功后把服务器返回项并入 `state.taskLists`、按 ID 排序渲染、隐藏并清空输入；失败保留输入和 focus，并把 API message 写入 feedback。

  ```js
  async function saveTaskListFromInput() {
    const name = elements.taskListCreateInput.value.trim();
    if (!name) { hideTaskListCreateInput(); return; }
    if (state.taskListCreateSaving) return;
    state.taskListCreateSaving = true;
    try {
      const result = await api(`/api/v1/projects/${state.activeProjectId}/task-lists`, { method: "POST", body: { name } });
      state.taskLists = [...state.taskLists, result.task_list].sort((left, right) => Number(left.id) - Number(right.id));
      renderTaskLists(state.taskLists); renderTaskListPickerOptions(state.taskLists); hideTaskListCreateInput();
    } catch (error) {
      setTaskListCreateFeedback(error.message || "任务清单保存失败");
      elements.taskListCreateInput.focus();
    } finally { state.taskListCreateSaving = false; }
  }
  ```

  绑定 blur 到 `saveTaskListFromInput`；keydown 的 Enter `preventDefault()` 后保存，Escape `preventDefault()` 后取消。渲染出的列表项目使用 `<button type="button" class="menu-item task-tree-item">`，不添加筛选监听器。

- [ ] **Step 4: 改写任务提交 payload 和六列表格渲染。**

  提交前除原有效项目校验外，使用原生有效性校验，额外检查 `due_date >= start_date`，在 API payload 中不发送 `type/priority`，并转化多选关注人：

  ```js
  const followerIDs = [...formElement.elements.follower_ids.selectedOptions].map((option) => Number(option.value));
  await api(`/api/v1/projects/${projectID}/tasks`, {
    method: "POST",
    body: {
      title: form.get("title"), description: form.get("description"),
      assignee_id: Number(form.get("assignee_id")), start_date: form.get("start_date"),
      due_date: form.get("due_date"), task_list_id: Number(form.get("task_list_id")),
      follower_ids: followerIDs, module_id: 1, version_id: 1,
    },
  });
  ```

  成功后 `await refreshProjectWork()` 再隐藏 modal；catch 时不 reset 或隐藏，finally 恢复按钮。`renderTasks` 每行只输出六个 `<td>`，用 `state.users` 找负责人/创建人显示名，用 `state.taskLists` 找清单名，缺失值为 `-`；保留点击整行查看详情的监听，删除编辑按钮监听。

- [ ] **Step 5: 运行前端静态测试。**

  Run: `node --test frontend/tests/ui-design-system.test.mjs`

  Expected: PASS，所有既有和新增 UI 契约通过。

### Task 8: 集成回归、迁移审查和工作树交付

**Files:**
- Verify: `backend/internal/app/app_test.go`
- Verify: `frontend/tests/ui-design-system.test.mjs`
- Verify: `backend/migrations/001_initial_schema.sql`

- [ ] **Step 1: 执行全量自动化回归。**

  Run: from `backend`, `go test ./...`; then return to repository root and run `node --test frontend/tests/ui-design-system.test.mjs`.

  Expected: 两个命令均退出 0；Go 输出所有 package `ok`，Node 输出无失败测试。

- [ ] **Step 2: 进行浏览器手工验收。**

  启动本项目现有开发服务并以有项目权限的用户登录；在任务中心验证以下顺序：

  1. 任务表只有六个中文列名，且无 ID、类型、状态、操作列。
  2. 点击任务清单 `+`，输入“任务清单 1”，点击主内容空白处后列表保留该项且 modal 下拉中可选。
  3. 空输入失焦不生成；同名保存显示错误并保留输入；Escape 收起输入。
  4. 点击“新建任务”，负责人默认当前用户、开始时间为当天、截止时间可调出原生日历、所属清单默认为“默认分组”。
  5. 创建带截止日期、清单和关注人的任务后，六列显示正确，刷新页面后日期、清单和关注人仍由 API 返回。
  6. 设置截止日期早于开始日期时，前端阻止提交并保留用户输入；服务端请求同样返回 400。

- [ ] **Step 3: 审查最小范围改动且保护用户未跟踪文件。**

  Run: `git status --short && git diff --check && git diff -- frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

  Expected: `git diff --check` 无输出；只审阅本计划相关的已跟踪文件。不要 `git add backend frontend/app.js` 或使用 `git add .`，因为它们是用户的预存未跟踪文件。若用户明确授权在清理后的工作树提交，再逐个 `git add` 已跟踪、无冲突的文件并创建描述性提交。
