# 任务列表操作区 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 移除任务列表中的刷新按钮，新增无行为的字段配置图标按钮和可跳转至既有任务创建表单的“+ 新建任务”主按钮。

**Architecture:** 只修改任务列表的页头动作区：用 `data-tab="task-create"` 复用 `app.js` 已有的通用标签切换监听器，不增加路由、接口或表单逻辑。字段配置按钮只输出可访问的图标控件；其视觉样式通过中性的 `.table-field-config-button` 与缺陷列表现有控件共享同一组全局令牌和悬停规则，避免复制或挪用缺陷菜单的行为语义。

**Tech Stack:** 静态 HTML、CSS 设计令牌、原生 JavaScript 既有标签切换、Node.js `node:test`。

---

## File structure

- `frontend/index.html` — 任务列表页头的动作标记；只替换该处刷新按钮。
- `frontend/styles-ui-system.css` — 中性字段配置图标控件的共享外观，以及任务页头两个按钮的 8px 排列间距。
- `frontend/tests/ui-design-system.test.mjs` — 对任务列表 DOM 与共享 CSS 契约的回归测试。
- `frontend/app.js` — 不改动；其既有 `[data-tab]` 点击监听器和 `setTab("task-create")` 负责新建任务跳转。

### Task 1: 为任务列表页头建立失败的 DOM 与样式契约

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:384-406`
- Modify: `frontend/tests/ui-design-system.test.mjs:684-790`

- [ ] **Step 1: 在任务列表工作区测试中移除旧刷新断言，并写入失败的页头动作测试。**

  Replace the old refresh assertion with the following assertions immediately after the task-list heading assertion:

  ```js
  assert.doesNotMatch(
    taskView,
    /data-refresh-work[^>]*>刷新<\/button>/,
    "the task-list refresh action must be removed without affecting other views",
  );
  assert.match(
    taskView,
    /<div class="task-list-actions">[\s\S]*?<button class="table-field-config-button" type="button" aria-label="字段配置">[\s\S]*?<svg[^>]*>[\s\S]*?<path d="M4 6h16M4 12h16M4 18h16"\/>[\s\S]*?<path d="M8 4v4M15 10v4M11 16v4"\/>[\s\S]*?<\/svg>[\s\S]*?<button class="primary-button" data-tab="task-create" type="button">\+ 新建任务<\/button>[\s\S]*?<\/div>/,
    "task list must place a visual-only field-config button before the new-task primary action",
  );
  assert.doesNotMatch(
    taskView,
    /class="table-field-config-button"[^>]*(?:aria-haspopup|aria-expanded|aria-controls)/,
    "the task field-config control must not claim a menu before that behavior exists",
  );
  assert.match(
    taskView,
    /data-tab-panel="task-create"[\s\S]*?<form id="taskForm"/,
    "the new-task action must continue to target the existing task-create form",
  );
  assert.doesNotMatch(
    taskView,
    /class="tab[^\"]*"[^>]*data-tab="task-(?:list|board|create|edit|status)"/,
    "task sub-tabs must remain removed; the page-header action is not a tab control",
  );
  ```

  Remove the former broad `assert.doesNotMatch(taskView, /data-tab="task-(?:list|board|create|edit|status)"/)` assertion later in the same test, because the new page-header button intentionally uses `data-tab="task-create"`.

- [ ] **Step 2: Add a failing CSS contract test after the existing defect column-control test.**

  ```js
  test("task field-config control shares the global compact icon-button contract", () => {
    const taskFieldButtonBlocks = declarationsForExactSelector(
      uncommentedSystemCss,
      "body.ui-a-theme .table-field-config-button",
    );
    const taskActionBlocks = declarationsForExactSelector(
      uncommentedSystemCss,
      "body.ui-a-theme .task-list-actions",
    );

    assert.ok(
      taskFieldButtonBlocks.some((block) =>
        declarationValue(block, "width") === "var(--ui-button-height)" &&
        declarationValue(block, "height") === "var(--ui-button-height)" &&
        declarationValue(block, "min-height") === "var(--ui-button-height)" &&
        declarationValue(block, "color") === "var(--ui-button-secondary-foreground)" &&
        declarationValue(block, "background") === "var(--ui-button-secondary-background)" &&
        declarationValue(block, "border") === "1px solid var(--ui-border-strong)" &&
        declarationValue(block, "border-radius") === "var(--ui-radius-control)"),
      "task field-config control must use the shared compact secondary icon-button tokens",
    );
    assert.ok(
      taskActionBlocks.some((block) =>
        declarationValue(block, "display") === "inline-flex" &&
        declarationValue(block, "align-items") === "center" &&
        declarationValue(block, "gap") === "8px"),
      "task header actions must retain the global 8px action gap",
    );
    assert.match(
      uncommentedSystemCss,
      /body\.ui-a-theme \.table-field-config-button:hover[\s\S]*?var\(--ui-button-secondary-hover-background\)/,
      "task field-config control must inherit the shared secondary hover color",
    );
  });
  ```

- [ ] **Step 3: Run the focused test file to confirm the new requirement fails before production changes.**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: `FAIL` because `task-list` still contains the refresh button and does not yet contain `task-list-actions` or `table-field-config-button`.

- [ ] **Step 4: Commit the red test contract.**

  ```powershell
  git add frontend/tests/ui-design-system.test.mjs
  git commit -m "test: define task list header action contract"
  ```

### Task 2: Implement the two task-list page-header controls

**Files:**
- Modify: `frontend/index.html:915-921`
- Modify: `frontend/styles-ui-system.css:2353-2393`
- Modify: `frontend/styles-ui-system.css:2611-2633`

- [ ] **Step 1: Replace only the task-list refresh button with the new actions markup.**

  In the active `data-tab-panel="task-list"` panel, replace:

  ```html
  <button class="ghost-button" data-refresh-work type="button">刷新</button>
  ```

  with:

  ```html
  <div class="task-list-actions">
    <button class="table-field-config-button" type="button" aria-label="字段配置">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16" />
        <path d="M8 4v4M15 10v4M11 16v4" />
      </svg>
    </button>
    <button class="primary-button" data-tab="task-create" type="button">+ 新建任务</button>
  </div>
  ```

  Do not add an ID, a click listener, menu ARIA attributes, a menu element, or any JavaScript for the field-config control. Do not change any `data-refresh-work` button outside this panel.

- [ ] **Step 2: Add the task action-group layout and make the field icon use the neutral shared selector.**

  Replace the dedicated defect action selector with the grouped selector below, immediately above the existing `.defect-column-actions` rule:

  ```css
  body.ui-a-theme .defect-list-actions,
  body.ui-a-theme .task-list-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  ```

  Extend the existing compact icon-button base, SVG, and hover selector lists so that every list includes `body.ui-a-theme .table-field-config-button` alongside `body.ui-a-theme .defect-column-menu-toggle`:

  ```css
  body.ui-a-theme .defect-column-menu-toggle,
  body.ui-a-theme .table-field-config-button {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--ui-button-height);
    height: var(--ui-button-height);
    min-height: var(--ui-button-height);
    padding: 0;
    color: var(--ui-button-secondary-foreground);
    background: var(--ui-button-secondary-background);
    border: 1px solid var(--ui-border-strong);
    border-radius: var(--ui-radius-control);
    cursor: pointer;
  }

  body.ui-a-theme .defect-column-menu-toggle > svg,
  body.ui-a-theme .table-field-config-button > svg {
    width: 20px;
    height: 20px;
    stroke-width: 2.25;
  }

  body.ui-a-theme .defect-column-menu-toggle:hover,
  body.ui-a-theme .defect-column-menu-toggle[aria-expanded="true"],
  body.ui-a-theme .table-field-config-button:hover {
    color: var(--ui-button-secondary-hover-foreground);
    background: var(--ui-button-secondary-hover-background);
    border-color: var(--ui-button-secondary-hover-border);
  }
  ```

  Keep defect menu positioning, its menu selector, and the expanded state behavior scoped to the defect component.

- [ ] **Step 3: Include the neutral field control in the global button typography group.**

  Add one selector to the existing standard-button group, preserving its complete shared declaration block:

  ```css
  body.ui-a-theme .defect-column-menu-toggle,
  body.ui-a-theme .table-field-config-button,
  body.ui-a-theme .defect-create-primary,
  ```

  The complete block must remain:

  ```css
  body.ui-a-theme .primary-button,
  body.ui-a-theme .ghost-button,
  body.ui-a-theme .tool-button,
  body.ui-a-theme .modal-btn-save,
  body.ui-a-theme .modal-btn-cancel,
  body.ui-a-theme .modal-btn-danger,
  body.ui-a-theme .project-create-header-button,
  body.ui-a-theme .defect-column-menu-toggle,
  body.ui-a-theme .table-field-config-button,
  body.ui-a-theme .defect-create-primary,
  body.ui-a-theme .defect-create-menu-toggle,
  body.ui-a-theme .link-button {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: var(--ui-button-height) !important;
    min-height: var(--ui-button-height) !important;
    font-size: var(--ui-button-font-size) !important;
    font-weight: var(--ui-button-font-weight) !important;
  }
  ```

  This makes both field controls inherit `box-sizing`, `inline-flex` alignment, the shared `var(--ui-button-height)`, `var(--ui-button-font-size)`, and `var(--ui-button-font-weight)` rather than duplicating those values.

- [ ] **Step 4: Run the focused test file and confirm it is green.**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: `PASS`; the task list no longer has its refresh button, the field-config button has no unimplemented menu contract, and the existing `task-create` form remains reachable through `data-tab`.

- [ ] **Step 5: Commit the feature implementation.**

  ```powershell
  git add frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
  git commit -m "feat: add task list header actions"
  ```

### Task 3: Verify scope, interaction wiring, and repository health

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/app.js`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Confirm the existing generic tab handler is still the only new-task navigation mechanism.**

  Run:

  ```powershell
  rg -n -C 3 '\[data-tab\]|function setTab|task-create|taskForm' frontend/app.js frontend/index.html
  ```

  Expected: the page-header new-task button targets `data-tab="task-create"`; the existing `[data-tab]` handler calls `setTab`, and `taskForm` remains in the `task-create` tab panel. There must be no task-specific field-config JavaScript.

- [ ] **Step 2: Confirm no unrelated refresh control or defect-menu behavior changed.**

  Run:

  ```powershell
  rg -n 'data-refresh-work|bugColumnMenuButton|defect-column-menu-toggle|table-field-config-button' frontend/index.html frontend/styles-ui-system.css frontend/app.js
  ```

  Expected: only the task-list refresh markup is absent; other refresh controls remain, and the existing defect menu's ID and behavior hooks remain intact.

- [ ] **Step 3: Run the complete frontend design-system regression suite.**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: all tests pass with no skipped or failing test.

- [ ] **Step 4: Inspect the final patch for whitespace errors and unintended files.**

  Run:

  ```powershell
  git diff --check HEAD~2..HEAD
  git show --stat --oneline HEAD~1
  git show --stat --oneline HEAD
  ```

  Expected: no whitespace errors; the two new commits touch only the test contract, task-list HTML, and UI-system CSS described above.
