# 任务中心底部横向滚动条 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务中心的横向滚动条固定在任务内容区底部，并且仅在任务区域悬浮、聚焦或滚动时显示。

**Architecture:** 继续使用 `.table-wrap` 的原生横向滚动，不创建第二条同步滚动条。任务中心激活时将任务列表面板和滚动容器布置为纵向 flex 区域，使滚动容器占用标题栏以下的可用高度；使用任务中心专属 CSS 隐藏和显示原生滚动条。

**Tech Stack:** 原生 HTML、CSS、JavaScript；Node 内置测试运行器。

---

### Task 1: 任务中心滚动容器的回归测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入失败测试**

在全局列宽测试之后新增测试，读取 `styles-ui-system.css` 并断言任务中心规则：

```js
test("task center keeps its native horizontal scrollbar at the bottom and reveals it on hover", () => {
  const taskPanelStyles = declarationsForExactSelector(
    uncommentedSystemCss,
    'body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .data-panel',
  );
  const taskTableStyles = declarationsForExactSelector(
    uncommentedSystemCss,
    'body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .table-wrap',
  );

  assert.match(taskPanelStyles, /display:\s*flex/);
  assert.match(taskTableStyles, /flex:\s*1\s+1\s+auto/);
  assert.match(taskTableStyles, /overflow-x:\s*auto/);
  assert.match(uncommentedSystemCss, /\[data-active-view="tasks"\][\s\S]*?\.table-wrap:hover::-[\w-]*scrollbar-thumb/);
});
```

- [ ] **Step 2: 运行测试确认失败**

运行：

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

预期：新测试失败，因为任务中心目前没有底部填充容器或悬浮滚动条规则。

### Task 2: 任务中心的底部原生滚动条样式

**Files:**
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 实现最小的任务中心专属布局规则**

在任务中心平铺列表规则旁添加：

```css
body.ui-a-theme:not(.is-login)[data-active-view="tasks"] #tasksView.active,
body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .tab-panel[data-tab-panel="task-list"].active,
body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .tab-panel[data-tab-panel="task-list"].active .data-panel {
  min-height: 0;
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] #tasksView.active,
body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .tab-panel[data-tab-panel="task-list"].active,
body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .tab-panel[data-tab-panel="task-list"].active .data-panel {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
}

body.ui-a-theme:not(.is-login)[data-active-view="tasks"] .table-wrap {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: auto;
  overflow-y: auto;
  scrollbar-color: transparent transparent;
}
```

并为 Chromium 和 Firefox 添加任务区域 `.table-wrap:hover`、`.table-wrap:focus-within`、`.table-wrap.is-scrolling` 的滑块显示规则；默认滑块透明，触发后使用现有浅蓝灰轨道与可见滑块。

- [ ] **Step 2: 运行测试确认通过**

运行：

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

预期：0 个失败，包含新加入的任务中心滚动条测试。

### Task 3: 发布资源验证

**Files:**
- Modify: `frontend/index.html`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 更新前端资源版本号**

将 `frontend/index.html` 中 `styles-ui-system.css` 与 `app.js` 的查询版本统一改为本次滚动条标识，避免浏览器沿用旧 CSS/JS。

- [ ] **Step 2: 执行完整验证**

运行：

```powershell
node --check frontend/app.js
node --test frontend/tests/ui-design-system.test.mjs
Invoke-WebRequest -UseBasicParsing http://localhost:8080/
```

预期：语法检查与前端测试成功，页面请求返回 HTTP 200，并包含新的资源版本号。

## 自检

- 规范中的“仅任务中心”“底部”“悬浮显示”“保持原生拖动”分别由 Task 2 和 Task 3 覆盖。
- 没有占位符或未定义的实现步骤。
- 不创建或提交 Git 提交，遵从当前工作区直接修改的既有要求。
