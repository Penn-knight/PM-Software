# 移除默认任务清单实施计划

> **给实施者：** 必须使用 `test-driven-development` 执行本计划；先写会失败的测试，再做最小实现，最后完成整套验证。共享工作区不得执行暂存、提交、重置或清理操作。

**目标：** 彻底移除任务中心的“默认分组”。已有归属该分组的任务改为未归属清单（`task_list_id = 0`）；今后新建项目和新建任务都不再自动创建或选择任务清单。

**架构：** 用重复执行的 MySQL 初始化迁移清理既有默认分组并保留其任务，移除 MySQL 与内存存储中的默认清单创建逻辑。后端创建任务时允许 `task_list_id = 0`，但仍验证非零清单属于当前项目。前端将所属清单改为可选，并显式提供“未归属清单”选项，不再选中列表第一项。

**技术栈：** Go、MySQL、内存测试存储、原生 JavaScript、Node 内置测试运行器。

---

## 任务 1：先建立默认清单移除的回归测试

**文件：**
- 修改：`backend/internal/database/mysql_cli_test.go`
- 修改：`backend/internal/app/app_test.go`

**步骤 1：编写会失败的迁移契约测试**

将 `TestInitialSchemaUsesUnambiguousDefaultTaskListUpsert` 替换为测试：

- 初始化 SQL 不再含有 `INSERT INTO task_lists` 与 `默认分组` 的种子语句；
- SQL 含有按 `task_lists.name = '默认分组'` 将关联任务的 `task_list_id` 更新为 `0` 的清理语句；
- SQL 含有删除该默认分组的语句；
- 更新任务语句在删除清单语句之前。

**步骤 2：将应用级清单测试改成新语义**

在 `TestTaskListsAreProjectScopedAndUnique` 中：

- 断言项目初始 `task_lists` 为空；
- 创建“发布前检查”后用它测试重命名与同项目重名冲突；
- 创建 `task_list_id: 0` 的任务并断言返回 `task_list_id` 为 `0`；
- 保留跨项目清单不可用于创建任务的断言，但为另一个项目显式创建一个清单后再使用它。

在依赖初始默认清单的日期/清单测试中，先显式创建清单再获取其 ID，避免任何测试依赖隐式列表。

**步骤 3：运行测试，确认它们失败**

运行：`go test ./internal/database ./internal/app`（工作目录：`backend`）。

预期：失败原因应是仍有默认清单种子、项目初始列表不为空，或 `task_list_id=0` 被拒绝。

## 任务 2：实现数据迁移与后端无默认清单语义

**文件：**
- 修改：`backend/migrations/001_initial_schema.sql`
- 修改：`backend/internal/store/mysql_cli.go`
- 修改：`backend/internal/store/memory.go`
- 修改：`backend/internal/app/app_test.go`

**步骤 1：迁移已有默认分组并删除旧种子**

在 `001_initial_schema.sql` 的表结构和任务字段均已就绪后：

1. 增加 `UPDATE tasks INNER JOIN task_lists ...`，只匹配名称为“默认分组”的清单，并将其关联任务改为 `task_list_id = 0`；
2. 紧接着删除名称为“默认分组”的任务清单；
3. 删除旧的 `INSERT INTO task_lists ... SELECT ... '默认分组' ... ON DUPLICATE KEY UPDATE` 语句。

这样每次启动重复执行迁移时都幂等：旧部署会被清理，新部署不会重新生成该清单。

**步骤 2：移除新项目的默认清单创建**

- 从 `MySQLCLIStore.CreateProject` 删除 `CreateTaskList(... "默认分组" ...)` 调用；
- 从 `MemoryStore` 的初始化项目和 `CreateProject` 删除 `createDefaultTaskListLocked` 调用；
- 删除仅为默认选择服务的 `createDefaultTaskListLocked` 与 `defaultTaskListIDLocked` 私有辅助函数，确保无遗漏引用。

**步骤 3：允许任务无清单归属**

在 MySQL 与内存实现的 `CreateTask` 中：

- 当 `input.TaskListID == 0` 时直接保留为 `0`，不再查询首个清单或报“task_list_id is required”；
- 当 ID 非零时，仍验证该清单存在且属于当前项目；
- 保持现有的成员、关注人、日期和权限验证不变。

**步骤 4：运行后端测试**

运行：`go test ./...`（工作目录：`backend`）。

预期：全部通过；若失败，先修正失败测试或最小实现后重跑。

## 任务 3：让任务创建表单提供“未归属清单”

**文件：**
- 修改：`frontend/index.html`
- 修改：`frontend/app.js`
- 修改：`frontend/tests/ui-design-system.test.mjs`

**步骤 1：编写会失败的前端源代码契约测试**

在现有任务中心测试区域新增断言：

- `task_list_id` 下拉框不再带 `required`；
- `renderTaskListPickerOptions` 总是插入 `value=""`、文案为“未归属清单”的选项；
- `setTaskCreateDefaults` 不再从 `state.taskLists[0]` 自动选中第一个清单；
- 页面 CSS 与 JS 资源使用同一个新的缓存版本 `20260727-remove-default-task-list`。

**步骤 2：实现可选的所属清单**

- 从 `frontend/index.html` 的任务创建选择框移除 `required`；
- 在 `renderTaskListPickerOptions` 前置“未归属清单”选项，并保留当前选择（包括空字符串）；
- 在 `setTaskCreateDefaults` 中将 `task_list_id` 设为空字符串，而非选择任何列表；
- 保持提交时 `Number(form.get("task_list_id"))` 的 0 值传递，使后端收到未归属语义。

**步骤 3：同步刷新静态资源版本**

将 `frontend/index.html` 中 `styles-ui-system.css` 与 `app.js` 的查询版本一起改为 `20260727-remove-default-task-list`，并同步所有相关前端测试期望。

**步骤 4：运行前端测试**

运行：`node --test frontend/tests/*.test.mjs`（工作目录：项目根目录）。

预期：全部通过。

## 任务 4：端到端静态校验与交付前复核

**文件：**
- 复核：`backend/migrations/001_initial_schema.sql`
- 复核：`backend/internal/store/mysql_cli.go`
- 复核：`backend/internal/store/memory.go`
- 复核：`frontend/index.html`
- 复核：`frontend/app.js`

**步骤 1：运行最终验证**

依次运行：

1. `go test ./...`（`backend`）；
2. `node --test frontend/tests/*.test.mjs`（项目根目录）；
3. `node --check frontend/app.js`（项目根目录）；
4. `git diff --check`（项目根目录）。

**步骤 2：审查变更范围**

检查 `git diff --`，确认：

- 默认分组只在迁移清理中作为兼容目标出现，运行时不再创建；
- 原默认分组任务只改清单 ID，不删除任务；
- 非零的跨项目清单仍被后端拒绝；
- 不包含暂存、提交或其他与需求无关的修改。

**步骤 3：交付说明**

说明默认分组已移除，原任务已在后端迁移中转为未归属清单，新建任务可主动选择清单或保持未归属；刷新/重登后不会再生成默认分组。
