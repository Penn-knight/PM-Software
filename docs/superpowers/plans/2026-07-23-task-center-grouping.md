# 任务中心分组字段 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在任务中心实现参考图中的分组字段菜单，并在同一张任务表中按所选字段显示分组标题和任务行。

**Architecture:** 在现有状态菜单和排序菜单旁新增独立的分组控制器，使用 `state.taskGroupMode` 保存当前模式。任务先完成现有筛选和排序，再通过纯分桶函数生成组标题和行；不改变表头、列宽计算或任务详情点击绑定。

**Tech Stack:** 静态 HTML、CSS、原生 JavaScript、Node.js 内置测试运行器。

---

### Task 1: 锁定分组菜单与表格分桶的行为

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入失败的分组行为断言**

新增一个名为 `task center groups rows from the selected group field` 的测试，断言页面拥有分组触发器、七个菜单项和可访问属性：

```js
assert.match(
  taskListPanel,
  /id="taskGroupMenuButton"[\s\S]*?aria-haspopup="menu"[\s\S]*?aria-controls="taskGroupMenu"[\s\S]*?id="taskGroupMenu"/,
);
assert.deepEqual(
  [...taskListPanel.matchAll(/data-task-group-mode="([^"]+)"/g)].map((match) => match[1]),
  ["none", "assignee", "start-at", "due-at", "creator", "task-source", "custom-group"],
);
assert.match(appJs, /taskGroupMode:\s*"custom-group"/);
assert.match(appJs, /function groupTasksByTaskCenterMode\(tasks\)[\s\S]*?state\.taskGroupMode === "none"/);
assert.match(appJs, /task\.custom_group[\s\S]*?"未设置"/);
assert.match(appJs, /renderTaskTable\(tasks\)[\s\S]*?task-group-heading-row[\s\S]*?colspan="\$\{visibleFieldKeys\.length \+ 1\}"/);
```

还应断言分组选择会更新 `state.taskGroupMode`、重新渲染菜单和任务，并由触发器、外部点击、Escape 分别关闭分组菜单。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 新增分组菜单断言失败，原因是现有 HTML 只有静态“分组：自定义分组”按钮且没有分桶函数。

### Task 2: 实现菜单、状态和关闭行为

**Files:**
- Modify: `frontend/index.html:964-967`
- Modify: `frontend/app.js:157-161,326-332,1329-1371,1673-1720,1966-1987`
- Modify: `frontend/styles-ui-system.css:2447-2568`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 在任务中心工具栏写入菜单结构**

用下列控件替换静态分组按钮；保持现有九宫格图标和 `task-list-toolbar-item` 类：

```html
<div class="task-group-control">
  <button id="taskGroupMenuButton" class="task-list-toolbar-item" type="button"
    aria-label="任务分组：自定义分组" aria-haspopup="menu" aria-expanded="false" aria-controls="taskGroupMenu">
    <svg><!-- 保留现有九宫格图标 --></svg>
    <span>分组：</span><span id="taskGroupMenuLabel">自定义分组</span>
  </button>
  <div id="taskGroupMenu" class="task-group-menu" role="menu" aria-label="任务分组字段" hidden>
    <button type="button" role="menuitemradio" data-task-group-mode="none" aria-checked="false"><span>无分组</span><span class="task-group-menu-check" aria-hidden="true">√</span></button>
    <button type="button" role="menuitemradio" data-task-group-mode="assignee" aria-checked="false"><span>负责人</span><span class="task-group-menu-check" aria-hidden="true">√</span></button>
    <button type="button" role="menuitemradio" data-task-group-mode="start-at" aria-checked="false"><span>开始时间</span><span class="task-group-menu-check" aria-hidden="true">√</span></button>
    <button type="button" role="menuitemradio" data-task-group-mode="due-at" aria-checked="false"><span>截止时间</span><span class="task-group-menu-check" aria-hidden="true">√</span></button>
    <button type="button" role="menuitemradio" data-task-group-mode="creator" aria-checked="false"><span>创建人</span><span class="task-group-menu-check" aria-hidden="true">√</span></button>
    <button type="button" role="menuitemradio" data-task-group-mode="task-source" aria-checked="false"><span>任务来源</span><span class="task-group-menu-check" aria-hidden="true">√</span></button>
    <button type="button" role="menuitemradio" data-task-group-mode="custom-group" aria-checked="true"><span>自定义分组</span><span class="task-group-menu-check" aria-hidden="true">√</span></button>
  </div>
</div>
```

- [ ] **Step 2: 添加最小状态和事件逻辑**

在 `state` 中紧邻 `taskSortMode` 声明默认值，并为元素表添加三项引用：

```js
taskGroupMode: "custom-group",
taskGroupMenuButton: $("#taskGroupMenuButton"),
taskGroupMenuLabel: $("#taskGroupMenuLabel"),
taskGroupMenu: $("#taskGroupMenu"),
```

实现 `closeTaskGroupMenu()` 与 `renderTaskGroupMenu()`；标签映射固定为：

```js
const taskGroupLabels = {
  none: "无分组",
  assignee: "负责人",
  "start-at": "开始时间",
  "due-at": "截止时间",
  creator: "创建人",
  "task-source": "任务来源",
  "custom-group": "自定义分组",
};
```

触发器切换时先关闭状态、筛选、排序和字段配置面板；菜单项仅接受上述七个键，更新 `state.taskGroupMode` 后依次调用 `renderTaskGroupMenu()`、`renderTasks(state.tasks)`、`closeTaskGroupMenu()`。在全局外部点击和 Escape 处理器中加入 `.task-group-control` 与 `closeTaskGroupMenu()`。

- [ ] **Step 3: 添加与状态菜单相同的局部样式**

为 `.task-group-control` 添加 `position: relative; flex: 0 0 auto;`。将分组菜单与状态菜单共用同等的绝对定位、126px 宽度、32px 行高、悬停背景、蓝色选中项与隐藏对勾规则；新增类名为 `.task-group-menu` 和 `.task-group-menu-check`，不修改其他页面选择器。

- [ ] **Step 4: 更新资源缓存断言**

将 `frontend/index.html` 中 CSS 与 JS 查询参数同时更新为：

```html
styles-ui-system.css?v=20260723-task-center-grouping
app.js?v=20260723-task-center-grouping
```

并将对应的 `ui-design-system.test.mjs` 缓存断言更新为同一版本。

### Task 3: 在现有任务表中渲染分组标题

**Files:**
- Modify: `frontend/app.js:5634-5777`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 添加纯分组函数**

在 `renderTaskTable` 之前实现 `taskGroupValue(task, taskList)` 和 `groupTasksByTaskCenterMode(tasks)`。键和值规则必须为：

```js
const groupValueGetters = {
  assignee: (task, taskList) => taskFieldDefinitions.assignee.value(task, taskList),
  "start-at": (task) => formatTaskDate(task.start_date),
  "due-at": (task) => formatTaskDate(task.due_date),
  creator: (task, taskList) => taskFieldDefinitions.creator.value(task, taskList),
  "task-source": (task, taskList) => taskFieldDefinitions["task-source"].value(task, taskList),
  "custom-group": (task) => task.custom_group,
};
```

`none` 必须返回一个只有 `label: ""` 的桶，保留任务现有顺序。其他模式以 `String(value || "").trim() || "未设置"` 为组名，按任务当前排序后首次出现的顺序保留各组和组内任务。

- [ ] **Step 2: 用分桶结果渲染行**

保留既有表头和 `syncTaskTableWidth(visibleFieldKeys)` 调用。将 `tasks.map(...)` 替换为对分桶数组的渲染；非“无分组”模式在每个桶前插入：

```html
<tr class="task-group-heading-row">
  <th scope="rowgroup" colspan="${visibleFieldKeys.length + 1}">${escapeHTML(group.label)}</th>
</tr>
```

桶中的任务行继续使用现有 `click-row`、单元格和 `data-task-id` 结构；空列表仍使用 `emptyRow(visibleFieldKeys.length + 1, "暂无任务")`，不产生空的分组标题。

- [ ] **Step 3: 添加分组标题的任务中心样式**

```css
body.ui-a-theme .task-group-heading-row th {
  height: 32px;
  padding: 0 14px;
  color: var(--ui-text-secondary);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  background: var(--ui-surface-soft);
  border-bottom: 1px solid var(--ui-border);
}
```

选择器必须以 `.task-group-heading-row` 限定，不改变其他数据表的表头或行样式。

- [ ] **Step 4: 验证 GREEN 和范围**

Run: `node --test frontend/tests/ui-design-system.test.mjs; node --check frontend/app.js; git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: 所有前端 UI 测试通过，JavaScript 语法和限定文件变更检查均以退出码 0 完成。

Run: `rg -n -C 2 "taskGroupMenu|taskGroupMode|groupTasksByTaskCenterMode|task-group-heading-row" frontend/index.html frontend/app.js frontend/styles-ui-system.css`

Expected: 所有新选择器和状态只位于任务中心分组实现中。
