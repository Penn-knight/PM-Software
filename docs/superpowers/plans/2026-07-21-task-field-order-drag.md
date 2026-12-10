# 任务字段拖动排序实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户拖动任务字段配置中的六点把手后，字段面板和任务表头立即显示相同的新顺序。

**Architecture:** 每个字段配置项及可排序任务表列使用同一个 `data-task-field-key`。字段配置列表集中处理原生拖放事件；排序函数重排配置项、表头与任务行单元格，而任务标题固定在最左侧。本次不持久化刷新后的排序。

**Tech Stack:** HTML、原生 JavaScript、CSS、Node 内置测试。

---

### Task 1: 建立字段键与可拖拽把手

**Files:**

- Modify: `frontend/index.html:937-1090`
- Modify: `frontend/app.js:314-355,4868-4898`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写出失败的结构回归测试**

```js
assert.match(
  taskListPanel,
  /class="task-field-config-item"[^>]*data-task-field-key="assignee"[^>]*>[\s\S]*?class="task-field-config-drag"[^>]*draggable="true"/,
  "task field items must expose a keyed draggable handle",
);
assert.match(
  taskTable,
  /<th data-task-field-key="assignee">负责人<\/th>[\s\S]*?<th data-task-field-key="start-at">开始时间<\/th>/,
  "configurable task headers must share the field keys",
);
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 新增断言失败，因为任务字段配置项、拖拽把手和表头尚未具有共同字段键。

- [ ] **Step 3: 为配置项、表格和渲染单元格添加精确字段键**

在 `#taskFieldConfigMenu` 的 13 个配置项上依次增加：`assignee`、`start-at`、`due-at`、`subtask-progress`、`task-list`、`task-source`、`creator`、`distributor`、`follower`、`created-at`、`completed-at`、`updated-at`、`task-id`。

```html
<div class="task-field-config-item" role="listitem" data-task-field-key="assignee">
  <svg class="task-field-config-drag" draggable="true" viewBox="0 0 16 16" aria-hidden="true"><circle cx="5" cy="4" r="1"/><circle cx="11" cy="4" r="1"/><circle cx="5" cy="8" r="1"/><circle cx="11" cy="8" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="11" cy="12" r="1"/></svg>
  <span>负责人</span>
</div>
<table id="taskTable">
  <thead><tr><th>任务标题</th><th data-task-field-key="assignee">负责人</th><th data-task-field-key="start-at">开始时间</th><th data-task-field-key="due-at">截止时间</th><th data-task-field-key="task-list">所属清单</th><th data-task-field-key="creator">创建人</th></tr></thead>
</table>
```

在 `elements` 中添加：

```js
taskFieldConfigList: $("#taskFieldConfigMenu .task-field-config-list"),
taskTable: $("#taskTable"),
```

在 `renderTasks()` 中的五个可配置 `td` 上添加相同的字段键：`assignee`、`start-at`、`due-at`、`task-list`、`creator`；任务标题单元格不带字段键。

- [ ] **Step 4: 运行测试并确认通过**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 测试退出码为 0。

### Task 2: 实现同步拖放排序

**Files:**

- Modify: `frontend/app.js:1139-1230`
- Modify: `frontend/styles-ui-system.css:2592-2615`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写出失败的行为回归测试**

```js
assert.match(
  appJs,
  /function applyTaskFieldOrder\(fieldKeys\)[\s\S]*?taskFieldConfigList[\s\S]*?taskTable[\s\S]*?headerRow\.append\(titleHeader, \.\.\.orderedHeaders\)[\s\S]*?row\.append\(titleCell, \.\.\.orderedCells\)/,
  "task field ordering must synchronously reorder the menu, headers, and cells",
);
assert.match(
  appJs,
  /on\(elements\.taskFieldConfigList, "dragstart"[\s\S]*?on\(elements\.taskFieldConfigList, "dragover"[\s\S]*?on\(elements\.taskFieldConfigList, "drop"[\s\S]*?on\(elements\.taskFieldConfigList, "dragend"/,
  "task field configuration must use native drag lifecycle events",
);
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 新增断言失败，因为任务字段尚未处理拖放生命周期，也没有同步排序函数。

- [ ] **Step 3: 添加同步排序函数**

```js
function applyTaskFieldOrder(fieldKeys) {
  if (!elements.taskFieldConfigList || !elements.taskTable || !Array.isArray(fieldKeys)) return;
  const itemByKey = new Map(
    $$(".task-field-config-item[data-task-field-key]", elements.taskFieldConfigList)
      .map((item) => [item.dataset.taskFieldKey, item]),
  );
  const orderedItems = fieldKeys.map((key) => itemByKey.get(key)).filter(Boolean);
  if (orderedItems.length === itemByKey.size) elements.taskFieldConfigList.append(...orderedItems);

  const headerRow = $("thead tr", elements.taskTable);
  const titleHeader = headerRow && $("th:not([data-task-field-key])", headerRow);
  if (!headerRow || !titleHeader) return;
  const headerByKey = new Map(
    $$("th[data-task-field-key]", headerRow).map((header) => [header.dataset.taskFieldKey, header]),
  );
  const orderedHeaders = fieldKeys.map((key) => headerByKey.get(key)).filter(Boolean);
  if (orderedHeaders.length === headerByKey.size) headerRow.append(titleHeader, ...orderedHeaders);

  $$("tr", elements.taskRows).forEach((row) => {
    const titleCell = $("td:not([data-task-field-key])", row);
    const cellByKey = new Map(
      $$("td[data-task-field-key]", row).map((cell) => [cell.dataset.taskFieldKey, cell]),
    );
    const orderedCells = fieldKeys.map((key) => cellByKey.get(key)).filter(Boolean);
    if (titleCell && orderedCells.length === cellByKey.size) row.append(titleCell, ...orderedCells);
  });
}
```

- [ ] **Step 4: 添加拖放事件和状态反馈**

```js
let draggedTaskFieldKey = "";

on(elements.taskFieldConfigList, "dragstart", (event) => {
  const item = event.target.closest(".task-field-config-item[data-task-field-key]");
  if (!item || !event.target.closest(".task-field-config-drag")) return;
  draggedTaskFieldKey = item.dataset.taskFieldKey;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", draggedTaskFieldKey);
  item.classList.add("is-dragging");
});

on(elements.taskFieldConfigList, "dragover", (event) => {
  const item = event.target.closest(".task-field-config-item[data-task-field-key]");
  if (!item || !draggedTaskFieldKey || item.dataset.taskFieldKey === draggedTaskFieldKey) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  $$(".task-field-config-item", elements.taskFieldConfigList).forEach((row) => row.classList.remove("is-drag-over"));
  item.classList.add("is-drag-over");
});

on(elements.taskFieldConfigList, "drop", (event) => {
  const item = event.target.closest(".task-field-config-item[data-task-field-key]");
  const sourceKey = draggedTaskFieldKey || event.dataTransfer.getData("text/plain");
  if (!item || !sourceKey || item.dataset.taskFieldKey === sourceKey) return;
  event.preventDefault();
  const fieldKeys = $$(".task-field-config-item[data-task-field-key]", elements.taskFieldConfigList).map((row) => row.dataset.taskFieldKey);
  const sourceIndex = fieldKeys.indexOf(sourceKey);
  const targetIndex = fieldKeys.indexOf(item.dataset.taskFieldKey);
  if (sourceIndex < 0 || targetIndex < 0) return;
  fieldKeys.splice(sourceIndex, 1);
  fieldKeys.splice(targetIndex, 0, sourceKey);
  applyTaskFieldOrder(fieldKeys);
});

on(elements.taskFieldConfigList, "dragend", () => {
  draggedTaskFieldKey = "";
  $$(".task-field-config-item", elements.taskFieldConfigList).forEach((row) => row.classList.remove("is-dragging", "is-drag-over"));
});
```

```css
body.ui-a-theme .task-field-config-drag { cursor: grab; }
body.ui-a-theme .task-field-config-item.is-dragging { opacity: .5; }
body.ui-a-theme .task-field-config-item.is-drag-over { border-top: 2px solid var(--ui-brand); }
```

- [ ] **Step 5: 运行完整自动化回归和语法检查**

Run: `node --test frontend/tests/ui-design-system.test.mjs; node --check frontend/app.js; git diff --check`

Expected: 三条命令均以退出码 0 完成。

### Task 3: 页面交互验证

**Files:**

- Verify: `frontend/index.html`, `frontend/app.js`, `frontend/styles-ui-system.css`

- [ ] **Step 1: 打开字段配置**

在任务中心点击“字段配置”，确认左侧六点把手显示可拖动光标。

- [ ] **Step 2: 拖动一个可配置字段**

将“负责人”拖动到“截止时间”之后。确认字段面板中的“负责人”移动到“截止时间”之后，表头同步显示为“任务标题、开始时间、截止时间、负责人、所属清单、创建人”。

- [ ] **Step 3: 再次运行自动化回归**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 测试退出码为 0，字段库打开与既有字段配置行为不受影响。
