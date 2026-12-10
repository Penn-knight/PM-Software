# 新建任务弹窗 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务列表的“+ 新建任务”打开居中弹窗，在保留全部既有字段和创建 API 的同时，于创建成功后关闭弹窗并回到刷新后的任务列表。

**Architecture:** 把当前唯一的 `taskForm` 从 `task-create` 标签面板迁移到新的 `taskCreateModal`，避免复制表单、提交监听器或接口调用。页头按钮改用专门的 `data-open-task-create` 钩子；`openTaskCreator()` 负责重置表单、同步项目默认值和显示弹窗，既有任务提交监听器负责关闭弹窗、刷新数据和显示 `task-list`。

**Tech Stack:** 静态 HTML、CSS 设计令牌、原生 JavaScript、Node.js `node:test`。

---

## File structure

- `frontend/index.html` — 任务页头打开标记、移除旧任务创建面板、定义包含唯一 `taskForm` 的模态框。
- `frontend/app.js` — 任务创建弹窗元素、打开函数、触发器绑定，以及成功提交后的弹窗关闭。
- `frontend/styles-ui-system.css` — 任务创建弹窗的宽度、字段网格和页脚对齐；复用全局模态与按钮令牌。
- `frontend/tests/ui-design-system.test.mjs` — 任务列表打开行为、单一表单、可访问性、关闭和提交路径的 DOM/CSS/JS 回归契约。

### Task 1: 建立任务创建弹窗的红灯契约

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:384-450`
- Modify: `frontend/tests/ui-design-system.test.mjs:825-875`

- [ ] **Step 1: 将任务页头测试改为要求专用弹窗打开钩子，并移除旧标签面板断言。**

  In `test("task center renders only the requested task list workspace")`, remove `taskCreatePanelStart`, `taskCreatePanelEnd`, and `taskCreatePanel`. Replace the current action-group assertion and the `taskForm` assertion with:

  ```js
  assert.match(
    taskListPanel,
    /<div class="task-list-actions">\s*<button class="table-field-config-button" type="button" aria-label="字段配置">[\s\S]*?<\/button>\s*<button class="primary-button" data-open-task-create type="button">\+ 新建任务<\/button>\s*<\/div>/,
    "task list actions must open the new-task modal after the visual-only field-config control",
  );
  assert.doesNotMatch(
    taskListPanel,
    /data-tab="task-create"/,
    "the page-header new-task action must not navigate to the removed task-create tab",
  );
  assert.doesNotMatch(
    taskView,
    /data-tab-panel="task-create"/,
    "the old standalone task-create panel must be removed",
  );
  ```

- [ ] **Step 2: Add the failing modal DOM, CSS, and JavaScript contract test immediately after the task-list workspace test.**

  ```js
  test("task center creates tasks in one accessible modal and returns to the refreshed list", () => {
    const taskModalStart = uncommentedHtml.indexOf('<div id="taskCreateModal"');
    const nextModalStart = uncommentedHtml.indexOf('<div id="projectCreateModal"', taskModalStart);
    const taskModal = uncommentedHtml.slice(taskModalStart, nextModalStart);
    const taskFormOccurrences = [...uncommentedHtml.matchAll(/<form id="taskForm"/g)].length;
    const modalBlocks = declarationsForExactSelector(
      uncommentedSystemCss,
      "body.ui-a-theme .task-create-modal-box",
    );
    const formBlocks = declarationsForExactSelector(
      uncommentedSystemCss,
      "body.ui-a-theme .task-create-modal-form",
    );

    assert.match(
      taskModal,
      /<div id="taskCreateModal" class="modal-overlay" hidden>[\s\S]*?<div class="modal-box is-wide task-create-modal-box" role="dialog" aria-modal="true" aria-labelledby="taskCreateModalTitle">/,
      "new tasks must use the shared accessible modal overlay",
    );
    assert.match(taskModal, /<h3 id="taskCreateModalTitle">新建任务<\/h3>/);
    assert.equal(taskFormOccurrences, 1, "task creation must retain exactly one authoritative taskForm");
    assert.match(
      taskModal,
      /<form id="taskForm" class="modal-body form-grid task-create-modal-form">[\s\S]*?name="project_id"[\s\S]*?name="assignee_id"[\s\S]*?name="title"[\s\S]*?name="description"[\s\S]*?name="type"[\s\S]*?name="priority"/,
      "the modal taskForm must retain every existing task field",
    );
    assert.match(
      taskModal,
      /<button type="button" class="modal-btn-cancel" data-modal-close="taskCreateModal">取消<\/button>/,
      "task creation modal must expose the shared cancel action",
    );
    assert.match(taskModal, /type="submit" form="taskForm" class="modal-btn-save">创建任务<\/button>/);
    assert.ok(
      modalBlocks.some((block) => declarationValue(block, "max-width") === "760px"),
      "task creation modal must use the wide editor width",
    );
    assert.ok(
      formBlocks.some((block) =>
        declarationValue(block, "display") === "grid" &&
        declarationValue(block, "grid-template-columns") === "repeat(2, minmax(0, 1fr))" &&
        declarationValue(block, "gap") === "16px"),
      "task creation fields must use the two-column modal grid",
    );
    assert.match(
      appJs,
      /\$\$\("\[data-open-task-create\]"\)\.forEach\(\(button\) => \{[\s\S]*?button\.addEventListener\("click", openTaskCreator\)/,
      "new-task actions must use the dedicated modal opener",
    );
    assert.match(
      appJs,
      /function openTaskCreator\(\) \{[\s\S]*?elements\.taskForm\.reset\(\);[\s\S]*?setProjectIDDefaults\(state\.activeProjectId\);[\s\S]*?elements\.taskCreateModal\.hidden = false/,
      "opening the modal must reset the task form and restore the active project default",
    );
    assert.match(
      appJs,
      /on\(elements\.taskForm, "submit", async \(event\) => \{[\s\S]*?await refreshProjectWork\(\);[\s\S]*?elements\.taskCreateModal\.hidden = true;[\s\S]*?setTab\("task-list"\);/,
      "successful task creation must close the modal and return to the refreshed list",
    );
    assert.match(
      appJs,
      /\$\$\("\.modal-overlay"\)\.forEach\(\(overlay\) => \{[\s\S]*?e\.target === overlay[\s\S]*?overlay\.hidden = true/,
      "the shared overlay handler must continue to close task creation when its backdrop is clicked",
    );
  });
  ```

- [ ] **Step 3: Run the focused test file to prove the contract is red before production edits.**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: `FAIL` because the current task action still has `data-tab="task-create"`, the standalone `task-create` panel still exists, and `taskCreateModal`/`openTaskCreator`/task modal CSS do not yet exist. Failures must be assertions, not JavaScript syntax errors.

- [ ] **Step 4: Commit the red test contract.**

  ```powershell
  git add frontend/tests/ui-design-system.test.mjs
  git commit -m "test: define task create modal contract"
  ```

### Task 2: 迁移唯一表单到居中任务创建弹窗

**Files:**
- Modify: `frontend/index.html:918-1021`
- Modify: `frontend/index.html:2193-2292`
- Modify: `frontend/styles-ui-system.css:2583-2613`

- [ ] **Step 1: Replace the page-header navigation trigger with the modal-open trigger.**

  Replace the task list primary button:

  ```html
  <button class="primary-button" data-tab="task-create" type="button">+ 新建任务</button>
  ```

  with:

  ```html
  <button class="primary-button" data-open-task-create type="button">+ 新建任务</button>
  ```

- [ ] **Step 2: Remove the complete `data-tab-panel="task-create"` block.**

  Delete the block beginning with:

  ```html
  <div class="tab-panel" data-tab-panel="task-create">
  ```

  and ending immediately before the existing `data-tab-panel="task-status"` block. Do not delete or rename any input/select/textarea fields; they move unchanged into the modal in the next step.

- [ ] **Step 3: Insert the accessible modal directly after `bugCreateModal` and before `projectCreateModal`.**

  ```html
  <div id="taskCreateModal" class="modal-overlay" hidden>
    <div class="modal-box is-wide task-create-modal-box" role="dialog" aria-modal="true" aria-labelledby="taskCreateModalTitle">
      <div class="modal-head">
        <h3 id="taskCreateModalTitle">新建任务</h3>
      </div>
      <form id="taskForm" class="modal-body form-grid task-create-modal-form">
        <label>
          项目
          <select name="project_id" data-project-picker></select>
        </label>
        <label>
          指派给
          <select name="assignee_id">
            <option value="2">Alice</option>
            <option value="3">Bob</option>
          </select>
        </label>
        <label>
          标题
          <input name="title" placeholder="例如：实现任务状态流转" required />
        </label>
        <label>
          描述
          <textarea name="description" rows="4"></textarea>
        </label>
        <div class="inline-fields">
          <label>
            类型
            <select name="type">
              <option value="development">开发</option>
              <option value="requirement">需求</option>
              <option value="testing">测试</option>
              <option value="documentation">文档</option>
              <option value="other">其他</option>
            </select>
          </label>
          <label>
            优先级
            <select name="priority">
              <option value="P0">P0</option>
              <option value="P1" selected>P1</option>
              <option value="P2">P2</option>
              <option value="P3">P3</option>
            </select>
          </label>
        </div>
      </form>
      <div class="modal-foot task-create-modal-foot">
        <button type="button" class="modal-btn-cancel" data-modal-close="taskCreateModal">取消</button>
        <button type="submit" form="taskForm" class="modal-btn-save">创建任务</button>
      </div>
    </div>
  </div>
  ```

  The shared `[data-modal-close]` and `.modal-overlay` handlers already implement cancel and backdrop closing; do not add a duplicate listener or an unrequested close icon.

- [ ] **Step 4: Add task-specific semantic selectors to the existing shared modal layout rules.**

  Replace the relevant defect-only selectors with these groups, keeping every shown declaration:

  ```css
  body.ui-a-theme .defect-create-modal-box,
  body.ui-a-theme .task-create-modal-box {
    max-width: 760px;
  }

  body.ui-a-theme .defect-create-form,
  body.ui-a-theme .task-create-modal-form {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }

  body.ui-a-theme .defect-create-form > label,
  body.ui-a-theme .defect-create-form > .inline-fields,
  body.ui-a-theme .task-create-modal-form > label,
  body.ui-a-theme .task-create-modal-form > .inline-fields {
    min-width: 0;
  }

  body.ui-a-theme .defect-create-form > label:nth-of-type(3),
  body.ui-a-theme .defect-create-form > label:nth-of-type(4),
  body.ui-a-theme .defect-create-form > label:nth-of-type(5),
  body.ui-a-theme .defect-create-form > .inline-fields,
  body.ui-a-theme .task-create-modal-form > label:nth-of-type(3),
  body.ui-a-theme .task-create-modal-form > label:nth-of-type(4),
  body.ui-a-theme .task-create-modal-form > .inline-fields {
    grid-column: 1 / -1;
  }

  body.ui-a-theme .defect-create-form .inline-fields,
  body.ui-a-theme .task-create-modal-form .inline-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }

  body.ui-a-theme .defect-create-modal-foot,
  body.ui-a-theme .task-create-modal-foot {
    justify-content: flex-end;
  }
  ```

- [ ] **Step 5: Run the focused test file to turn the new contract green.**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: `PASS`; the task form is unique and modal-based, the old task-create panel is absent, and the page-header action no longer declares `data-tab="task-create"`.

### Task 3: Bind opening and successful completion to the existing task workflow

**Files:**
- Modify: `frontend/app.js:309-320`
- Modify: `frontend/app.js:876-884`
- Modify: `frontend/app.js:1703-1745`
- Modify: `frontend/app.js:2758-2771`

- [ ] **Step 1: Add the modal reference next to the existing task form element.**

  ```js
  taskForm: $("#taskForm"),
  taskCreateModal: $("#taskCreateModal"),
  taskEditForm: $("#taskEditForm"),
  ```

- [ ] **Step 2: Bind the dedicated task opener immediately after the generic tab binding.**

  ```js
  $$("[data-open-task-create]").forEach((button) => {
    button.addEventListener("click", openTaskCreator);
  });
  ```

- [ ] **Step 3: Add the opener near `openProjectCreator`.**

  ```js
  function openTaskCreator() {
    if (!elements.taskCreateModal || !elements.taskForm) {
      return;
    }
    elements.taskForm.reset();
    setProjectIDDefaults(state.activeProjectId);
    elements.taskCreateModal.hidden = false;
  }
  ```

- [ ] **Step 4: Hide the modal after the existing creation workflow completes.**

  In the existing `on(elements.taskForm, "submit", async (event) => { ... })` handler, insert the following after `await refreshProjectWork();` and before `setTab("task-list");`:

  ```js
  if (elements.taskCreateModal) {
    elements.taskCreateModal.hidden = true;
  }
  ```

  Keep the existing API request body, `event.currentTarget.reset()`, `setProjectIDDefaults(projectID)`, `refreshProjectWork()`, and `setTab("task-list")` unchanged.

- [ ] **Step 5: Run the focused suite and inspect the JavaScript change.**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  rg -n -C 3 'data-open-task-create|openTaskCreator|taskCreateModal|on\(elements\.taskForm' frontend/index.html frontend/app.js
  ```

  Expected: all tests pass; only `openTaskCreator()` opens the task modal, and the existing task submit handler hides it only after a successful API and refresh sequence.

- [ ] **Step 6: Commit the modal implementation.**

  ```powershell
  git add frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
  git commit -m "feat: open task creation in a modal"
  ```

### Task 4: Verify preserved behavior and final scope

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Verify the old task-create navigation and duplicate form are gone.**

  Run:

  ```powershell
  rg -n 'data-tab="task-create"|data-tab-panel="task-create"|<form id="taskForm"|taskCreateModal' frontend/index.html frontend/app.js
  ```

  Expected: no `data-tab="task-create"` or `data-tab-panel="task-create"`; exactly one `taskForm`, inside `taskCreateModal`; app code includes the modal reference, opener, and success close.

- [ ] **Step 2: Verify shared cancellation and unrelated task controls.**

  Run:

  ```powershell
  rg -n 'data-modal-close|\.modal-overlay|table-field-config-button|data-refresh-work' frontend/index.html frontend/app.js frontend/styles-ui-system.css
  ```

  Expected: `taskCreateModal` cancel uses `data-modal-close`, generic backdrop close remains, the visual-only field-config button has no JavaScript binding, and task-board/other-page refresh buttons remain.

- [ ] **Step 3: Run the complete regression suite and patch checks.**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  git diff --check HEAD~2..HEAD
  git show --stat --oneline HEAD~1
  git show --stat --oneline HEAD
  ```

  Expected: all tests pass with zero failures; no whitespace errors; the red-test commit changes only the test file and the feature commit changes only task modal HTML, JavaScript, CSS, and the matching test.
