# 任务中心工具栏间距增大 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 增大任务中心列表工具栏各工具项之间的间距，同时保持新建任务按钮与其他页面的现有布局不变。

**Architecture:** 该变更仅调整 `frontend/styles-ui-system.css` 中任务中心专属的 `.task-list-toolbar`。现有 UI 样式测试将从 20px 更新为 28px，确保该作用域与 `.task-list-actions` 的 8px 按钮间距仍然独立。

**Tech Stack:** 静态 HTML、CSS、Node.js 内置测试运行器。

---

### Task 1: 更新并验证任务中心工具栏间距

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:769`
- Modify: `frontend/styles-ui-system.css:2440-2446`

- [ ] **Step 1: 写入失败的样式断言**

将现有工具栏断言改为期望 `28px`，保留按钮间距断言：

```js
assert.match(
  uncommentedSystemCss,
  /\.task-list-toolbar\s*\{[\s\S]*?gap:\s*28px;/,
  "task center toolbar items must use the approved wider spacing",
);
assert.match(
  uncommentedSystemCss,
  /\.task-list-actions\s*\{[\s\S]*?gap:\s*8px;/,
  "the toolbar-to-create-button spacing must remain independent",
);
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 仅工具栏间距断言失败，因为生产样式仍为 `gap: 20px`。

- [ ] **Step 3: 最小化修改生产样式**

在任务中心专属选择器中调整唯一的间距值：

```css
body.ui-a-theme .task-list-toolbar {
  display: inline-flex;
  align-items: center;
  gap: 28px;
  min-width: 0;
}
```

- [ ] **Step 4: 运行完整前端验证**

Run: `node --test frontend/tests/ui-design-system.test.mjs; node --check frontend/app.js; git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: UI 测试全部通过，JavaScript 语法检查与变更空白检查退出码均为 0。

- [ ] **Step 5: 核对影响范围**

Run: `rg -n -C 3 "task-list-toolbar|task-list-actions" frontend/styles-ui-system.css`

Expected: `.task-list-toolbar` 为 `gap: 28px`，`.task-list-actions` 保持 `gap: 8px`，没有修改缺陷列表选择器。
