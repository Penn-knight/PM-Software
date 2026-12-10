# 缺陷列宽按项目持久化与拖动手柄恢复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复缺陷表格列宽未恢复和悬浮双竖线手柄缺失，并让缺陷列宽按账号与项目分别保存。

**Architecture:** 保留现有全局列宽控制器，只让 `bugs` 表的持久化作用域增加项目 ID，同时把内存 Map 改为按完整存储键缓存。缺陷表在列顺序与显隐完成后重新初始化控制器；初始化只为可见表头重建手柄，并让表格总宽度忽略隐藏列。

**Tech Stack:** 原生 JavaScript、DOM、CSS、`localStorage`、Node.js `node:test`

---

## 文件结构与职责

- Modify: `frontend/app.js` — 项目级缺陷列宽键、作用域缓存、可见列手柄映射、缺陷渲染后初始化。
- Modify: `frontend/index.html` — 更新本地前端资源缓存版本。
- Modify: `frontend/tests/ui-design-system.test.mjs` — 增加项目隔离、保存恢复、隐藏列手柄和缺陷重渲染回归。

当前工作树已有大量用户改动，且 `frontend/app.js` 在 Git 中为未跟踪文件。所有代码编辑必须使用 `apply_patch` 做局部修改，不得暂存或提交上述前端文件；只运行定向 diff 与测试，保留用户已有内容。

### Task 1: 让缺陷列宽存储与内存缓存按项目隔离

**Files:**
- Modify: `frontend/app.js:2892-2929`
- Test: `frontend/tests/ui-design-system.test.mjs:4870-4939`

- [ ] **Step 1: 写入会失败的项目隔离测试**

在全局列宽合同测试之后增加可执行测试，直接提取生产函数：

```js
test("defect column widths persist per project while other tables remain account scoped", () => {
  const keyBody = extractFunctionBody(
    appJs,
    /function\s+globalColumnWidthsStorageKey\s*\(\s*tableKey\s*\)\s*\{/,
  );
  const loadBody = extractFunctionBody(
    appJs,
    /function\s+globalColumnWidthsForTable\s*\(\s*tableKey\s*\)\s*\{/,
  );
  const saveBody = extractFunctionBody(
    appJs,
    /function\s+saveGlobalColumnWidths\s*\(\s*tableKey\s*\)\s*\{/,
  );
  const state = { user: { id: 17 }, activeProjectId: 7 };
  const storage = new Map([
    ["global-table-column-widths:17:bugs:project:7", JSON.stringify({ name: 180 })],
    ["global-table-column-widths:17:bugs:project:8", JSON.stringify({ name: 260 })],
  ]);
  const writes = [];
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem(key, value) { writes.push([key, value]); storage.set(key, value); },
  };
  const create = new Function(
    "state", "localStorage", "globalColumnResizeMinWidth",
    `const globalColumnWidthsByTable = new Map();
     function globalColumnWidthsStorageKey(tableKey) {${keyBody}}
     function globalColumnWidthsForTable(tableKey) {${loadBody}}
     function saveGlobalColumnWidths(tableKey) {${saveBody}}
     return { globalColumnWidthsStorageKey, globalColumnWidthsForTable, saveGlobalColumnWidths };`,
  );
  const harness = create(state, localStorage, 40);

  assert.equal(harness.globalColumnWidthsStorageKey("bugs"), "global-table-column-widths:17:bugs:project:7");
  assert.equal(harness.globalColumnWidthsStorageKey("tasks"), "global-table-column-widths:17:tasks");
  const project7Widths = harness.globalColumnWidthsForTable("bugs");
  assert.equal(project7Widths.get("name"), 180);

  state.activeProjectId = 8;
  const project8Widths = harness.globalColumnWidthsForTable("bugs");
  assert.equal(project8Widths.get("name"), 260);
  assert.notEqual(project8Widths, project7Widths);
  project8Widths.set("name", 275);
  harness.saveGlobalColumnWidths("bugs");
  assert.deepEqual(writes.at(-1), [
    "global-table-column-widths:17:bugs:project:8",
    JSON.stringify({ name: 275 }),
  ]);

  state.activeProjectId = 0;
  assert.equal(harness.globalColumnWidthsStorageKey("bugs"), "");
});
```

- [ ] **Step 2: 运行测试并确认 RED**

Run:

```powershell
node --test --test-name-pattern="defect column widths persist per project" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL；旧代码生成 `global-table-column-widths:17:bugs`，并在项目切换后复用同一个 Map。

- [ ] **Step 3: 最小实现项目级存储键和完整作用域缓存**

将三个生产函数改为：

```js
function globalColumnWidthsStorageKey(tableKey) {
  const userID = Number(state.user?.id);
  if (!Number.isInteger(userID) || userID <= 0 || !tableKey) return "";
  if (tableKey === "bugs") {
    const projectID = Number(state.activeProjectId);
    if (!Number.isInteger(projectID) || projectID <= 0) return "";
    return `global-table-column-widths:${userID}:bugs:project:${projectID}`;
  }
  return `global-table-column-widths:${userID}:${tableKey}`;
}

function globalColumnWidthsForTable(tableKey) {
  const storageKey = globalColumnWidthsStorageKey(tableKey);
  if (!storageKey) return new Map();
  const cachedWidths = globalColumnWidthsByTable.get(storageKey);
  if (cachedWidths) return cachedWidths;

  const widths = new Map();
  try {
    const storedWidths = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (storedWidths && typeof storedWidths === "object" && !Array.isArray(storedWidths)) {
      Object.entries(storedWidths).forEach(([columnKey, width]) => {
        if (!Number.isFinite(width)) return;
        widths.set(columnKey, Math.max(globalColumnResizeMinWidth, Math.round(width)));
      });
    }
  } catch {
    // Missing or invalid saved widths fall back to the measured table layout.
  }
  globalColumnWidthsByTable.set(storageKey, widths);
  return widths;
}

function saveGlobalColumnWidths(tableKey) {
  const storageKey = globalColumnWidthsStorageKey(tableKey);
  const widths = storageKey ? globalColumnWidthsByTable.get(storageKey) : null;
  if (!storageKey || !widths) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(widths)));
  } catch {
    // Storage failure must not interrupt the current resize interaction.
  }
}
```

- [ ] **Step 4: 运行聚焦测试并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern="defect column widths persist per project|global table-column resizing uses the shared table contract|focused global column resize handles" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

- [ ] **Step 5: 检查局部 diff，不暂存**

```powershell
git diff --check -- frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 无空白错误；只允许既有 Windows 行尾提示。

### Task 2: 在最终缺陷布局后恢复列宽并重建正确手柄

**Files:**
- Modify: `frontend/app.js:3308-3440, 9727-9825, 10815-10848`
- Test: `frontend/tests/ui-design-system.test.mjs:4942-5050` 及缺陷字段配置测试附近

- [ ] **Step 1: 写入会失败的缺陷重渲染顺序测试**

增加生产函数调用顺序断言：

```js
test("defect rendering restores project widths after final column order and visibility", () => {
  const renderBody = extractFunctionBody(appJs, /function\s+renderBugs\s*\(\s*bugs\s*\)\s*\{/);
  const orderIndex = renderBody.indexOf("applyBugColumnOrder(getBugColumnOrder())");
  const visibilityIndex = renderBody.indexOf("applyBugColumnVisibility()");
  const resizeIndex = renderBody.indexOf("initializeGlobalColumnResizers(elements.bugTable)");

  assert.ok(orderIndex >= 0);
  assert.ok(visibilityIndex > orderIndex);
  assert.ok(resizeIndex > visibilityIndex,
    "the measurable final defect layout must restore widths and inject handles last");

  const visibilityHandler = appJs.match(
    /on\(elements\.bugColumnMenu,\s*"click",\s*\(event\)\s*=>\s*\{([\s\S]*?)\n\}\);/,
  )?.[1] ?? "";
  const dropHandler = appJs.match(
    /on\(elements\.bugColumnMenu,\s*"drop",\s*\(event\)\s*=>\s*\{([\s\S]*?)\n\}\);/,
  )?.[1] ?? "";
  assert.match(visibilityHandler,
    /applyBugColumnVisibility\(\)[\s\S]*?initializeGlobalColumnResizers\(elements\.bugTable\)/);
  assert.match(dropHandler,
    /applyBugColumnOrder\(columnKeys\)[\s\S]*?initializeGlobalColumnResizers\(elements\.bugTable\)/);
});
```

- [ ] **Step 2: 写入会失败的可见列手柄映射测试**

在同一测试区用轻量 DOM harness 执行真实生产函数体，构造 A（可见）、B（隐藏）、C（可见）三个表头：

```js
test("visible defect headers rebuild resize handles against visible neighbors", () => {
  const initializeBody = extractFunctionBody(
    appJs,
    /function\s+initializeGlobalColumnResizers\s*\(\s*root\s*=\s*document\s*\)\s*\{/,
  );
  const synchronizeBody = extractFunctionBody(
    appJs,
    /function\s+synchronizeGlobalColumnResizeTableWidth\s*\(\s*table\s*,\s*headers\s*,\s*widths\s*\)\s*\{/,
  );
  const createHeader = (key, hidden, width) => ({
    dataset: { bugColumnKey: key },
    hidden,
    handles: [],
    style: {
      width: key === "b" ? "333px" : "",
      removeProperty(name) { this[name] = ""; },
    },
    textContent: key.toUpperCase(),
    getBoundingClientRect: () => ({ width }),
    append(handle) {
      handle.isConnected = true;
      handle.parentHeader = this;
      this.handles.push(handle);
    },
  });
  const headers = [
    createHeader("a", false, 120),
    createHeader("b", true, 130),
    createHeader("c", false, 140),
  ];
  const table = {
    dataset: { globalColumnResizeTable: "bugs" },
    headers,
    style: {
      width: "999px",
      removeProperty(name) { this[name] = ""; },
    },
    matches: selector => selector === "table[data-global-column-resize-table]",
    getBoundingClientRect: () => ({ width: 390 }),
  };
  const $$ = (selector, scope) => {
    if (selector === "thead th" && scope === table) return table.headers;
    if (selector === "colgroup > col" && scope === table) return [];
    if (selector === "[data-global-column-resize-key]" && headers.includes(scope)) return scope.handles;
    return [];
  };
  const globalColumnKeyForHeader = (header, index) => header.dataset.bugColumnKey || `column-${index}`;
  const widths = new Map([["a", 120], ["c", 140]]);
  const document = {
    createElement() {
      return {
        className: "",
        dataset: {},
        isConnected: false,
        type: "",
        attributes: new Map(),
        setAttribute(name, value) { this.attributes.set(name, value); },
        remove() {
          if (!this.parentHeader) return;
          this.parentHeader.handles = this.parentHeader.handles.filter(handle => handle !== this);
          this.isConnected = false;
        },
      };
    },
  };
  const synchronize = new Function(
    "$$", "globalColumnKeyForHeader", "globalColumnResizeMinWidth",
    `return function synchronizeGlobalColumnResizeTableWidth(table, headers, widths) {${synchronizeBody}};`,
  )($$, globalColumnKeyForHeader, 40);
  const initialize = new Function(
    "$$", "globalColumnWidthsForTable", "globalColumnKeyForHeader",
    "globalColumnResizeMinWidth", "document", "synchronizeGlobalColumnResizeTableWidth",
    "ensureGlobalColumnResizeGuide",
    `return function initializeGlobalColumnResizers(root) {${initializeBody}};`,
  )($$, () => widths, globalColumnKeyForHeader, 40, document, synchronize, () => ({}));

  initialize(table);
  assert.equal(headers[0].handles.length, 0);
  assert.equal(headers[1].handles.length, 0, "hidden headers must not own a divider");
  assert.equal(headers[1].style.width, "", "an unsaved hidden column must discard stale inline width");
  assert.equal(widths.has("b"), false, "an unsaved hidden column waits until visible before measurement");
  assert.equal(headers[2].handles.length, 1);
  assert.equal(headers[2].handles[0].dataset.globalColumnResizeKey, "a",
    "the visible divider must resize the immediately preceding visible column");
  assert.equal(table.style.width, "260px",
    "hidden widths must not contribute to the visible table width");

  table.headers = [headers[2], headers[0], headers[1]];
  initialize(table);
  assert.equal(headers[2].handles.length, 0, "the first visible header must not retain a stale handle");
  assert.equal(headers[0].handles.length, 1);
  assert.equal(headers[0].handles[0].dataset.globalColumnResizeKey, "c",
    "reinitialization must map the divider to the new visible predecessor");
});
```

- [ ] **Step 3: 运行两个测试并确认 RED**

Run:

```powershell
node --test --test-name-pattern="defect rendering restores project widths|visible defect headers rebuild resize handles" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL；`renderBugs` 没有最终初始化调用，旧初始化器还会让 C 的手柄指向隐藏的 B。

- [ ] **Step 4: 让宽度同步忽略隐藏表头**

把 `synchronizeGlobalColumnResizeTableWidth` 的 reduce 分支改为：

```js
const totalWidth = tableHeaders.reduce((total, header, index) => {
  const columnKey = globalColumnKeyForHeader(header, index);
  if (header.hidden) {
    if (colgroupColumns.length === tableHeaders.length) colgroupColumns[index].style.width = "0px";
    return total;
  }
  const width = Math.max(globalColumnResizeMinWidth, Number(widths?.get(columnKey)) || 0);
  if (colgroupColumns.length === tableHeaders.length) colgroupColumns[index].style.width = `${width}px`;
  return total + width;
}, 0);
```

- [ ] **Step 5: 按最终可见顺序清理并重建手柄**

在 `initializeGlobalColumnResizers` 中先清除当前作用域没有保存的旧行内宽度与所有旧手柄，再测量可见表头。表格总宽度也要先清除，避免新项目继承前一项目留在 DOM 上的像素宽度：

```js
table.style.removeProperty("width");
headers.forEach((header, index) => {
  const columnKey = globalColumnKeyForHeader(header, index);
  const savedWidth = widths.get(columnKey);
  header.dataset.globalColumnKey = columnKey;
  $$('[data-global-column-resize-key]', header).forEach((handle) => handle.remove());
  if (!Number.isFinite(savedWidth)) header.style.removeProperty("width");
});

headers.forEach((header, index) => {
  const columnKey = globalColumnKeyForHeader(header, index);
  const savedWidth = widths.get(columnKey);
  if (Number.isFinite(savedWidth)) {
    header.style.width = `${Math.max(globalColumnResizeMinWidth, savedWidth)}px`;
    return;
  }
  if (header.hidden) return;
  const measuredWidth = Math.round(header.getBoundingClientRect().width);
  const width = Math.max(globalColumnResizeMinWidth, measuredWidth || globalColumnResizeMinWidth);
  widths.set(columnKey, width);
  header.style.width = `${width}px`;
});

const visibleHeaders = headers.filter((header) => !header.hidden);
visibleHeaders.forEach((header, index) => {
  if (index === 0) return;
  const resizedHeader = visibleHeaders[index - 1];
  const resizedHeaderIndex = headers.indexOf(resizedHeader);
  const resizedHeaderLabel = resizedHeader.textContent.trim();
  const resizedColumnKey = globalColumnKeyForHeader(resizedHeader, resizedHeaderIndex);
  const handle = document.createElement("button");
  handle.className = "global-column-resize-handle";
  handle.type = "button";
  handle.dataset.globalColumnResizeKey = resizedColumnKey;
  handle.setAttribute("aria-label", `调整${resizedHeaderLabel}列宽；使用左右方向键调整`);
  header.append(handle);
});
```

- [ ] **Step 6: 在缺陷最终渲染和字段配置后重新初始化**

在 `renderBugs` 中保持顺序：

```js
renderBugQuickCreateRow();
applyBugColumnOrder(getBugColumnOrder());
applyBugColumnVisibility();
initializeGlobalColumnResizers(elements.bugTable);
```

在字段显隐点击处理器中，将初始化放在 `applyBugColumnVisibility()` 后；在字段 drop 处理器中，仅当 `applyBugColumnOrder(columnKeys)` 成功时执行初始化并保存字段配置：

```js
applyBugColumnVisibility();
initializeGlobalColumnResizers(elements.bugTable);
syncBugColumnMenuFromHeaders();
saveBugFieldConfiguration();
```

```js
if (applyBugColumnOrder(columnKeys)) {
  initializeGlobalColumnResizers(elements.bugTable);
  saveBugFieldConfiguration();
}
```

- [ ] **Step 7: 运行聚焦与全局列宽回归并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern="defect rendering restores project widths|visible defect headers rebuild resize handles|global table-column resizing|focused global column resize handles|defect inline quick-create exposes fixed defaults" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

- [ ] **Step 8: 检查局部 diff，不暂存**

```powershell
git diff --check -- frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 无空白错误；只允许既有 Windows 行尾提示。

### Task 3: 更新缓存合同并执行完整验收

**Files:**
- Modify: `frontend/index.html:8-12, 3013`
- Modify: `frontend/app.js:1-2`
- Modify: `frontend/tests/ui-design-system.test.mjs` 中缓存版本断言

- [ ] **Step 1: 写入会失败的新缓存版本断言**

把统一期望令牌设为：

```js
const expectedVersion = "20260817-bug-column-width-project-v1";
```

合同必须检查所有本地 CSS、入口 `app.js` 以及 `app.js` 的两个静态模块 import 都使用该令牌。

- [ ] **Step 2: 运行缓存合同并确认 RED**

Run:

```powershell
node --test --test-name-pattern="cache contract|refreshed frontend assets" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL；页面与脚本仍使用 `20260817-defect-quick-create-v1`。

- [ ] **Step 3: 更新所有本地入口资源令牌**

将 `frontend/index.html` 的本地 CSS/JS 查询参数、`frontend/app.js` 第 1–2 行静态 import，以及测试中的旧令牌统一替换为：

```text
20260817-bug-column-width-project-v1
```

- [ ] **Step 4: 运行完整验证**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
rg -n "20260817-defect-quick-create-v1" frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 全部测试 PASS；语法和 diff 检查退出码 0；旧令牌查询无结果。

- [ ] **Step 5: 浏览器验收**

刷新本地页面并使用已登录会话执行：

1. 项目 A 调整“缺陷名称”和任意另一列，刷新后确认宽度恢复。
2. 表头悬浮时确认双竖线出现；拖动后蓝色辅助线出现。
3. 项目 B 使用独立宽度，返回项目 A 后恢复 A 的设置。
4. 隐藏中间列后，下一可见分隔线调整其左侧可见列。
5. 任务中心仍使用账号级列宽并显示相同手柄。

若没有可复用的已登录浏览器会话，不输入或传输账号密码；改为验证页面加载新资源、缺陷表 DOM 合同与自动化交互测试，并在交付说明中明确未执行会写入 `localStorage` 的登录后手工拖动。

- [ ] **Step 6: 最终检查工作树，不暂存前端文件**

```powershell
git status --short -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 仅显示工作树修改状态；不新增前端暂存内容，不覆盖用户既有改动。
