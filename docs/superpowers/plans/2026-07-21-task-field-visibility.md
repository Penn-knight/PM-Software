# 任务字段显隐实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让字段配置眼睛图标即时控制任务表格列显示，并把所有关闭字段自动置于开启字段之后。

**Architecture:** 使用一个字段定义表提供 13 个字段的标签和任务单元格取值。字段顺序与显隐状态驱动配置列表、动态表头和任务行；标题列固定在最左侧，开启字段以当前顺序显示，关闭字段只保留在配置面板底部。

**Tech Stack:** HTML、原生 JavaScript、CSS、Node 内置测试。

---

### Task 1: 增加可访问的字段显隐控件与失败回归测试

**Files:**

- Modify: `frontend/index.html:938-1037`
- Modify: `frontend/styles-ui-system.css:2624-2632`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写出失败的结构和行为测试**

```js
assert.match(
  taskListPanel,
  /class="task-field-config-visibility"[^>]*data-task-field-visibility[^>]*aria-pressed="true"/,
  "each visible task field must expose an accessible visibility control",
);
assert.match(
  appJs,
  /const taskFieldVisibility = new Set\(\["assignee", "start-at", "due-at", "subtask-progress", "task-list", "creator"\]\)/,
  "task fields must begin with the approved visible set",
);
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 新断言失败，因为眼睛仍是静态 SVG，且没有字段显隐状态集合。

- [ ] **Step 3: 将 13 个眼睛图标改为按钮**

每个字段项保留 `data-task-field-key`，并使用下列结构；图标路径沿用现有可见或划线可见 SVG：

```html
<button class="task-field-config-visibility" type="button" data-task-field-visibility aria-pressed="true" aria-label="关闭负责人">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"></svg>
</button>
```

为按钮补充 `background: transparent`、`border: 0`、`padding: 0`、`cursor: pointer` 和焦点样式，保持现有 16px 图标尺寸。

- [ ] **Step 4: 运行测试并确认通过**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 测试退出码为 0。

### Task 2: 用字段状态驱动列表、表头与任务行

**Files:**

- Modify: `frontend/app.js:1139-1190,1324-1369,4963-4995`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写出失败的同步渲染测试**

```js
assert.match(
  appJs,
  /function renderTaskFieldConfiguration\(\)[\s\S]*?activeFieldKeys[\s\S]*?inactiveFieldKeys[\s\S]*?taskFieldConfigList\.append\(\.\.\.activeItems, \.\.\.inactiveItems\)/,
  "field configuration must place every inactive field after active fields",
);
assert.match(
  appJs,
  /function renderTaskTable\(tasks\)[\s\S]*?taskFieldVisibility\.has\(fieldKey\)[\s\S]*?taskFieldDefinitions\[fieldKey\]\.label/,
  "task table headers and rows must derive from the visible field state",
);
assert.match(
  appJs,
  /on\(elements\.taskFieldConfigList, "click"[\s\S]*?data-task-field-visibility[\s\S]*?taskFieldVisibility\.(?:delete|add)\([\s\S]*?renderTaskFieldConfiguration\(\)[\s\S]*?renderTasks\(state\.tasks\)/,
  "clicking a field visibility button must update its list position and task table immediately",
);
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 新断言失败，因为当前表头和任务行仍是静态模板，且没有显隐点击处理。

- [ ] **Step 3: 定义字段状态、值映射和列表渲染**

```js
const taskFieldVisibility = new Set(["assignee", "start-at", "due-at", "subtask-progress", "task-list", "creator"]);

const taskFieldDefinitions = {
  assignee: { label: "负责人", value: (task) => taskUserDisplayName(task.assignee_id) },
  "start-at": { label: "开始时间", value: (task) => formatTaskDate(task.start_date) },
  "due-at": { label: "截止时间", value: (task) => formatTaskDate(task.due_date) },
  "subtask-progress": { label: "子任务进度", value: (task) => task.subtask_progress ?? task.progress ?? "-" },
  "task-list": { label: "所属清单", value: (_task, taskList) => taskList?.name || "-" },
  "task-source": { label: "任务来源", value: (task) => task.task_source || task.source || "-" },
  creator: { label: "创建人", value: (task) => taskUserDisplayName(task.created_by) },
  distributor: { label: "分配人", value: (task) => taskUserDisplayName(task.distributor_id || task.assigned_by) },
  follower: { label: "关注人", value: () => "-" },
  "created-at": { label: "创建时间", value: (task) => formatTaskDate(task.created_at) },
  "completed-at": { label: "完成时间", value: (task) => formatTaskDate(task.completed_at) },
  "updated-at": { label: "更新时间", value: (task) => formatTaskDate(task.updated_at) },
  "task-id": { label: "任务 ID", value: (task) => String(task.id || "-") },
};
```

`renderTaskFieldConfiguration()` 从 `taskFieldOrder` 获得字段顺序，将 `taskFieldVisibility` 中的字段组成 `activeItems`，其余字段组成 `inactiveItems`，并更新每个按钮的 `aria-pressed`、`aria-label` 和图标。

- [ ] **Step 4: 将任务表格渲染改为动态列**

```js
function renderTaskTable(tasks) {
  const visibleFieldKeys = taskFieldOrder.filter((fieldKey) => taskFieldVisibility.has(fieldKey));
  elements.taskTableHead.innerHTML = `<tr><th>任务标题</th>${visibleFieldKeys.map((fieldKey) => `<th data-task-field-key="${fieldKey}">${taskFieldDefinitions[fieldKey].label}</th>`).join("")}</tr>`;
  elements.taskRows.innerHTML = tasks.map((task) => {
    const taskList = state.taskLists.find((item) => Number(item.id) === Number(task.task_list_id));
    return `<tr class="click-row" data-task-id="${task.id}"><td>${escapeHTML(task.title)}</td>${visibleFieldKeys.map((fieldKey) => `<td data-task-field-key="${fieldKey}">${escapeHTML(taskFieldDefinitions[fieldKey].value(task, taskList))}</td>`).join("")}</tr>`;
  }).join("") || emptyRow(visibleFieldKeys.length + 1, "暂无任务");
}
```

将现有 `renderTasks(tasks)` 委托给 `renderTaskTable(tasks)`，并保留任务行点击打开详情的绑定。

- [ ] **Step 5: 处理眼睛点击与拖拽排序**

```js
on(elements.taskFieldConfigList, "click", (event) => {
  const button = event.target.closest("[data-task-field-visibility]");
  const item = button?.closest(".task-field-config-item[data-task-field-key]");
  if (!item) return;
  const fieldKey = item.dataset.taskFieldKey;
  if (taskFieldVisibility.has(fieldKey)) taskFieldVisibility.delete(fieldKey);
  else taskFieldVisibility.add(fieldKey);
  renderTaskFieldConfiguration();
  renderTasks(state.tasks);
});
```

更新 `applyTaskFieldOrder()`：先更新 `taskFieldOrder`，再调用 `renderTaskFieldConfiguration()` 和 `renderTasks(state.tasks)`；不再直接重排旧表头/单元格节点。

- [ ] **Step 6: 运行完整自动化回归和语法检查**

Run: `node --test frontend/tests/ui-design-system.test.mjs; node --check frontend/app.js; git diff --check`

Expected: 三条命令均以退出码 0 完成。

### Task 3: 验收字段显隐

**Files:**

- Verify: `frontend/index.html`, `frontend/app.js`, `frontend/styles-ui-system.css`

- [ ] **Step 1: 关闭一个已开启字段**

点击“负责人”的眼睛。确认负责人从表头和任务行消失，且该字段移动到配置列表底部的关闭字段区。

- [ ] **Step 2: 开启一个已关闭字段**

点击“任务来源”的划线眼睛。确认该字段移动到开启字段区，并在任务标题之后出现在表头和任务行中；无数据的任务单元格显示 `-`。

- [ ] **Step 3: 运行最终回归**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 测试退出码为 0，拖拽排序、字段库弹出和任务创建入口均不受影响。
