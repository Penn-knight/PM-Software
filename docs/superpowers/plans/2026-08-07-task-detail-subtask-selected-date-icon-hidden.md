# 子任务选定截止时间后隐藏日历图标 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 子任务选定截止时间并返回非编辑态后，只显示截止日期文字和负责人头像，同时保留编辑态的日期选择按钮。

**Architecture:** 保持现有子任务日期状态、保存接口和刷新流程不变，只收紧 `renderTaskDetailSubtaskComposer` 的非编辑态输出契约。使用现有 Node 静态契约测试先证明旧提醒图标仍被渲染，再移除对应节点及其孤立样式。

**Tech Stack:** Vanilla JavaScript、CSS、Node.js `node:test`

---

## 文件职责

- `frontend/tests/ui-design-system.test.mjs`：定义子任务紧凑行在非编辑态不包含提醒日历图标、编辑态仍包含日期选择按钮的回归契约。
- `frontend/app.js`：渲染任务详情抽屉中的子任务行；本次只修改非编辑态元信息模板。
- `frontend/styles-ui-system.css`：删除已移除 `task-detail-subtask-reminder` 节点的专用样式。

### Task 1: 为非编辑态图标隐藏行为建立失败测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:9954`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: 修改紧凑子任务行契约**

将现有同时要求日期和提醒图标的断言替换为以下两条断言：

```javascript
  assert.match(subtaskRenderer, /class="task-detail-subtask-row(?:\$\{isEditing\s*\?\s*" is-editing"\s*:\s*""\})?"[\s\S]*?class="task-detail-subtask-check task-detail-subtask-status-check"[\s\S]*?data-task-detail-subtask-status[\s\S]*?\$\{titleControl\}[\s\S]*?class="task-detail-subtask-due"/,
    "each existing subtask must use a compact checkbox, title, due-date, and assignee row");
  assert.doesNotMatch(subtaskRenderer, /class="task-detail-subtask-reminder"/,
    "a saved subtask due date must not render a redundant calendar icon");
```

保留 `task detail subtask edit exposes due date and assignee fields` 测试中的以下编辑态断言，不作修改：

```javascript
  assert.match(
    subtaskRenderer,
    /data-task-detail-subtask-edit-title[\s\S]*?class="task-detail-subtask-actions task-detail-subtask-edit-actions"[\s\S]*?data-task-detail-subtask-edit-due-date[\s\S]*?taskDetailIcon\("calendar"\)[\s\S]*?data-task-detail-subtask-edit-assignee[\s\S]*?taskDetailIcon\("person-plus"\)/,
  );
```

- [x] **Step 2: 运行聚焦测试并确认按预期失败**

Run:

```powershell
node --test --test-name-pattern="task detail subtask list uses the compact progress, row, and composer treatment" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，失败信息包含 `a saved subtask due date must not render a redundant calendar icon`，证明当前 `task-detail-subtask-reminder` 节点仍存在。

### Task 2: 移除非编辑态日历节点及孤立样式

**Files:**
- Modify: `frontend/app.js:9347`
- Modify: `frontend/styles-ui-system.css:1879-1893`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: 最小化修改非编辑态模板**

将非编辑态的日期片段从：

```javascript
`${dueDateLabel ? `<small class="task-detail-subtask-due">${escapeHTML(dueDateLabel)}</small><span class="task-detail-subtask-reminder" title="提醒" aria-label="提醒">${taskDetailIcon("calendar")}</span>` : ""}`
```

改为：

```javascript
`${dueDateLabel ? `<small class="task-detail-subtask-due">${escapeHTML(dueDateLabel)}</small>` : ""}`
```

不要修改编辑态的 `data-task-detail-subtask-edit-due-date` 按钮、日期选择面板或 `saveTaskDetailSubtaskEditField("due_date", ...)` 保存流程。

- [x] **Step 2: 删除失效的提醒图标样式**

从 `frontend/styles-ui-system.css` 删除以下规则：

```css
.task-detail-subtask-reminder {
  display: grid;
  width: 16px;
  height: 16px;
  color: #7A899B;
  place-items: center;
}

.task-detail-subtask-reminder svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
}
```

- [x] **Step 3: 运行聚焦测试并确认通过**

Run:

```powershell
node --test --test-name-pattern="task detail subtask list uses the compact progress, row, and composer treatment|task detail subtask edit exposes due date and assignee fields" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS，2 tests passed，0 failed。

- [x] **Step 4: 运行完整前端回归测试**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: PASS，0 failed。

- [x] **Step 5: 检查最终差异**

Run:

```powershell
git diff --check
git diff -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: `git diff --check` 无输出；差异只包含测试契约、非编辑态日历节点和对应 CSS 的删除，不包含编辑态日期按钮或保存逻辑的变化。

- [x] **Step 6: 评估实现提交并安全保留工作区改动**

`frontend/app.js` 在本任务开始前就是未跟踪文件，无法只暂存本次单行修改。为避免把该文件中的既有工作整体纳入提交，本次不自动提交实现，保留工作区改动供项目现有版本控制流程处理。
