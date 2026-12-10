# 任务中心快速创建行 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将任务中心“+ 新建任务”改为参考图的列表内快速创建行，并继续使用现有任务创建接口。

**Architecture:** 在任务表格中增加独立的快速创建 `tbody`，由 `renderTaskTable` 根据当前可见字段动态渲染，确保字段显隐和列宽规则不受影响。应用脚本将行内草稿状态、提交和取消逻辑与已有 `/api/v1/projects/:id/tasks` 请求共用；旧完整弹窗保留但不再由任务中心按钮触发。

**Tech Stack:** 原生 HTML、CSS、JavaScript、Node 内置测试运行器。

---

### Task 1: 为快速创建入口写失败测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入失败测试，要求任务表保留独立快速创建行容器及按钮入口**

```js
test("task center opens an inline quick-create row instead of the task modal", () => {
  assert.match(uncommentedHtml, /<tbody\b[^>]*\bid=["']taskQuickCreateRows["'][^>]*><\/tbody>/i);
  assert.match(appJs, /\[data-open-task-create\][\s\S]*?openTaskQuickCreateRow/);
  assert.doesNotMatch(
    appJs.match(/\$\$\(\[\"\[data-open-task-create\][\s\S]*?\}\);/)?.[0] ?? "",
    /openTaskCreator/,
  );
});
```

- [ ] **Step 2: 运行失败测试**

Run: `node --test --test-name-pattern='task center opens an inline quick-create row' frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为目前没有 `taskQuickCreateRows` 和 `openTaskQuickCreateRow`。

### Task 2: 增加快速创建行结构与视觉样式

**Files:**
- Modify: `frontend/index.html:1082-1094`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 在任务表格的普通任务 tbody 前增加快速创建 tbody**

```html
<tbody id="taskQuickCreateRows" hidden></tbody>
<tbody id="taskRows"></tbody>
```

- [ ] **Step 2: 添加与参考图一致的行内结构样式**

```css
.task-quick-create-row > td {
  height: 46px;
  padding: 0 8px;
  background: #E8F0FF;
}
.task-quick-create-title {
  width: 100%;
  height: 46px;
  padding: 0 8px;
  border: 1px solid #246BFD;
  outline: none;
}
.task-quick-create-date {
  display: inline-grid;
  width: 100%;
  height: 34px;
  place-items: center;
}
```

- [ ] **Step 3: 运行入口测试，确认仍然失败于行为实现**

Run: `node --test --test-name-pattern='task center opens an inline quick-create row' frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为按钮还未调用快速创建函数。

### Task 3: 实现草稿渲染、日期控件、提交与取消

**Files:**
- Modify: `frontend/app.js:333-350`
- Modify: `frontend/app.js:945-947`
- Modify: `frontend/app.js:3180-3255`
- Modify: `frontend/app.js:6344-6380`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 新增 DOM 引用和草稿状态**

```js
taskQuickCreateRows: $("#taskQuickCreateRows"),
let taskQuickCreateOpen = false;
```

- [ ] **Step 2: 写入快速创建行渲染函数，令行内单元格匹配当前可见列**

```js
function renderTaskQuickCreateRow(visibleFieldKeys) {
  if (!elements.taskQuickCreateRows) return;
  elements.taskQuickCreateRows.hidden = !taskQuickCreateOpen;
  if (!taskQuickCreateOpen) {
    elements.taskQuickCreateRows.innerHTML = "";
    return;
  }
  elements.taskQuickCreateRows.innerHTML = `
    <tr class="task-quick-create-row">
      <td><input id="taskQuickCreateTitle" class="task-quick-create-title" placeholder="输入标题，回车确认" /></td>
      ${visibleFieldKeys.map((key) => renderTaskQuickCreateField(key)).join("")}
    </tr>`;
}
```

- [ ] **Step 3: 将按钮入口改为打开行内草稿并聚焦标题**

```js
function openTaskQuickCreateRow() {
  if (!Number.isInteger(Number(state.activeProjectId)) || Number(state.activeProjectId) <= 0) {
    writeLog("请先选择有效项目", true);
    return;
  }
  taskQuickCreateOpen = true;
  renderTaskTable(state.tasks);
  $("#taskQuickCreateTitle")?.focus();
}
$$('[data-open-task-create]').forEach((button) => {
  button.addEventListener("click", openTaskQuickCreateRow);
});
```

- [ ] **Step 4: 实现 Enter 提交、Escape/失焦取消与已有 API 请求复用**

```js
on(document, "keydown", async (event) => {
  const titleInput = event.target.closest("#taskQuickCreateTitle");
  if (!titleInput) return;
  if (event.key === "Escape") {
    event.preventDefault();
    taskQuickCreateOpen = false;
    renderTaskTable(state.tasks);
  }
  if (event.key === "Enter") {
    event.preventDefault();
    await createQuickTask(titleInput.value);
  }
});
```

`createQuickTask` 必须校验非空标题、开始日期不晚于截止日期，调用既有 `POST /api/v1/projects/${projectID}/tasks`，成功后调用 `refreshProjectWork()` 并关闭草稿；失败时保持草稿数据。

- [ ] **Step 5: 更新渲染入口，使每次表头或字段配置重绘均保留已打开的快速创建行**

```js
renderTaskQuickCreateRow(visibleFieldKeys);
initializeGlobalColumnResizers(elements.taskTable);
```

- [ ] **Step 6: 扩充测试，覆盖 Enter、空标题、取消和现有弹窗不再由按钮打开**

```js
assert.match(appJs, /event\.key === ["']Enter["'][\s\S]*?createQuickTask/);
assert.match(appJs, /title\.trim\(\)[\s\S]*?return/);
assert.match(appJs, /event\.key === ["']Escape["'][\s\S]*?taskQuickCreateOpen\s*=\s*false/);
assert.doesNotMatch(openTaskButtons, /openTaskCreator/);
```

- [ ] **Step 7: 运行快速创建相关测试**

Run: `node --test --test-name-pattern='quick-create|inline quick-create|task center opens' frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

### Task 4: 更新资源版本并完成回归验证

**Files:**
- Modify: `frontend/index.html:10`
- Modify: `frontend/index.html:2819`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 将样式和脚本 query 版本统一更新为新的快速创建版本，并更新固定版本断言。**

```html
<link rel="stylesheet" href="/styles-ui-system.css?v=20260729-task-inline-quick-create" />
<script src="/app.js?v=20260729-task-inline-quick-create"></script>
```

- [ ] **Step 2: 运行全量验证**

Run: `node --test frontend/tests/*.test.mjs; node --check frontend/app.js; git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: 全部通过；无语法错误；无空白错误。
