# 任务中心右侧任务详情抽屉 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 点击任务中心的任务标题后，打开可关闭的右侧只读任务详情抽屉。

**Architecture:** 保留已有的 `loadWorkItemDetail("task", id)` 请求和 `state.taskDetail` 详情缓存。为任务标题增加专用按钮和抽屉状态；详情加载成功后以现有数据渲染抽屉，并用新的局部样式完成右侧滑入、遮罩、窄屏和键盘关闭行为。

**Tech Stack:** 原生 HTML、CSS、JavaScript、Node 内置测试运行器。

---

### Task 1: 锁定标题触发与抽屉的前端契约

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入失败测试**

在“task center renders…”测试附近添加抽屉测试，断言：

```js
assert.match(appJs, /function renderTaskTableRow[\s\S]*?data-task-detail-trigger[\s\S]*?data-task-id/);
assert.match(appJs, /data-task-detail-trigger[\s\S]*?loadWorkItemDetail\("task", Number\(trigger\.dataset\.taskId\)\)/);
assert.match(indexHtml, /id="taskDetailDrawer"[\s\S]*?role="dialog"[\s\S]*?aria-modal="true"/);
assert.match(indexHtml, /id="taskDetailBackdrop"/);
```

- [ ] **Step 2: 运行失败测试**

运行：`node --test --test-name-pattern "task center task detail drawer" frontend/tests/ui-design-system.test.mjs`

预期：失败，提示缺少标题触发器和详情抽屉结构。

- [ ] **Step 3: 扩展失败测试覆盖关闭和字段渲染**

添加纯渲染函数断言：`renderTaskDetailDrawer` 输出标题、状态、负责人、所属清单、开始时间、截止时间、优先级、创建人、创建时间和描述；缺失值输出“未设置”；关闭辅助函数会隐藏抽屉、移除打开状态并恢复触发焦点。

- [ ] **Step 4: 再次运行失败测试**

运行同一命令。

预期：仍失败，表明测试由功能缺失而非语法问题触发。

### Task 2: 添加详情抽屉结构、状态与渲染

**Files:**
- Modify: `frontend/index.html:任务中心表格后`
- Modify: `frontend/app.js:elements/state 初始化、loadWorkItemDetail、renderTaskTableRow、任务中心事件处理`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 添加抽屉 DOM 结构**

在任务中心内容区域末尾添加隐藏的遮罩和抽屉：

```html
<div id="taskDetailBackdrop" class="task-detail-backdrop" hidden></div>
<aside id="taskDetailDrawer" class="task-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="taskDetailDrawerTitle" aria-hidden="true" hidden>
  <header class="task-detail-drawer-head">
    <span id="taskDetailStatus" class="task-detail-status"></span>
    <button id="taskDetailCloseButton" type="button" aria-label="关闭任务详情">×</button>
  </header>
  <div id="taskDetailDrawerBody" class="task-detail-drawer-body"></div>
</aside>
```

- [ ] **Step 2: 实现只读渲染与打开/关闭函数**

在 `app.js` 中缓存上述元素，新增 `taskDetailDrawerOpen` 和 `taskDetailReturnFocus` 状态；实现：

```js
function renderTaskDetailDrawer(detail) { /* 用 task 和 state 映射文字、处理空值 */ }
function openTaskDetailDrawer(trigger) { /* 显示遮罩/抽屉，设置 aria，焦点到关闭按钮 */ }
function closeTaskDetailDrawer() { /* 隐藏遮罩/抽屉，恢复 taskDetailReturnFocus */ }
```

`renderTaskTableRow` 的第一个单元格改为 `data-task-detail-trigger` 标题按钮，不改变其它动态列单元格。

- [ ] **Step 3: 在既有详情加载完成后打开抽屉**

在 `loadWorkItemDetail` 的 `targetType === "task"` 分支中，设置 `state.taskDetail` 后调用 `renderTaskDetailDrawer(result)`；点击触发器时先记录触发器并调用 `loadWorkItemDetail("task", id)`，成功后打开抽屉。请求失败时不打开抽屉并保留既有 API 错误提示。

- [ ] **Step 4: 实现关闭事件**

关闭按钮和遮罩点击都调用 `closeTaskDetailDrawer()`；全局 Escape 分支在抽屉打开时优先关闭抽屉。重新加载任务导致当前任务不再存在时，同步关闭抽屉。

- [ ] **Step 5: 运行聚焦测试**

运行：`node --test --test-name-pattern "task center task detail drawer" frontend/tests/ui-design-system.test.mjs`

预期：通过。

### Task 3: 为抽屉加入全局一致的侧滑视觉和响应式规则

**Files:**
- Modify: `frontend/styles-ui-system.css:任务中心样式区域`
- Modify: `frontend/index.html:资源查询版本`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 添加失败的样式与缓存断言**

断言 `styles-ui-system.css` 包含 `.task-detail-drawer`、`.task-detail-backdrop`、`.is-task-detail-open`、`@media (max-width: 720px)` 规则，且 HTML 中 `styles-ui-system.css` 和 `app.js` 共享一个新的缓存版本。

- [ ] **Step 2: 实现样式**

添加固定右侧抽屉、半透明遮罩、平移动画、顶部操作区、纵向字段行、描述区和 720px 下 `width: min(100vw, 600px)` 的样式。打开状态只允许遮罩和抽屉交互；抽屉主体使用 `overflow-y: auto`。

- [ ] **Step 3: 同步 CSS 与 JS 缓存版本**

在 `frontend/index.html` 同时更新 `/styles-ui-system.css?v=...` 与 `/app.js?v=...` 为同一个新版本，避免刷新后加载旧资源。

- [ ] **Step 4: 运行聚焦测试**

运行：`node --test --test-name-pattern "task center task detail drawer" frontend/tests/ui-design-system.test.mjs`

预期：通过。

### Task 4: 运行回归验证

**Files:**
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 运行全部前端测试**

运行：`node --test frontend/tests/*.test.mjs`

预期：全部通过。

- [ ] **Step 2: 检查脚本语法**

运行：`node --check frontend/app.js`

预期：退出码为 0。

- [ ] **Step 3: 检查补丁空白错误**

运行：`git diff --check`

预期：退出码为 0；如仅出现 CRLF 转换警告，记录为非空白错误。
