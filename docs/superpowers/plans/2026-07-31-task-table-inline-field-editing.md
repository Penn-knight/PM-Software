# 任务中心表格字段行内编辑 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务中心中的可编辑字段在原单元格内完成编辑、校验和持久化，并保持任务详情打开行为不受影响。

**Architecture:** 后端新增 `PATCH /api/v1/tasks/:id/fields`，使用指针字段区分“未修改”与“清空”，在存储层对任务可变字段做一次原子更新。前端维护单一的单元格编辑状态并按字段类型渲染锚定编辑器，成功后用 API 返回的完整任务替换当前行。

**Tech Stack:** Go 标准库 HTTP、内存/MySQL 存储、MySQL JSON、原生 JavaScript、CSS、Node 内置测试运行器。

---

## File structure

- `backend/internal/domain/models.go`：任务响应模型新增持久化的自定义字段值。
- `backend/internal/store/interface.go`、`memory.go`：字段级更新输入、内存校验和更新。
- `backend/internal/store/mysql_cli.go`：MySQL 行编解码、字段级更新 SQL。
- `backend/migrations/001_initial_schema.sql`：为已有安装幂等加入 `custom_fields` JSON 列。
- `backend/internal/app/app.go`：路由 `fields` 分支和 HTTP 处理器。
- `backend/internal/app/app_test.go`：接口成功、清空、日期、清单、权限和持久化回归。
- `frontend/app.js`：编辑状态、单元格渲染、菜单/日期/人员/文本编辑器与保存事件。
- `frontend/styles-ui-system.css`：悬浮预览、编辑态和浮层样式。
- `frontend/tests/ui-design-system.test.mjs`：前端结构及交互源代码回归。
- `frontend/index.html`：更新静态资源缓存版本，确保浏览器取得新脚本和样式。

### Task 1: 定义字段级更新契约并写失败的接口测试

**Files:**
- Modify: `backend/internal/domain/models.go:179-207`
- Modify: `backend/internal/store/interface.go:43-51`
- Modify: `backend/internal/store/memory.go:3314-3343`
- Modify: `backend/internal/app/app_test.go:1060-1140`

- [ ] **Step 1: 写入接口测试，覆盖一次请求只变更目标字段**

```go
updated := request(t, server, http.MethodPatch, "/api/v1/tasks/1/fields", map[string]any{
    "priority": "P1", "start_date": "2026-08-01", "due_date": "2026-08-02",
    "task_list_id": taskListID, "custom_fields": map[string]any{"risk": "高"},
}, aliceToken)
if updated.Code != http.StatusOK { t.Fatalf("fields update = %d: %s", updated.Code, updated.Body.String()) }
task := decodeObject(t, updated.Body.Bytes())["task"].(map[string]any)
if task["priority"] != "P1" || task["start_date"] != "2026-08-01" { t.Fatalf("updated task = %v", task) }
```

再断言：`task_list_id` 为新清单、`custom_fields.risk` 可见；第二次 GET 列表仍包含同样值；跨项目清单与开始日期晚于截止日期返回 400；无更新权限的用户返回 403。

- [ ] **Step 2: 运行测试确认路由尚未实现**

Run: `go test ./internal/app -run TestTaskFieldsUpdate -count=1`

Expected: FAIL，HTTP 状态为 404 或测试函数尚不存在。

- [ ] **Step 3: 加入可区分清空值的输入和任务字段**

```go
type UpdateTaskFieldsInput struct {
    Status       *string         `json:"status"`
    AssigneeID   *int64          `json:"assignee_id"`
    StartDate    *string         `json:"start_date"`
    DueDate      *string         `json:"due_date"`
    Priority     *string         `json:"priority"`
    TaskListID   *int64          `json:"task_list_id"`
    CustomFields *map[string]any `json:"custom_fields"`
}

// domain.Task
CustomFields map[string]any `json:"custom_fields"`
```

把 `UpdateTaskFields(taskID int64, input UpdateTaskFieldsInput, actor domain.User) (domain.Task, error)` 加入 `Store` 接口。输入中的空字符串用于清空日期；`nil` 表示该字段没有出现在请求中。

- [ ] **Step 4: 运行编译检查**

Run: `go test ./internal/store ./internal/app -run '^$'`

Expected: FAIL，只因接口的两个存储实现尚未定义 `UpdateTaskFields`。

### Task 2: 实现内存存储更新、验证与自定义字段 JSON 安全限制

**Files:**
- Modify: `backend/internal/store/memory.go:1030-1230`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: 实现内存更新前的验证辅助函数**

```go
func validateTaskCustomFields(values map[string]any) error {
    if len(values) > 100 { return errors.New("too many custom fields") }
    for key, value := range values {
        if len(strings.TrimSpace(key)) == 0 || len(key) > 128 { return errors.New("invalid custom field key") }
        if !validJSONScalarOrArray(value) { return errors.New("invalid custom field value") }
    }
    return nil
}
```

`validJSONScalarOrArray` 仅接受 `string`、`float64`、`bool`、`nil` 或由这些值组成的 `[]any`，并限制字符串长度为 4096；拒绝嵌套对象。日期用已有日期校验规则处理。更新前计算合并后的开始/截止日期，确保两者同时存在时顺序合法；`TaskListID != 0` 时查验清单项目归属；负责人调用现有项目成员检查；状态调用 `validTaskStatus` 与 `validateTaskTransition`。

- [ ] **Step 2: 实现 `MemoryStore.UpdateTaskFields`**

```go
func (store *MemoryStore) UpdateTaskFields(taskID int64, input UpdateTaskFieldsInput, actor domain.User) (domain.Task, error) {
    store.mu.Lock()
    defer store.mu.Unlock()
    task, ok := store.taskByIDLocked(taskID)
    if !ok { return domain.Task{}, ErrNotFound }
    if !store.canUpdateWorkItemLocked(actor, task.ProjectID, task.AssigneeID) { return domain.Task{}, ErrUnauthorized }
    // 验证合并后的值后，逐一应用非 nil 指针字段。
    // 记录与既有 status/assignee 更新相同的活动和通知。
    task.UpdatedBy, task.UpdatedAt = actor.ID, time.Now().UTC()
    store.tasks[task.ID] = task
    store.hydrateTaskFollowersLocked(&task)
    return task, nil
}
```

复制 `CustomFields` map 后写回，避免调用方修改返回数据时影响内存存储。状态和负责人变化沿用既有活动类型，其他字段记录一次 `updated` 活动。

- [ ] **Step 3: 运行接口测试**

Run: `go test ./internal/app -run TestTaskFieldsUpdate -count=1`

Expected: PASS。

### Task 3: 完成 MySQL 映射、迁移和同等字段更新

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql:461-474`
- Modify: `backend/internal/store/mysql_cli.go:21, 780-980, taskFromRow`
- Test: `backend/internal/store/mysql_cli_test.go`（若现有 MySQL 测试文件不存在，在 `backend/internal/store/mysql_cli_test.go` 新建纯函数测试）

- [ ] **Step 1: 为现有数据库加入幂等 JSON 列**

```sql
CALL add_column_if_missing('tasks', 'custom_fields', 'custom_fields JSON NULL AFTER task_list_id');
```

初始 `CREATE TABLE tasks` 同时包含 `custom_fields JSON NULL`，确保新库与升级库一致。

- [ ] **Step 2: 扩展任务选择和 JSON 编解码**

```go
const taskSelectColumns = "..., task_list_id, custom_fields, created_by, ..."

func taskCustomFieldsFromRow(raw string) map[string]any {
    values := map[string]any{}
    if strings.TrimSpace(raw) == "" || strings.EqualFold(raw, "null") { return values }
    if json.Unmarshal([]byte(raw), &values) != nil { return map[string]any{} }
    return values
}
```

将解析结果写入 `domain.Task.CustomFields`；创建任务写入空 JSON 对象或 SQL NULL。为 SQL 字符串增加 `json.Marshal` 后使用现有 `sqlString` 转义的辅助函数。

- [ ] **Step 3: 实现 `MySQLCLIStore.UpdateTaskFields`**

先读取任务并复用内存路径相同的权限、清单、成员和日期校验语义；构造仅含出现字段的 `SET` 子句。示例：

```go
sets = append(sets, "start_date = "+sqlNullableString(*input.StartDate))
sets = append(sets, "task_list_id = "+strconv.FormatInt(*input.TaskListID, 10))
sets = append(sets, "custom_fields = "+sqlString(mustJSON(input.CustomFields)))
sets = append(sets, "updated_by = "+strconv.FormatInt(actor.ID, 10))
err := store.execOnly("UPDATE tasks SET "+strings.Join(sets, ", ")+" WHERE id = "+strconv.FormatInt(taskID, 10))
```

若请求没有任一可编辑字段，返回 `invalid task fields update`。写完活动和负责人通知后以 `mustTask(taskID)` 返回新行。

- [ ] **Step 4: 执行后端全量测试和格式化**

Run: `gofmt -w internal/domain/models.go internal/store/interface.go internal/store/memory.go internal/store/mysql_cli.go internal/app/app.go internal/app/app_test.go && go test ./...`

Expected: PASS。

### Task 4: 添加路由和 HTTP 处理器

**Files:**
- Modify: `backend/internal/app/app.go:1930-2040`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: 在任务资源分派中识别 `fields`**

```go
if len(parts) == 3 && parts[1] == "tasks" && parts[2] == "fields" {
    app.taskFieldsUpdate(w, r, taskID)
    return
}
```

放在通用 task resource 的 404 分支之前，且仅允许 PATCH。

- [ ] **Step 2: 实现请求处理器**

```go
func (app *App) taskFieldsUpdate(w http.ResponseWriter, r *http.Request, taskID int64) {
    user, ok := app.currentUser(w, r); if !ok { return }
    if r.Method != http.MethodPatch { writeError(w, http.StatusMethodNotAllowed, "method not allowed"); return }
    var input store.UpdateTaskFieldsInput
    if err := decodeJSON(r, &input); err != nil { writeError(w, http.StatusBadRequest, "invalid json"); return }
    task, err := app.store.UpdateTaskFields(taskID, input, user)
    if err != nil { writeStoreError(w, err); return }
    writeJSON(w, http.StatusOK, map[string]any{"task": task})
}
```

- [ ] **Step 3: 运行接口测试**

Run: `go test ./internal/app -run 'TestTaskFieldsUpdate|TestTaskCanUpdateBasicFields' -count=1`

Expected: PASS。

### Task 5: 编写前端回归测试并实现统一单元格编辑状态

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js:1550-1900, 6680-6750, 8300-8450`

- [ ] **Step 1: 添加静态回归断言**

```js
assert.match(appSource, /let taskTableInlineEdit = null/);
assert.match(appSource, /data-task-inline-field/);
assert.match(appSource, /\/api\/v1\/tasks\/\$\{taskID\}\/fields/);
assert.match(styleSource, /\.task-table-inline-editable:hover/);
```

再断言只读字段集合包含 `task-id`、`creator`、`created-at`、`completed-at`、`updated-at`、`subtask-progress`，并且渲染器不会给这些键添加 `data-task-inline-field`。

- [ ] **Step 2: 运行测试确认新增断言失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，缺少行内编辑状态与字段标记。

- [ ] **Step 3: 增加字段元数据、渲染器和保存函数**

```js
let taskTableInlineEdit = null;
const taskTableInlineEditableKeys = new Set([
  "status", "assignee", "start-at", "due-at", "priority", "task-list",
]);

async function saveTaskTableInlineField(taskID, payload) {
  const result = await api(`/api/v1/tasks/${taskID}/fields`, { method: "PATCH", body: payload });
  replaceTaskInState(result.task);
  taskTableInlineEdit = null;
  renderTasks(state.tasks);
}
```

`registerAttachedTaskCustomFields` 为每个 `custom:*` 定义增加 `editable: true` 与字段类型/选项元数据；`renderTaskTableRow` 将可编辑单元格包装为 `<button class="task-table-inline-editable" data-task-inline-field="...">`，不可编辑单元格保留纯文本。编辑态按键返回：状态菜单、优先级菜单、清单菜单、人员搜索浮层、`input[type=date]` 或全单元格文本输入框。

- [ ] **Step 4: 添加事件委托与保存语义**

单击 `[data-task-inline-field]` 只设定 `taskTableInlineEdit` 并 `stopPropagation()`；菜单选择立即调用保存；文本在 Enter 和 document `pointerdown` 点击空白时保存，Escape 恢复原值；多选在浮层外点击时提交。点击 `.task-title-detail-hit` 及其他非编辑单元格仍走既有详情打开函数。

- [ ] **Step 5: 运行前端测试和语法检查**

Run: `node --check frontend/app.js && node --test frontend/tests/ui-design-system.test.mjs frontend/tests/login-tech-background.test.mjs`

Expected: PASS。

### Task 6: 完成视觉样式、缓存刷新和实际浏览器验证

**Files:**
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/index.html`

- [ ] **Step 1: 实现悬浮和编辑态样式**

```css
body.ui-a-theme #tasksView .task-table-inline-editable:hover {
  background: #eef3ff;
  border-radius: 3px;
}
body.ui-a-theme #tasksView .task-table-inline-editor {
  border: 1px solid #6696ff;
  border-radius: 0;
  background: #fff;
}
```

浮层使用高于表格的 `z-index`、白色背景、边框和阴影；负责人菜单显示头像、姓名和已选勾选；优先级使用紧急/高/中/低对应颜色。日期编辑器不遮挡当前行，窄屏时在视口内对齐。

- [ ] **Step 2: 更新资源 query 版本**

在 `frontend/index.html` 中同时更新 `app.js?v=` 和 `styles-ui-system.css?v=` 到同一新版本，例如 `20260731-task-table-inline-fields`，防止旧标签页继续加载旧脚本。

- [ ] **Step 3: 运行完整验证**

Run: `go test ./... && node --check frontend/app.js && node --test frontend/tests/ui-design-system.test.mjs frontend/tests/login-tech-background.test.mjs && git diff --check`

Expected: 所有测试 PASS，`git diff --check` 无错误。

- [ ] **Step 4: 浏览器手测**

登录任务中心，创建一条测试任务并依次编辑状态、负责人、开始/截止时间、优先级、所属清单、文本/日期/人员/单选/多选自定义字段。每次选择后确认单元格立即更新；文本分别用 Enter 和点击空白保存；刷新页面确认值仍存在；点击只读单元格与标题之外的普通单元格确认任务详情仍可打开。删除这条测试任务。

### Task 7: 交付前变更检查

**Files:**
- Verify: 上述所有文件

- [ ] **Step 1: 审阅只包含本功能的差异**

Run: `git diff -- backend/internal/domain/models.go backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/mysql_cli.go backend/internal/app/app.go backend/internal/app/app_test.go backend/migrations/001_initial_schema.sql frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs frontend/index.html`

Expected: 仅包含字段级保存、行内编辑、样式、测试与缓存版本更新；不暂存或覆盖工作区中无关的已有改动。

- [ ] **Step 2: 汇报验证证据**

在交付说明中列出实际执行的 Go、Node、浏览器验证结果，以及受影响的文件；若 MySQL 集成环境不可用，明确它未运行而不宣称覆盖该路径。
