# 全局表头列宽拖动 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将任务中心的独立列宽拖动能力重构为所有业务列表与系统配置表共用的全局规则，并按账号和表格保存列宽。

**Architecture:** 在 `frontend/app.js` 中建立单一的全局列宽控制器，使用表格标识和列字段键决定存储位置及拖动目标。`frontend/index.html` 为每个目标表声明稳定标识；控制器为非首列表头注入拖动柄、锁定独立像素宽度并在拖动结束时保存。任务中心删除自身专用的宽度状态与事件，转而由全局控制器初始化。

**Tech Stack:** 原生 HTML、CSS、JavaScript、`localStorage`、Node.js 内置测试运行器。

**Working-tree note:** 当前仓库已有用户未提交改动；执行本计划时只检查本功能涉及的 diff，不暂存、不提交、不重置其他文件。

---

## File structure

- `frontend/index.html`：给所有当前数据表增加稳定的 `data-global-column-resize-table` 标识；更新资源缓存版本。
- `frontend/styles-ui-system.css`：把任务中心专属的拖动柄、辅助线和悬停样式替换为表格通用样式。
- `frontend/app.js`：实现全局列宽存储、初始化、指针拖动和任务中心迁移逻辑。
- `frontend/tests/ui-design-system.test.mjs`：断言表格登记、全局存储隔离、首列锁定、所有拖动柄显示及正确的列目标行为。

### Task 1: 先建立会失败的全局规则测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:1328-1485`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入表格登记与全局控制器的失败断言**

替换现有“仅任务中心”断言，加入下列测试段；它要求全局表格标识、全局控制器以及新样式名称存在：

```js
const resizableTableKeys = [
  "projects", "project-approvals", "project-groups", "project-group-projects",
  "work-log-summary", "work-logs", "dashboard-projects", "tasks", "bugs",
  "test-cases", "ai-generated-cases", "test-runs", "test-run-results", "test-results",
  "system-users", "system-members", "system-modules", "system-versions",
  "notification-project", "notification-goal", "notification-approval",
];
resizableTableKeys.forEach((tableKey) => {
  assert.match(indexHtml, new RegExp(`data-global-column-resize-table="${tableKey}"`));
});

assert.match(appJs, /function\s+globalColumnWidthsStorageKey\s*\(\s*tableKey\s*\)/);
assert.match(appJs, /return\s+`global-table-column-widths:\$\{state\.user\?\.id\}:\$\{tableKey\}`/);
assert.match(appJs, /function\s+initializeGlobalColumnResizers\s*\(/);
assert.match(appJs, /function\s+startGlobalColumnResize\s*\(/);
assert.match(appJs, /function\s+updateGlobalColumnResize\s*\(/);
assert.match(appJs, /function\s+finishGlobalColumnResize\s*\(/);
assert.match(appJs, /data-global-column-resize-key/);
assert.doesNotMatch(appJs, /data-task-column-resize-key/);
assert.match(uncommentedSystemCss, /\.global-column-resize-handle\s*\{[^}]*cursor:\s*col-resize[^}]*opacity:\s*0/);
assert.match(uncommentedSystemCss, /table\[data-global-column-resize-table\]\s+thead:hover\s+\.global-column-resize-handle\s*\{[^}]*opacity:\s*1/);
```

- [ ] **Step 2: 运行测试并确认它先失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，失败信息指出缺少 `data-global-column-resize-table`、`globalColumnWidthsStorageKey` 或 `.global-column-resize-handle`；现有任务专属代码仍未满足新规则。

### Task 2: 登记所有表格并完成通用样式

**Files:**
- Modify: `frontend/index.html:425-2291`
- Modify: `frontend/styles-ui-system.css:1555-1634`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 给所有目标 `<table>` 写入稳定表格键**

在下列表格标签增加 `data-global-column-resize-table`，不要改变既有 `id`、`class`、表头文字或 tbody 绑定：

```html
<table class="project-list-table" data-global-column-resize-table="projects">
<table data-global-column-resize-table="project-approvals">
<table data-global-column-resize-table="project-groups">
<table data-global-column-resize-table="project-group-projects">
<table data-global-column-resize-table="work-log-summary">
<table data-global-column-resize-table="work-logs">
<table data-global-column-resize-table="dashboard-projects">
<table id="taskTable" data-global-column-resize-table="tasks">
<table id="bugTable" data-global-column-resize-table="bugs">
<table data-global-column-resize-table="test-cases">
<table data-global-column-resize-table="ai-generated-cases">
<table data-global-column-resize-table="test-runs">
<table data-global-column-resize-table="test-run-results">
<table data-global-column-resize-table="test-results">
<table data-global-column-resize-table="system-users">
<table data-global-column-resize-table="system-members">
<table data-global-column-resize-table="system-modules">
<table data-global-column-resize-table="system-versions">
<table class="notification-settings-table" data-notification-settings-type="project" data-global-column-resize-table="notification-project">
<table class="notification-settings-table" data-notification-settings-type="goal" data-global-column-resize-table="notification-goal">
<table class="notification-settings-table" data-notification-settings-type="approval" data-global-column-resize-table="notification-approval">
```

同时将 `styles-ui-system.css` 与 `app.js` 的查询版本统一更新为 `20260729-global-table-column-resize`，确保浏览器不使用旧的任务中心专属脚本和样式缓存。

- [ ] **Step 2: 将任务中心专属 CSS 替换为通用规则**

保留双竖线纹理、`left: -5px` 和蓝色辅助线，但把任务中心选择器改为全局选择器：

```css
body.ui-a-theme table[data-global-column-resize-table] {
  min-width: 100%;
  table-layout: fixed;
}

body.ui-a-theme table[data-global-column-resize-table] th[data-global-column-key] {
  position: relative;
}

body.ui-a-theme .global-column-resize-surface { position: relative; }

body.ui-a-theme .global-column-resize-handle {
  position: absolute;
  z-index: 2;
  top: 0;
  bottom: 0;
  left: -5px;
  width: 10px;
  padding: 0;
  color: #B6C1CF;
  background: transparent;
  border: 0;
  cursor: col-resize;
  opacity: 0;
}

body.ui-a-theme table[data-global-column-resize-table] thead:hover .global-column-resize-handle,
body.ui-a-theme .global-column-resize-handle:focus-visible,
body.ui-a-theme .global-column-resize-handle.is-dragging { opacity: 1; }

body.ui-a-theme .global-column-resize-guide {
  position: absolute;
  z-index: 4;
  top: 0;
  bottom: 0;
  width: 2px;
  pointer-events: none;
  background: var(--ui-brand);
  opacity: 0;
}
```

`::before` 继续使用 4px 宽、两条 1px 竖线的渐变；`.is-visible` 只改变辅助线透明度。不要添加底部横线。

- [ ] **Step 3: 运行测试，确认表格登记部分通过而全局控制器断言仍失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 仅与 `frontend/app.js` 全局控制器相关的断言失败；所有 21 个表格登记和通用 CSS 断言通过。

### Task 3: 实现全局列宽控制器并迁移任务中心

**Files:**
- Modify: `frontend/app.js:376-377, 1874-1914, 2515-2523, 2804-2818, 3763, 6348-6500`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 定义统一状态与账号隔离存储函数**

在现有任务列宽常量位置替换任务专属 Map/变量，定义全局状态：

```js
const globalColumnResizeMinWidth = 96;
const globalColumnResizeMoveThreshold = 3;
const globalColumnWidthsByTable = new Map();
let activeGlobalColumnResize = null;

function globalColumnWidthsStorageKey(tableKey) {
  if (!state.user?.id || !tableKey) return "";
  return `global-table-column-widths:${state.user.id}:${tableKey}`;
}

function globalColumnWidthsForTable(tableKey) {
  const cached = globalColumnWidthsByTable.get(tableKey);
  if (cached) return cached;
  let saved = {};
  try {
    const value = JSON.parse(localStorage.getItem(globalColumnWidthsStorageKey(tableKey)) || "{}");
    saved = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    saved = {};
  }
  const widths = new Map(Object.entries(saved).filter(([, width]) => Number.isFinite(width)));
  globalColumnWidthsByTable.set(tableKey, widths);
  return widths;
}

function saveGlobalColumnWidths(tableKey) {
  const storageKey = globalColumnWidthsStorageKey(tableKey);
  const widths = globalColumnWidthsByTable.get(tableKey);
  if (!storageKey || !widths) return;
  try { localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(widths))); } catch {}
}
```

使用 `globalColumnWidthsByTable` 缓存表格键到字段宽度 Map；用户登录、token 刷新、退出时清空该缓存并调用 `initializeGlobalColumnResizers()`，替换 `loadTaskColumnWidths()` 调用。

- [ ] **Step 2: 编写表头初始化与宽度同步函数**

实现下列函数，并让其只处理含 `data-global-column-resize-table` 的表：

```js
function globalColumnKey(header, index) {
  return header.dataset.taskFieldKey || header.dataset.bugColumnKey || `column-${index}`;
}

function initializeGlobalColumnResizers(root = document) {
  $$('table[data-global-column-resize-table]', root).forEach((table) => {
    const tableKey = table.dataset.globalColumnResizeTable;
    const headers = $$('thead tr:first-child > th', table);
    if (!tableKey || headers.length < 2) return;
    const savedWidths = globalColumnWidthsForTable(tableKey);
    let totalWidth = 0;
    headers.forEach((header, index) => {
      const key = globalColumnKey(header, index);
      header.dataset.globalColumnKey = key;
      const measured = Math.round(header.getBoundingClientRect().width);
      const width = Math.max(globalColumnResizeMinWidth, Math.round(savedWidths.get(key) || measured || globalColumnResizeMinWidth));
      header.style.width = `${width}px`;
      totalWidth += width;
      if (index === 0 || header.querySelector('[data-global-column-resize-key]')) return;
      header.insertAdjacentHTML("afterbegin", `<button class="global-column-resize-handle" type="button" data-global-column-resize-key="${escapeHTML(key)}" aria-label="调整${escapeHTML(header.textContent.trim())}列宽"></button>`);
    });
    table.style.width = `${totalWidth}px`;
    table.closest('.table-wrap')?.classList.add('global-column-resize-surface');
  });
}
```

为含 label、checkbox 或嵌套按钮的表头生成可读的 `aria-label` 时，使用表头原始文本或 `data-global-column-label`，避免把动态注入的拖动柄文字作为标题。

- [ ] **Step 3: 使用正确目标列实现指针拖动**

用一个文档级 `pointerdown` 委托替换 `on(elements.taskTable, "pointerdown", ...)`。拖动柄键对应其所在 `<th>`，不再查找前一列：

```js
on(document, "pointerdown", (event) => {
  const handle = event.target.closest("button[data-global-column-resize-key]");
  if (handle) startGlobalColumnResize(event, handle);
});

function startGlobalColumnResize(event, handle) {
  const header = handle.closest('th[data-global-column-key]');
  const table = header?.closest('table[data-global-column-resize-table]');
  const tableKey = table?.dataset.globalColumnResizeTable;
  const columnKey = header?.dataset.globalColumnKey;
  if (event.button !== 0 || !header || !table || !tableKey || !columnKey || activeGlobalColumnResize) return;
  // 保存 header、table、tableKey、columnKey、pointerId、startX、startWidth、guide 和 isDragging。
}
```

`updateGlobalColumnResize` 用 `startWidth + (clientX - startX)` 计算当前表头宽度，应用最小宽度，执行 `activeGlobalColumnResize.widths.set(columnKey, width)`，更新当前表自身总宽度，并将辅助线定位到该表头右边界。`finishGlobalColumnResize` 释放捕获、清除类和辅助线，并仅在真实拖动时调用 `saveGlobalColumnWidths(tableKey)` 写入 `global-table-column-widths:<userId>:<tableKey>`。同时保留 `pointercancel`、`lostpointercapture`、`blur` 的清理路径。

- [ ] **Step 4: 迁移任务表动态渲染**

从 `renderTaskTable()` 删除 `<button class="task-column-resize-handle" ...>` 和任务专属 inline 列宽计算，保留 `data-task-field-key`。每次设置 `taskTableHead.innerHTML` 与行内容后调用：

```js
initializeGlobalColumnResizers(elements.taskTable);
```

删除 `taskColumnWidthsStorageKey`、`loadTaskColumnWidths`、`saveTaskColumnWidths`、`captureVisibleTaskFieldColumnWidths`、`syncTaskTableWidth`、`ensureTaskColumnResizeGuide`、`positionTaskColumnResizeGuide`、`startTaskColumnResize`、`updateTaskColumnResize`、`finishTaskColumnResize` 以及只服务于它们的状态。不要删除任务字段显示/排序/隐藏的保存逻辑。

- [ ] **Step 5: 在静态与异步列表刷新后初始化**

在首次登录后的 `refreshAll()` 完成点、`setView()` 的表格视图更新点以及动态列表渲染结束后调用：

```js
initializeGlobalColumnResizers();
```

该函数必须幂等：已有按钮不重复插入，已存在的同表列宽不重新测量覆盖。任务、BUG、用例、项目和系统设置在反复刷新后都应仍可拖动。

- [ ] **Step 6: 运行前端测试，确认全部通过**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: PASS，包含新全局规则断言和现有非列宽 UI 测试。

### Task 4: 扩展回归测试并进行浏览器验收

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:1328-1485, 2368-2385`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 补充关键回归断言**

在同一测试文件增加以下检查：

```js
assert.doesNotMatch(appJs, /function\s+startTaskColumnResize\s*\(/);
assert.doesNotMatch(uncommentedSystemCss, /#taskTable\s+thead:hover\s+\.task-column-resize-handle/);
assert.match(appJs, /const\s+header\s*=\s*handle\.closest\('th\[data-global-column-key\]'\)/);
assert.match(appJs, /const\s+columnKey\s*=\s*header\?\.dataset\.globalColumnKey/);
assert.match(appJs, /header\.style\.width\s*=\s*`\$\{width\}px`/);
assert.match(appJs, /table\.style\.width\s*=\s*`\$\{totalWidth\}px`/);
assert.match(appJs, /on\(document,\s*["']pointercancel["'],\s*finishGlobalColumnResize\)/);
assert.match(appJs, /on\(window,\s*["']blur["'],\s*finishGlobalColumnResize\)/);
```

- [ ] **Step 2: 运行完整前端回归套件**

Run: `node --test frontend/tests/*.test.mjs`

Expected: PASS，所有前端测试通过，无新增失败。

- [ ] **Step 3: 进行浏览器手工验收**

在本地应用中按以下顺序验证：

1. 进入任务中心，悬停表头，确认任务标题没有柄，其余所有列同时出现双竖线。
2. 拖动“负责人”前的柄，确认仅负责人列变宽、蓝色线跟随负责人列右边界、开始时间不改变。
3. 刷新并重新登录相同账号，确认任务列宽恢复。
4. 进入项目、BUG、用例、用户和通知设置表，各拖动一个非首列，确认样式及行为一致。
5. 在两个不同表调整相同位置的列，刷新后确认二者宽度互不影响。

- [ ] **Step 4: 进行非破坏性变更检查**

Run: `git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0；不执行 `git add`、`git commit`、`git reset` 或覆盖用户现有改动。
