# 隐藏“未设置”任务分组标题实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 移除任务表格中缺少分组字段值时的“未设置”标题行，同时保留这些任务的可见任务行。

**Architecture:** 继续使用现有 `groupTasksByTaskCenterMode` 与 `renderTaskGroupRows` 两阶段渲染。将空分组值标准化为空字符串；渲染器已对空标签省略标题行，因此缺少分组值的任务会放入无标题桶，其他有值分组维持原有标题和顺序。

**Tech Stack:** 原生 JavaScript、HTML 表格渲染、Node 内置测试运行器。

---

### Task 1: 建立“未设置”标题隐藏的失败回归测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:645-999`

- [ ] **Step 1: 修改分组数据的期望值**

将“按当前字段分组”的测试中所有缺少字段值的期望分组标签从 `"未设置"` 改为 `""`，但保留每个任务 ID 和首次出现顺序。例如自定义分组应断言：

```js
["custom-group", [["Release", ["first", "second"]], ["", ["third", "fifth", "sixth", "seventh"]], ["Follow-up", ["fourth"]]]],
```

这证明缺少 `task.custom_group` 的任务仍在同一个桶中，而不是被过滤掉。

- [ ] **Step 2: 添加无标题任务行的渲染断言**

在 `renderTaskGroupRows` 的测试中加入一个空标签桶，验证任务行存在且生成的 HTML 不包含 `未设置` 或对应的 `task-group-heading-row`：

```js
const unsetRows = renderTaskGroupRows(
  [{ label: "", tasks: [{ id: "unset" }] }],
  ["assignee", "start-at", "due-at"],
  (task) => `<tr data-task-id="${task.id}"></tr>`,
  escapeHTMLForGrouping,
);
assert.doesNotMatch(unsetRows, /task-group-heading-row|未设置/);
assert.match(unsetRows, /<tr data-task-id="unset"><\/tr>/);
```

- [ ] **Step 3: 运行聚焦测试并确认 RED**

运行：

```powershell
node --test --test-name-pattern="task center groups rows" frontend/tests/ui-design-system.test.mjs
```

预期：测试因当前 `taskGroupValue` 返回“未设置”而失败；不得因为测试语法或测试环境错误失败。

### Task 2: 以最小逻辑隐藏未设置标题

**Files:**
- Modify: `frontend/app.js:6014-6019`
- Test: `frontend/tests/ui-design-system.test.mjs:645-999`

- [ ] **Step 1: 将空分组值映射为无标题标签**

把 `taskGroupValue` 的最后一行改为：

```js
return normalized && normalized !== "-" ? normalized : "";
```

不要修改 `groupTasksByTaskCenterMode`、`renderTaskGroupRows`、顶部“分组：自定义分组”控件或任务数据。现有渲染器已经在 `group.label` 为空时跳过标题并渲染所有 `group.tasks`。

- [ ] **Step 2: 运行聚焦测试并确认 GREEN**

运行：

```powershell
node --test --test-name-pattern="task center groups rows" frontend/tests/ui-design-system.test.mjs
```

预期：通过；有分组值的标题仍保留，空分组任务行仍存在，HTML 中不再出现“未设置”标题。

- [ ] **Step 3: 运行完整前端验证**

运行：

```powershell
node --test frontend/tests/*.test.mjs
node --check frontend/app.js
git diff --check
```

预期：全部命令退出码为 0；`git diff --check` 允许行尾转换警告，但不得有空白错误。

### Task 3: 交付前范围复核

**Files:**
- Review: `frontend/app.js:6014-6040`
- Review: `frontend/tests/ui-design-system.test.mjs:645-999`

- [ ] **Step 1: 审查用户可见行为**

确认：

- 选择“自定义分组”时，缺少自定义分组值的任务仍显示；
- 这些任务前不再有“未设置”标题；
- 负责人、开始时间、截止时间、创建人、任务来源等其他分组模式也采用相同无标题规则；
- 选择“无分组”仍保持原有所有任务单一无标题列表的行为。

- [ ] **Step 2: 确认没有越界修改**

确认本次只改变 `taskGroupValue` 的空值标签和对应测试，不修改任务 API、任务数据、任务清单、顶部菜单的当前选项或默认选择。
