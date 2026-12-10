# 任务详情编辑器点击空白保存 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务详情中的所有点按编辑字段统一支持点击空白保存，并在字段切换和抽屉关闭前可靠等待保存结果。

**Architecture:** 扩展现有 `taskEditSession`，让一次提交返回可复用的 `Promise<boolean>`，其中 `true` 表示保存或无变化关闭成功，`false` 表示校验或请求失败。任务详情主字段与子任务标题共用该会话；字段选择仍立即保存，字段切换和遮罩关闭则等待当前提交成功后继续。

**Tech Stack:** Vanilla JavaScript、DOM 事件委托、现有 REST PATCH 接口、Node.js 内置测试运行器。

---

### Task 1: 让共享编辑会话返回可去重的保存结果

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:8588-8639`
- Modify: `frontend/app.js:1883-1905`

- [ ] **Step 1: 添加共享 Promise 的失败测试**

在 `frontend/tests/ui-design-system.test.mjs` 的 `task editors share Enter, blank-click, and Escape submit lifecycle` 附近新增行为测试：

```js
test("task edit session reuses one pending commit and reports its result", async () => {
  const beginBody = extractFunctionBody(appJs, /function\s+beginTaskEditSession\s*\([^)]*\)\s*\{/);
  const commitBody = extractFunctionBody(appJs, /function\s+commitTaskEditSession\s*\([^)]*\)\s*\{/);
  const createHarness = new Function(`
    return function createHarness(commitResult) {
      let taskEditSession = null;
      let calls = 0;
      function beginTaskEditSession(root, { commit, cancel }) {${beginBody}}
      function commitTaskEditSession(reason = "outside") {${commitBody}}
      const root = { isConnected: true };
      beginTaskEditSession(root, {
        commit: async () => { calls += 1; return commitResult; },
        cancel() {},
      });
      return { commitTaskEditSession, calls: () => calls };
    };
  `)();
  const harness = createHarness(true);
  const first = harness.commitTaskEditSession("selection");
  const second = harness.commitTaskEditSession("outside");
  const third = harness.commitTaskEditSession("blur");
  assert.equal(first, second);
  assert.equal(first, third);
  assert.equal(await first, true);
  assert.equal(harness.calls(), 1);
});
```

- [ ] **Step 2: 运行测试并确认 RED**

Run:

```powershell
node --test --test-reporter=spec --test-name-pattern "task edit session reuses one pending commit" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，因为当前 `commitTaskEditSession()` 只返回布尔值并且每次都直接调用 `session.commit()`。

- [ ] **Step 3: 最小实现 Promise 去重**

将共享会话改为：

```js
function beginTaskEditSession(root, { commit, cancel }) {
  if (!root || typeof commit !== "function" || typeof cancel !== "function") return;
  taskEditSession = { root, commit, cancel, commitPromise: null };
}

function endTaskEditSession() {
  taskEditSession = null;
}

function commitTaskEditSession(reason = "outside") {
  const session = taskEditSession;
  if (!session || !session.root?.isConnected) return null;
  if (session.commitPromise) return session.commitPromise;
  session.commitPromise = Promise.resolve()
    .then(() => session.commit(reason))
    .then((result) => result !== false)
    .catch(() => false)
    .finally(() => {
      if (taskEditSession === session) session.commitPromise = null;
    });
  return session.commitPromise;
}
```

保留 `null` 作为“没有活动会话”，从而不破坏现有 `if (!commitTaskEditSession(...))` 回退分支。

- [ ] **Step 4: 运行专项测试并确认 GREEN**

```powershell
node --test --test-reporter=spec --test-name-pattern "task edit session reuses one pending commit|task editors share Enter" frontend/tests/ui-design-system.test.mjs
```

Expected: 2 tests pass。

### Task 2: 让主任务字段提交返回成功或失败，并串行切换编辑器

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:8588-8640`
- Modify: `frontend/app.js:9141-9212`
- Modify: `frontend/app.js:9420-9571`
- Modify: `frontend/app.js:10161-10333`

- [ ] **Step 1: 添加字段切换和失败保留测试**

新增测试，要求保存失败阻止下一个编辑器打开，成功后才调用打开函数：

```js
test("task detail editor switching waits for the active save", async () => {
  const transitionBody = extractFunctionBody(
    appJs,
    /async\s+function\s+openTaskDetailEditorAfterCommit\s*\([^)]*\)\s*\{/,
  );
  const createTransition = new Function(
    "taskEditSession",
    "commitTaskEditSession",
    `return async function openTaskDetailEditorAfterCommit(openEditor) {${transitionBody}};`,
  );
  let opened = 0;
  const rejected = createTransition({ root: {} }, async () => false);
  assert.equal(await rejected(() => { opened += 1; }), false);
  assert.equal(opened, 0);
  const accepted = createTransition({ root: {} }, async () => true);
  assert.equal(await accepted(() => { opened += 1; }), true);
  assert.equal(opened, 1);
});
```

同时加入结构断言：`saveTaskDetailField`、任务标题保存和描述保存的成功路径返回 `true`，校验或异常路径返回 `false`。

- [ ] **Step 2: 运行测试并确认 RED**

```powershell
node --test --test-reporter=spec --test-name-pattern "task detail editor switching waits" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，因为 `openTaskDetailEditorAfterCommit()` 尚不存在。

- [ ] **Step 3: 让字段保存明确返回布尔结果**

将 `saveTaskDetailField()` 完整替换为：

```js
async function saveTaskDetailField(taskID, field, source) {
  if (!taskID || !field || !source) return false;
  const value = source.multiple
    ? Array.from(source.selectedOptions, (option) => Number(option.value)).filter(Boolean)
    : field === "assignee_id" || field === "task_list_id"
      ? Number(source.value) || 0
      : source.value;
  source.disabled = true;
  try {
    const result = await api(`/api/v1/tasks/${taskID}/fields`, {
      method: "PATCH",
      body: { [field]: value },
    });
    state.tasks = state.tasks.map((task) => Number(task.id) === Number(taskID) ? result.task : task);
    renderTasks(state.tasks);
    if (state.taskDetail?.task && Number(state.taskDetail.task.id) === Number(taskID)) {
      state.taskDetail.task = result.task;
    }
    saveTaskCenterBootstrapCache();
    endTaskEditSession();
    await refreshTaskDetailDrawer(taskID);
    return true;
  } catch (error) {
    source.disabled = false;
    source.focus?.();
    writeLog(error.message || "任务字段保存失败", true);
    return false;
  }
}
```

任务标题编辑器中的 `save` 完整替换为：

```js
const save = async () => {
  const title = input.value.trim();
  if (saving) return taskEditSession?.commitPromise ?? false;
  if (!title) {
    input.setAttribute("aria-invalid", "true");
    input.focus();
    return false;
  }
  if (title === task.title) {
    endTaskEditSession();
    renderTaskDetailDrawer(state.taskDetail);
    return true;
  }
  saving = true;
  input.disabled = true;
  try {
    const result = await api(`/api/v1/tasks/${taskID}/title`, {
      method: "PATCH",
      body: { title },
    });
    state.tasks = state.tasks.map((item) => Number(item.id) === taskID ? result.task : item);
    state.taskDetail.task = result.task;
    saveTaskCenterBootstrapCache();
    endTaskEditSession();
    await refreshTaskDetailDrawer(taskID);
    return true;
  } catch (error) {
    saving = false;
    input.disabled = false;
    input.focus();
    writeLog(error.message || "任务标题保存失败", true);
    return false;
  }
};
```

描述编辑器中的 `save` 完整替换为：

```js
const save = async () => {
  if (saving) return taskEditSession?.commitPromise ?? false;
  const description = textarea.value;
  if (description === (task.description || "")) {
    endTaskEditSession();
    renderTaskDetailDrawer(state.taskDetail);
    return true;
  }
  saving = true;
  textarea.disabled = true;
  try {
    return await saveTaskDetailField(task.id, "description", textarea);
  } finally {
    saving = false;
  }
};
```

同时把 `beginTaskDetailFieldEdit()` 和 `beginTaskDetailHeaderStatusEdit()` 会话的 `commit` 回调改为 `return saveTaskDetailField(...)`；无变化关闭后显式 `return true`，让所有任务详情会话都遵循相同结果约定。

- [ ] **Step 4: 添加并使用串行切换助手**

在任务详情编辑函数附近加入：

```js
async function openTaskDetailEditorAfterCommit(openEditor) {
  if (typeof openEditor !== "function") return false;
  if (taskEditSession) {
    const saved = await commitTaskEditSession("switch");
    if (!saved) return false;
  }
  openEditor();
  return true;
}
```

在任务详情点击委托中，对任务标题、紧凑字段和描述入口捕获稳定标识，再异步打开刷新后的节点：

```js
const titleButton = event.target.closest("[data-task-detail-title]");
if (titleButton) {
  const taskID = Number(titleButton.dataset.taskId);
  void openTaskDetailEditorAfterCommit(() => {
    const freshButton = taskDetailDrawer?.querySelector(`[data-task-detail-title][data-task-id="${taskID}"]`);
    if (freshButton) beginTaskDetailTitleEdit(freshButton);
  });
  return;
}

const fieldEditButton = event.target.closest("[data-task-detail-edit-field]");
if (fieldEditButton) {
  const field = fieldEditButton.dataset.taskDetailEditField;
  void openTaskDetailEditorAfterCommit(() => beginTaskDetailFieldEdit(field));
  return;
}

const descriptionButton = event.target.closest("[data-task-detail-description]");
if (descriptionButton) {
  void openTaskDetailEditorAfterCommit(() => {
    const freshButton = taskDetailDrawer?.querySelector("[data-task-detail-description]");
    if (freshButton) beginTaskDetailDescriptionEdit(freshButton);
  });
  return;
}
```

- [ ] **Step 5: 运行专项测试并确认 GREEN**

```powershell
node --test --test-reporter=spec --test-name-pattern "task detail editor switching waits|task editors share Enter" frontend/tests/ui-design-system.test.mjs
```

Expected: all matching tests pass。

### Task 3: 将子任务标题接入共享编辑会话

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:8870-9427`
- Modify: `frontend/app.js:9262-9350`
- Modify: `frontend/app.js:9600-9767`
- Modify: `frontend/app.js:10425-10520`

- [ ] **Step 1: 添加子任务共享会话失败测试**

新增结构和行为断言：

```js
test("task detail subtask title uses the shared blank-save session", () => {
  assert.match(appJs, /function\s+registerTaskDetailSubtaskEditSession\s*\(/);
  assert.match(
    appJs,
    /registerTaskDetailSubtaskEditSession[\s\S]*?beginTaskEditSession[\s\S]*?commit:\s*saveTaskDetailSubtaskTitle/,
  );
  assert.doesNotMatch(appJs, /function\s+saveTaskDetailSubtaskEditOnBlankClick\s*\(/);
  assert.doesNotMatch(
    appJs,
    /document\.addEventListener\(["']click["'][\s\S]{0,250}saveTaskDetailSubtaskEditOnBlankClick/,
  );
});
```

补充断言：未修改的子任务标题退出编辑但不调用 `queueTaskDetailSubtaskEditSave()`；空标题返回 `false` 并保持输入焦点。

- [ ] **Step 2: 运行测试并确认 RED**

```powershell
node --test --test-reporter=spec --test-name-pattern "subtask title uses the shared blank-save session" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，因为子任务仍使用独立的 document click 保存器。

- [ ] **Step 3: 注册子任务共享会话**

加入注册函数，并在 `renderTaskDetailDrawer()` 完成 HTML 渲染后调用：

```js
function registerTaskDetailSubtaskEditSession() {
  const taskID = Number(taskDetailSubtaskEditDraft.taskID);
  if (!taskID) return;
  const root = taskDetailDrawer?.querySelector(`[data-task-detail-subtask-row][data-task-id="${taskID}"]`);
  if (!root) return;
  beginTaskEditSession(root, {
    commit: saveTaskDetailSubtaskTitle,
    cancel: () => {
      resetTaskDetailSubtaskEditDraft();
      endTaskEditSession();
      renderTaskDetailDrawer(state.taskDetail);
    },
  });
}
```

`renderTaskDetailDrawer()` 在 `innerHTML`、评论控件渲染之后调用 `registerTaskDetailSubtaskEditSession()`，确保每次日期/负责人面板重绘后会话根节点仍指向当前 DOM。

- [ ] **Step 4: 处理未修改标题与校验结果**

更新标题保存函数：

```js
function saveTaskDetailSubtaskTitle() {
  const source = taskDetailDrawer?.querySelector("[data-task-detail-subtask-edit-title]");
  taskDetailSubtaskEditDraft.title = String(source?.value ?? taskDetailSubtaskEditDraft.title);
  const title = taskDetailSubtaskEditDraft.title.trim();
  if (!title || !source) {
    source?.setAttribute("aria-invalid", "true");
    source?.focus();
    return Promise.resolve(false);
  }
  const current = (state.taskDetail?.subtasks || [])
    .find((item) => Number(item.id) === Number(taskDetailSubtaskEditDraft.taskID));
  if (title === String(current?.title || "").trim()) {
    resetTaskDetailSubtaskEditDraft();
    endTaskEditSession();
    renderTaskDetailDrawer(state.taskDetail);
    return Promise.resolve(true);
  }
  return queueTaskDetailSubtaskEditSave("title", title);
}
```

在 `drainTaskDetailSubtaskEditSaves()` 完成最后一次渲染与焦点处理后返回 `unresolvedFailures.size === 0`，让保存队列把失败传递给共享会话。将委托 `focusout` 中的直接调用替换为 `commitTaskEditSession("blur")`。删除 `saveTaskDetailSubtaskEditOnBlankClick()` 及其 document click 调用，保留新增子任务表单自己的空白处理。

- [ ] **Step 5: 运行子任务回归并确认 GREEN**

```powershell
node --test --test-reporter=spec --test-name-pattern "task detail subtask" frontend/tests/ui-design-system.test.mjs
```

Expected: all matching tests pass；旧的独立空白保存断言已替换为共享会话断言。

### Task 4: 点击空白或遮罩时等待保存，失败时保持抽屉

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:8588-8640`
- Modify: `frontend/tests/ui-design-system.test.mjs:7680-7780`
- Modify: `frontend/app.js:10092-10098`
- Modify: `frontend/app.js:10513-10520`

- [ ] **Step 1: 添加遮罩保存时序失败测试**

新增行为测试：

```js
test("task detail backdrop waits for save before closing", async () => {
  const closeBody = extractFunctionBody(
    appJs,
    /async\s+function\s+closeTaskDetailDrawerAfterCommit\s*\([^)]*\)\s*\{/,
  );
  const events = [];
  const closeAfterCommit = new Function(
    "commitTaskEditSession",
    "closeTaskDetailDrawer",
    `return async function closeTaskDetailDrawerAfterCommit(reason = "backdrop") {${closeBody}};`,
  );
  const rejected = closeAfterCommit(async () => false, () => events.push("close"));
  assert.equal(await rejected(), false);
  assert.deepEqual(events, []);
  const accepted = closeAfterCommit(async () => true, () => events.push("close"));
  assert.equal(await accepted(), true);
  assert.deepEqual(events, ["close"]);
});
```

- [ ] **Step 2: 运行测试并确认 RED**

```powershell
node --test --test-reporter=spec --test-name-pattern "backdrop waits for save" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，因为当前遮罩点击立即关闭抽屉。

- [ ] **Step 3: 等待保存结果后关闭**

新增可单测的关闭助手，并让遮罩处理调用它：

```js
async function closeTaskDetailDrawerAfterCommit(reason = "backdrop") {
  const result = await commitTaskEditSession(reason);
  if (result === false) return false;
  closeTaskDetailDrawer();
  return true;
}

on(taskDetailBackdrop, "click", () => {
  if (taskDetailBackdrop) void closeTaskDetailDrawerAfterCommit("backdrop");
});
```

将全局空白处理保持为以下完整逻辑，Promise 去重保证随后发生的 `blur` 或遮罩 `click` 复用同一次请求：

```js
document.addEventListener("pointerdown", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const session = taskEditSession;
  if (!target || !session || session.root?.contains(target)) return;
  if (target.closest("button, a, input, select, textarea, [contenteditable=\"true\"], [role=\"button\"], [role=\"option\"]")) return;
  void commitTaskEditSession("outside");
});
```

- [ ] **Step 4: 运行字段切换、子任务和遮罩专项测试**

```powershell
node --test --test-reporter=spec --test-name-pattern "task edit session|task detail editor switching|task detail subtask|backdrop waits for save" frontend/tests/ui-design-system.test.mjs
```

Expected: all matching tests pass。

### Task 5: 更新资源版本并完成完整验证

**Files:**
- Modify: `frontend/index.html:10,2803`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 添加资源版本失败断言**

把本功能相关缓存版本期望改为：

```js
const taskDetailBlankSaveAssetVersion = "20260806-task-detail-blank-save-v1";
```

断言 `styles-ui-system.css` 和 `app.js` 均使用该版本，确保浏览器不会继续执行旧保存逻辑。

- [ ] **Step 2: 运行资源测试并确认 RED**

```powershell
node --test --test-reporter=spec --test-name-pattern "asset|deployment|cache" frontend/tests/ui-design-system.test.mjs
```

Expected: 至少一个测试因 HTML 仍为 `20260806-task-detail-subtask-save-v2` 而失败。

- [ ] **Step 3: 更新 HTML 资源查询参数**

在 `frontend/index.html` 中改为：

```html
<link rel="stylesheet" href="/styles-ui-system.css?v=20260806-task-detail-blank-save-v1" />
<script src="/app.js?v=20260806-task-detail-blank-save-v1"></script>
```

同步更新测试文件中的旧精确版本字符串，不改动其他资源路径。

- [ ] **Step 4: 运行语法和专项验证**

```powershell
node --check frontend/app.js
node --test --test-reporter=spec --test-name-pattern "task edit session|task detail editor switching|task detail subtask|backdrop waits for save|asset|deployment|cache" frontend/tests/ui-design-system.test.mjs
```

Expected: syntax exits 0；all matching tests pass。

- [ ] **Step 5: 运行完整前端回归**

```powershell
node --test --test-reporter=dot frontend/tests/*.test.mjs
```

Expected: exit 0，测试总数不少于当前基线 192。

- [ ] **Step 6: 检查差异质量**

```powershell
git diff --check -- frontend/app.js frontend/index.html frontend/tests/ui-design-system.test.mjs
git status --short -- frontend/app.js frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Expected: `git diff --check` exit 0；状态只反映本工作区已有修改和本计划涉及文件。由于 `frontend/app.js` 当前包含未提交的用户工作，本实施默认保留为未暂存工作区修改，不创建实现提交。
