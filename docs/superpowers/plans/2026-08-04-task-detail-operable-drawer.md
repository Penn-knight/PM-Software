# 可操作任务详情抽屉 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将任务详情改为图 2 的可操作右侧抽屉，并持久化评论、附件、关注人和子任务。

**Architecture:** 现有详情抽屉继续由 `openTaskDetailDrawer` 渲染，新增抽屉专用事件委托和局部刷新方法。子任务使用任务表的 `parent_task_id` 自关联；详情接口返回直接子任务。评论与附件继续调用既有接口，字段编辑复用并扩展 `/fields` 的部分更新能力。

**Tech Stack:** Vanilla JavaScript、CSS、Go 标准库 HTTP、MemoryStore、MySQL CLI store、MySQL migration、Node test、Go test。

---

### Task 1: 建立子任务数据模型与详情接口

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Modify: `backend/internal/domain/models.go`
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/app/app.go`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: 写失败的详情接口测试**

在 `TestTaskDetail` 附近新增测试：创建父任务、创建带 `parent_task_id` 的子任务，再请求 `GET /api/v1/tasks/:parentID`，断言响应中的 `subtasks` 只含该子任务。再以其他项目任务作为父任务创建任务，断言返回 `400`。

- [ ] **Step 2: 运行测试确认失败**

Run: `go test ./internal/app -run TestTaskDetailReturnsDirectSubtasksAndRejectsCrossProjectParent -count=1`

Expected: FAIL，因为创建输入和详情响应尚未支持 `parent_task_id` / `subtasks`。

- [ ] **Step 3: 实现任务父子关系**

在 `Task` 与 `CreateTaskInput` 增加 `ParentTaskID int64`；迁移中为 `tasks` 表新增 `parent_task_id BIGINT NOT NULL DEFAULT 0` 和索引。MemoryStore 创建时验证父任务存在、未删除且项目相同；MySQL CLI 创建时执行相同验证并写入列。`taskFromRow`、查询列和插入 SQL 包含该字段。`taskDetail` 从同项目任务中筛选 `ParentTaskID == taskID` 后输出 `subtasks`。

- [ ] **Step 4: 运行测试确认通过**

Run: `go test ./internal/app -run TestTaskDetailReturnsDirectSubtasksAndRejectsCrossProjectParent -count=1`

Expected: PASS。

### Task 2: 支持详情抽屉的描述与关注人局部保存

**Files:**
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: 写失败的字段更新测试**

新增接口测试，对一个已有任务调用 `PATCH /api/v1/tasks/:id/fields` 并提交 `description` 和 `follower_ids`。断言响应的描述和关注人 ID 与提交值一致，随后详情接口返回相同关注人。

- [ ] **Step 2: 运行测试确认失败**

Run: `go test ./internal/app -run TestTaskFieldsUpdatePersistsDescriptionAndFollowers -count=1`

Expected: FAIL，因为 `UpdateTaskFieldsInput` 尚不接受描述和关注人。

- [ ] **Step 3: 扩展部分更新**

在 `UpdateTaskFieldsInput` 增加 `Description *string` 与 `FollowerIDs *[]int64`。MemoryStore 与 MySQL CLI 将描述更新为传入值；关注人使用去重后的成员 ID 全量替换 `task_followers`，并保留项目成员授权检查。无字段输入判断包含这两个新字段。

- [ ] **Step 4: 运行测试确认通过**

Run: `go test ./internal/app -run TestTaskFieldsUpdatePersistsDescriptionAndFollowers -count=1`

Expected: PASS。

### Task 3: 渲染可操作的图 2 详情抽屉

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写失败的前端详情抽屉测试**

新增 `task detail drawer renders the operational reference layout` 测试，断言：顶部存在状态、关注、分享、复制、更多、关闭操作；内容有负责人、默认分组、截止时间、任务清单、描述、子任务、附件、评论和关注人区；评论调用 `/comments`，附件使用 `FormData` 调用 `/attachments`，子任务调用项目任务创建接口并包含 `parent_task_id`。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test --test-name-pattern='task detail drawer renders the operational reference layout' frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为当前抽屉为只读摘要。

- [ ] **Step 3: 实现抽屉渲染与操作**

将抽屉头改为状态标签和五个图标按钮。`openTaskDetailDrawer` 接收完整详情对象并渲染任务属性、评论、附件、子任务和关注人。默认分组固定显示“默认分组”。使用事件委托实现：标题失焦/Enter 保存、负责人和清单选择、日期选择、描述保存、关注人多选保存、评论提交、附件文件上传、创建子任务、子任务状态完成切换、分享、复制和更多菜单。每个成功响应同步 `state.tasks` 与 `state.taskDetail` 后重新渲染抽屉。

- [ ] **Step 4: 实现参考视觉样式**

将抽屉宽度设为 `min(600px, 100vw)`，顶部为 68px；正文留出底部评论栏空间。添加属性行、头像叠放、评论时间线、子任务和附件列表、固定评论编辑器、关注人栏及移动端全宽规则。图标按钮保留 `focus-visible` 可见焦点。

- [ ] **Step 5: 运行前端测试确认通过**

Run: `node --test --test-name-pattern='task detail drawer renders the operational reference layout' frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

### Task 4: 集成刷新与全量验证

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: 写失败的缓存版本断言**

将相关前端测试期望的 `styles-ui-system.css` 和 `app.js` 查询版本改为 `20260804-task-detail-operable-drawer`。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test --test-name-pattern='task detail drawer renders the operational reference layout' frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为 HTML 仍引用旧前端资源版本。

- [ ] **Step 3: 更新资源版本并执行完整验证**

在 `index.html` 的样式和脚本 URL 使用 `20260804-task-detail-operable-drawer`。运行：

```powershell
node --check frontend/app.js
node --test --test-reporter=dot frontend/tests/ui-design-system.test.mjs
Set-Location backend
go test ./...
```

Expected: Node 语法检查通过；前端测试全绿；Go 测试全绿。
