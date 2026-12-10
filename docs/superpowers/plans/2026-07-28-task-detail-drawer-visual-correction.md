# 任务详情侧滑面板视觉修正 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 去除任务详情打开时的深色遮罩，并将字段从标签/数值表格改为参考图的信息流布局。

**Architecture:** 保留现有 `openTaskDetailDrawer` 的异步加载、关闭、焦点管理和只读约束，只替换其渲染标记与相应 CSS。保留不可见但可点击关闭的背景元素，改为透明命中层，避免遮罩压暗任务中心内容。

**Tech Stack:** 原生 JavaScript、HTML、CSS、Node.js 内置测试运行器。

**Workspace note:** 当前共享工作区禁止未获授权的 Git 提交、合并或推送；本计划不包含 Git 写操作。

---

### Task 1: 固化视觉回归契约

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:6723-6990`

- [ ] **Step 1: 写入失败测试**

在现有 `task center task detail drawer opens only from the title...` 测试末尾加入：

```js
assert.match(
  taskDetailContentSource,
  /task-detail-summary|task-detail-meta-row|task-detail-description/,
  "drawer content must use the approved information-flow layout",
);
assert.doesNotMatch(
  uncommentedSystemCss,
  /\.task-detail-backdrop\s*\{[\s\S]{0,220}background\s*:\s*rgba\([^;]+\.42/i,
  "drawer backdrop must not darken the task-center workspace",
);
assert.match(
  uncommentedSystemCss,
  /\.task-detail-backdrop\s*\{[\s\S]{0,220}background\s*:\s*transparent/i,
  "drawer backdrop must remain a transparent close target",
);
```

- [ ] **Step 2: 运行测试，确认失败**

运行：`node --test frontend/tests/ui-design-system.test.mjs`

预期：任务详情测试因缺少信息流类名且仍存在深色 `rgba(..., .42)` 遮罩而失败。

### Task 2: 渲染参考图的信息流详情

**Files:**
- Modify: `frontend/app.js:7382-7446`
- Test: `frontend/tests/ui-design-system.test.mjs:6723-6990`

- [ ] **Step 1: 最小化替换详情标记**

将 `openTaskDetailDrawer` 中的 `fields`/`<dl class="task-detail-fields">` 输出替换为下列结构。现有 `taskDetailValue`、`taskDetailUserName`、`formatTaskDate`、`formatDateTime` 与 `escapeHTML` 保持使用：

```js
const assignee = taskDetailUserName(task.assignee_id);
const taskListName = taskDetailValue(taskList?.name);
const startDate = task.start_date ? formatTaskDate(task.start_date) : "未设置";
const dueDate = task.due_date ? formatTaskDate(task.due_date) : "未设置";
const createdAt = task.created_at ? formatDateTime(task.created_at) : "未设置";

taskDetailDrawerBody.innerHTML = `
  <section class="task-detail-summary" aria-label="任务概要">
    <span class="task-detail-status">${escapeHTML(taskDetailValue(task.status ? label(task.status) : "未设置"))}</span>
    <h3>${escapeHTML(taskDetailValue(task.title))}</h3>
  </section>
  <div class="task-detail-meta-list">
    <p class="task-detail-meta-row"><span aria-hidden="true">♙</span><strong>${escapeHTML(assignee)}</strong><span class="task-detail-separator">·</span><span>${escapeHTML(taskListName)}</span></p>
    <p class="task-detail-meta-row"><span aria-hidden="true">▣</span><span>开始时间 ${escapeHTML(startDate)}</span><span class="task-detail-date-gap">截止时间 ${escapeHTML(dueDate)}</span></p>
    <p class="task-detail-meta-row"><span aria-hidden="true">!</span><span>优先级 ${escapeHTML(taskDetailValue(task.priority))}</span></p>
  </div>
  <section class="task-detail-audit">
    <p class="task-detail-meta-row"><span aria-hidden="true">◷</span><span>创建人 ${escapeHTML(taskDetailUserName(task.created_by))} · ${escapeHTML(createdAt)}</span></p>
  </section>
  <section class="task-detail-description" aria-label="描述">
    <span aria-hidden="true">☰</span><p>${escapeHTML(taskDetailValue(task.description))}</p>
  </section>
`;
```

- [ ] **Step 2: 运行目标测试，确认通过**

运行：`node --test frontend/tests/ui-design-system.test.mjs`

预期：详情抽屉测试通过，标题触发、最新请求优先和只读约束仍通过。

### Task 3: 将背景层变为透明并补齐信息流样式

**Files:**
- Modify: `frontend/styles-ui-system.css:416-576`
- Modify: `frontend/index.html:10,2791-2806`
- Test: `frontend/tests/ui-design-system.test.mjs:6723-6990`

- [ ] **Step 1: 透明化背景层并替换字段样式**

在 `.task-detail-backdrop` 中将深色背景替换为透明，保留固定定位与 `z-index`：

```css
.task-detail-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: transparent;
  opacity: 0;
  transition: opacity .2s ease;
}
```

删除 `.task-detail-fields`、`.task-detail-field`、`.task-detail-field-label`、`.task-detail-field-value` 的表格布局；增加 `.task-detail-summary`、`.task-detail-status`、`.task-detail-meta-list`、`.task-detail-meta-row`、`.task-detail-audit`、`.task-detail-description` 的信息流样式。抽屉宽度保持 `min(480px, 100vw)`，白色背景与右侧阴影保持不变。

- [ ] **Step 2: 更新统一缓存版本**

将 `frontend/index.html` 中 `/styles-ui-system.css?v=...` 与 `/app.js?v=...` 同时更新为相同的新版本，例如 `20260728-task-detail-visual`。

- [ ] **Step 3: 运行全部验证**

运行：`node --test frontend/tests/*.test.mjs; node --check frontend/app.js; git diff --check`

预期：全部测试通过；语法检查与差异检查退出码均为 0。
