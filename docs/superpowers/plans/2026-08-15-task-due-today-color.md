# Task Due Today Color Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 仅在任务截止日期等于本地当天时将详情中的日期文字标红。

**Architecture:** 使用一个可注入当前时间的纯函数判断本地日期；渲染器只追加语义类，CSS 依据该类着色。保持日期数据、保存和提醒链路不变。

**Tech Stack:** 原生 JavaScript、CSS、Node.js `node:test`

---

### Task 1: 锁定当天颜色语义

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/index.html`

- [x] **Step 1: 写失败测试**

新增可执行测试，固定 `new Date(2026, 7, 15, 12, 0, 0)`，断言 `2026-08-15` 和带该日期的时间戳返回 `true`，`2026-08-14`、`2026-08-16`、空值返回 `false`；同时断言截止日期渲染使用 `is-due-today`，自定义日期不使用该类，CSS 基础色非红且条件类为红色。

- [x] **Step 2: 运行测试确认 RED**

Run: `node --test --test-name-pattern="task detail due date turns red only today" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，原因是当天判断函数和 `is-due-today` 尚不存在。

- [x] **Step 3: 写最小实现**

在 `frontend/app.js` 增加：

```js
function taskDueDateIsToday(dueDate, now = new Date()) {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return String(dueDate || "").slice(0, 10) === today;
}
```

截止日期按钮按结果追加 `is-due-today`；基础 CSS 使用普通字段颜色，仅 `.is-due-today` 使用红色。

- [x] **Step 4: 运行 GREEN 和完整验证**

Run: `node --test --test-name-pattern="task detail due date turns red only today" frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

Run: `node --check frontend/app.js`

Expected: exit 0。

Run: `node --test --test-reporter=dot frontend/tests/ui-design-system.test.mjs`

Expected: exit 0。

- [x] **Step 5: 更新缓存版本但不提交**

将 `frontend/index.html` 和 `frontend/app.js` 的本地入口 token 统一更新，并同步测试断言。按用户要求不执行 `git add` 或 `git commit`。

### Task 2: 截止日期内联铃铛

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js:11076-11081`
- Modify: `frontend/styles-ui-system.css:1616-1645`
- Modify: `frontend/index.html`

- [x] **Step 1: 写失败测试**

新增 `task detail deadline bell follows the date color` 测试，断言 `renderTaskDetailDeadlineRow` 仅在 `task.due_date` 存在时输出 `task-detail-deadline-bell` 和铃铛 SVG；自定义日期渲染不输出该类；CSS 设为 14px、4px 左间距并使用 `currentColor`。

- [x] **Step 2: 运行测试确认 RED**

Run: `node --test --test-name-pattern="task detail deadline bell follows the date color" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，原因是当前截止日期按钮没有 `task-detail-deadline-bell`。

- [x] **Step 3: 写最小实现**

在 `renderTaskDetailDeadlineRow` 内构造：

```js
const bell = task.due_date
  ? '<span class="task-detail-deadline-bell" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M4.75 11.75h6.5l-1-1.45V7a2.25 2.25 0 1 0-4.5 0v3.3zM6.5 13.1c.3.5.8.75 1.5.75s1.2-.25 1.5-.75"/></svg></span>'
  : "";
```

将 `${bell}` 放在截止文字后；CSS 使用 `color: currentColor`，让父按钮的普通色和 `is-due-today` 红色同时作用于铃铛。

- [x] **Step 4: 运行 GREEN 和完整验证**

Run: `node --test --test-name-pattern="task detail deadline bell follows the date color" frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

Run: `node --check frontend/app.js`

Expected: exit 0。

Run: `node --test --test-reporter=dot frontend/tests/ui-design-system.test.mjs`

Expected: exit 0。

- [x] **Step 5: 更新缓存版本但不提交**

将入口资源 token 统一更新为本次铃铛版本并同步测试断言。按用户要求不执行 `git add` 或 `git commit`。
