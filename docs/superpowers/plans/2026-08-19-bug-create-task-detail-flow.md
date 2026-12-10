# 新建缺陷无框信息流 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让新建缺陷弹窗的正文和基础信息呈现任务中心任务详情式的无框信息流，而不改变任何表单行为。

**Architecture:** 仅修改新建缺陷专用 CSS 覆盖层和对应的 CSS 合同测试。保留现有表单 DOM、两栏网格、字段控件、富文本实例和事件监听；视觉改变限定于边框、背景和焦点表现。

**Tech Stack:** 原生 HTML、CSS、Node.js `node:test`。

---

### Task 1: 锁定无框创建表单视觉合同

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入失败的 CSS 合同测试**

```js
test("defect create form uses the task-detail borderless information flow", () => {
  assert.match(systemCss, /\.defect-create-split-form\s*\{[^}]*border:\s*0/);
  assert.match(systemCss, /\.bug-create-side-panel\s*\{[^}]*border-left:\s*0/);
  assert.match(systemCss, /\.bug-create-side-panel\s+:is\(select, input\)\s*\{[^}]*border:\s*0[^}]*background:\s*transparent/);
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `node --test --test-name-pattern "task-detail borderless information flow" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为创建表单仍有两栏边界和右侧输入控件描边。

### Task 2: 以最小 CSS 覆盖去除框感

**Files:**
- Modify: `frontend/styles-ui-system.css:7227-7465`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 增加创建弹窗专用无框样式**

```css
body.ui-a-theme .defect-create-split-form,
body.ui-a-theme .bug-create-side-panel {
  border: 0;
}

body.ui-a-theme .bug-create-side-panel :is(select, input) {
  border: 0;
  background: transparent;
}
```

- [ ] **Step 2: 保留键盘焦点可见性**

```css
body.ui-a-theme .bug-create-side-panel :is(select, input):focus-visible {
  outline: 2px solid #6696ff;
  outline-offset: 2px;
}
```

- [ ] **Step 3: 运行聚焦测试并确认通过**

Run: `node --test --test-name-pattern "task-detail borderless information flow" frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

### Task 3: 刷新静态资源版本并回归验证

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/*.test.mjs`

- [ ] **Step 1: 先将缓存合同的 expectedVersion 改为新 token 并确认失败**

Run: `node --test --test-name-pattern "cache contract" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，实际入口仍使用旧 token。

- [ ] **Step 2: 对五个本地 CSS、app 入口和三个 app 静态模块 import 使用同一新 token**

```text
frontend/index.html: 5 个本地 stylesheet href 与 /app.js src
frontend/app.js: global-date-panel.js、date-reminder-toasts.js、bug-rich-text.js import
frontend/tests/ui-design-system.test.mjs: 所有缓存合同 fixture
```

- [ ] **Step 3: 运行完整验证**

Run: `node --test frontend/tests/*.test.mjs`

Expected: PASS。

Run: `node --check frontend/app.js; node --check frontend/bug-rich-text.js`

Expected: exit 0。

- [ ] **Step 4: 保留工作区未暂存状态**

不执行 `git add`、`git commit`、`git reset`、`git checkout` 或 `git clean`；工作区包含用户既有改动。
