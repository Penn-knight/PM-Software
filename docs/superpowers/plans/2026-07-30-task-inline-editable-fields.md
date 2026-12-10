# 任务快速创建可编辑字段 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让新建任务行支持状态、负责人和日期输入，并将用户选定状态持久化。

**Architecture:** `taskQuickCreateDraft` 增加 `status` 字段，前端依据可见字段键渲染状态下拉和可回显日期按钮。创建接口和两个存储实现接收、校验、保存状态，以单次 POST 完成创建。

**Tech Stack:** 原生 JavaScript、CSS、Go、Node.js 内置测试运行器、Go testing。

---

### Task 1: 写前端与后端失败测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `backend/internal/app/app_test.go:960-1040`

- [ ] **Step 1: 前端测试期望状态、日期和对齐**

```js
assert.match(quickCreateFieldRenderer, /fieldKey === "status"[\s\S]*?data-task-quick-create-field="status"/);
assert.match(quickCreateFieldRenderer, /selectedDate[\s\S]*?task-quick-create-date-label/);
assert.match(quickCreateSubmitter, /status:\s*taskQuickCreateDraft\.status/);
```

- [ ] **Step 2: 后端测试期望状态持久化**

```go
created := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "状态任务", "status": "in_progress"}, aliceToken)
if created["task"].(map[string]any)["status"] != "in_progress" { t.Fatalf("status was not persisted") }
```

- [ ] **Step 3: 运行失败测试**

Run: `node --test --test-name-pattern='editable fields' frontend/tests/ui-design-system.test.mjs; go test ./internal/app -run TestTaskCreationPersistsDatesListAndFollowers`

Expected: FAIL，因为新建行尚未渲染状态、日期文字，创建输入尚无 `Status` 字段。

### Task 2: 实现前端可编辑字段

**Files:**
- Modify: `frontend/app.js:1765-1840,950-1000,4435-4545`
- Modify: `frontend/styles-ui-system.css:4094-4240`

- [ ] **Step 1: 状态加入定义和草稿，并处理状态选择**

```js
status: { label: "状态", value: (task) => label(task.status) },
if (fieldName === "status") taskQuickCreateDraft.status = field.value;
```

- [ ] **Step 2: 渲染状态下拉和已选日期文本**

```js
if (fieldKey === "status") return `<select data-task-quick-create-field="status">...</select>`;
const dateLabel = selectedDate ? `<span class="task-quick-create-date-label">${escapeHTML(selectedDate)}</span>` : "";
```

- [ ] **Step 3: 使负责人、状态、日期字段左对齐并提交状态**

```css
.task-quick-create-assignee-cell,
.task-quick-create-status-cell,
.task-quick-create-date-cell { text-align: left; }
```

```js
body: { title, status: taskQuickCreateDraft.status, assignee_id: Number(taskQuickCreateDraft.assigneeID) }
```

### Task 3: 持久化创建状态

**Files:**
- Modify: `backend/internal/store/memory.go:1050-1110,3279-3295`
- Modify: `backend/internal/store/mysql_cli.go:804-850`

- [ ] **Step 1: 给创建输入增加状态并校验**

```go
Status string `json:"status"`
status := strings.TrimSpace(input.Status)
if status == "" { status = domain.TaskStatusTodo }
if !validTaskStatus(status) { return domain.Task{}, errors.New("invalid task status") }
```

- [ ] **Step 2: 将校验后状态写入内存和 MySQL 任务记录**

```go
Status: status,
// MySQL INSERT uses sqlString(status) in its status value.
```

### Task 4: 验证

**Files:**
- Test: `frontend/tests/ui-design-system.test.mjs`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: 运行定向测试**

Run: `node --test --test-name-pattern='editable fields' frontend/tests/ui-design-system.test.mjs; go test ./internal/app -run TestTaskCreationPersistsDatesListAndFollowers`

Expected: PASS。

- [ ] **Step 2: 运行全量验证**

Run: `node --test frontend/tests/*.test.mjs; go test ./...; node --check frontend/app.js`

Expected: 全部通过。
