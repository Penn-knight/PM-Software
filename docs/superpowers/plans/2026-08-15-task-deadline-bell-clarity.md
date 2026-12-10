# Task Deadline Bell Clarity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将任务截止日期铃铛调整为清晰的 18px 线性图标，并让主任务和子任务遵循相同的显示及到期当天变红规则。

**Architecture:** 在现有原生 JavaScript 渲染器中复用一个截止日期铃铛 HTML helper。主任务和子任务分别组合已有日期按钮与该 helper，颜色继续由 `currentColor` 和本地当天判断控制，不修改日期保存及提醒链路。

**Tech Stack:** 原生 JavaScript、CSS、Node.js `node:test`

---

### Task 1: 锁定统一铃铛合同

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: 写失败测试**

在现有截止日期铃铛测试中增加断言：CSS 尺寸必须为 `18px`；`renderTaskDetailSubtaskComposer` 必须在已有子任务截止日期后输出 `task-detail-deadline-bell`，且使用 `taskDueDateIsToday` 控制 `is-due-today`。

- [x] **Step 2: 运行测试确认 RED**

Run: `node --test --test-name-pattern="task detail deadline bell" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为当前主任务铃铛仍为 14px，子任务截止日期尚未渲染铃铛和当天语义类。

### Task 2: 实现主任务与子任务统一展示

**Files:**
- Modify: `frontend/app.js:11070-11440`
- Modify: `frontend/styles-ui-system.css:1647-1665`

- [x] **Step 1: 写最小实现**

增加返回统一铃铛 SVG 的 `taskDeadlineBellHTML()` helper；主任务与子任务均复用该 helper。子任务日期按钮在有日期时追加铃铛，并在 `taskDueDateIsToday(dueDate)` 为真时追加 `is-due-today`。

- [x] **Step 2: 将铃铛调整为 18px**

将 `.task-detail-deadline-bell` 及其 SVG 的宽高、固定尺寸统一为 `18px`，保留 `fill: none`、`stroke: currentColor`、圆角端点和连接。

- [x] **Step 3: 运行测试确认 GREEN**

Run: `node --test --test-name-pattern="task detail deadline bell" frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

### Task 3: 缓存与完整验证

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: 更新前端入口缓存标记**

将本地 CSS、主入口脚本和模块 import 的 `v=` 标记统一更新为 `20260815-task-deadline-bell-clarity-v1`，同步测试断言。

- [x] **Step 2: 运行完整验证**

Run: `node --check frontend/app.js`

Expected: exit 0。

Run: `node --test --test-reporter=dot frontend/tests/ui-design-system.test.mjs`

Expected: exit 0。

- [x] **Step 3: 检查工作区格式**

Run: `git diff --check -- frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs docs/superpowers/specs/2026-08-15-task-deadline-bell-clarity-design.md docs/superpowers/plans/2026-08-15-task-deadline-bell-clarity.md`

Expected: 无空白错误。按用户要求不执行 `git add` 或 `git commit`。

### Task 4: 加宽铃铛轮廓

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js:11076-11078`
- Modify: `frontend/index.html`

- [x] **Step 1: 写失败测试并确认 RED**

在共享铃铛测试中断言主体横向路径由 `x=4.25` 延伸至 `x=13.75`，圆顶使用 `3.15` 半径；运行聚焦测试，预期旧窄路径失败。

- [x] **Step 2: 写最小实现**

只调整 `taskDeadlineBellHTML()` 的 SVG 路径，不改变 18px 占位、描边粗细、颜色和主任务/子任务复用关系。

- [x] **Step 3: 更新缓存并完整验证**

将入口缓存标记更新到 `20260815-task-deadline-bell-clarity-v2`，运行聚焦测试、语法检查、完整 UI 套件和 `git diff --check`。不提交代码。
