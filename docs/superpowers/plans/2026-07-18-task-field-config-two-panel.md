# 任务字段配置双面板 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将任务中心字段配置改为参考图所示的左右两个独立悬浮面板，并保持 BUG 列表的字段配置不变。

**Architecture:** 任务列表工具栏新增一个局部的 `task-field-config` 容器。HTML 静态定义左侧字段配置面板和右侧字段库面板；`app.js` 仅维护打开、二级展开与关闭状态，不变更表头、任务数据或后端接口。CSS 以该容器为定位上下文，确保右面板是相邻的独立浮层。

**Tech Stack:** 原生 HTML、CSS、JavaScript；Node 内置测试运行器。

---

### Task 1: 用失败测试固定双面板契约

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:390-416,1021-1058`
- Verify: `frontend/index.html`, `frontend/app.js`, `frontend/styles-ui-system.css`

- [ ] **Step 1: 写入字段配置结构与交互的失败测试**

  在现有“任务列表工具栏”测试后增加下列断言，明确任务按钮拥有独立容器、左面板、右面板和无障碍状态：

  ```js
  const taskFieldConfig = taskListPanel.match(
    /<div class="task-field-config"[\s\S]*?<\/div>\s*<button class="primary-button"/,
  )?.[0] ?? "";
  assert.match(taskFieldConfig, /id="taskFieldConfigButton"[\s\S]*?aria-controls="taskFieldConfigMenu"/);
  assert.match(taskFieldConfig, /id="taskFieldConfigMenu"[^>]*hidden/);
  assert.match(taskFieldConfig, /id="taskFieldConfigAddButton"[\s\S]*?添加自定义字段/);
  assert.match(taskFieldConfig, /id="taskFieldLibraryMenu"[^>]*hidden[\s\S]*?基础字段[\s\S]*?推荐字段/);
  ```

  再断言左面板包含 `负责人`、`开始时间`、`截止时间`、`所属清单`、`创建人`、`任务 ID`，右面板包含 `单选`、`多选`、`人员`、`数值`、`日期`、`文本`、`优先级`、`价格`、`风险级`、`成本`。为 JavaScript 增加行为契约：

  ```js
  assert.match(appJs, /function closeTaskFieldConfig\(\)[\s\S]*?taskFieldConfigMenu\.hidden = true[\s\S]*?taskFieldLibraryMenu\.hidden = true/);
  assert.match(appJs, /on\(elements\.taskFieldConfigButton, "click"[\s\S]*?aria-expanded/);
  assert.match(appJs, /on\(elements\.taskFieldConfigAddButton, "mouseenter"[\s\S]*?openTaskFieldLibrary/);
  assert.match(appJs, /on\(elements\.taskFieldConfig, "mouseleave"[\s\S]*?taskFieldLibraryMenu\.hidden = true/);
  assert.match(appJs, /event\.target\.closest\("\.task-field-config"\)[\s\S]*?closeTaskFieldConfig\(\)/);
  ```

- [ ] **Step 2: 运行测试并确认当前代码失败**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: 任务字段配置测试失败，指出缺少 `taskFieldConfigMenu`、`taskFieldLibraryMenu` 或 `closeTaskFieldConfig`；现有 BUG 菜单测试仍通过。

- [ ] **Step 3: 提交测试契约**

  ```powershell
  git add frontend/tests/ui-design-system.test.mjs
  git commit -m "test: define task field config panel contract"
  ```

### Task 2: 建立左右独立面板及视觉层级

**Files:**
- Modify: `frontend/index.html:923-933`
- Modify: `frontend/styles-ui-system.css:2353-2398`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 将任务字段按钮包入专用定位容器**

  用下列结构替换当前无 ID 的单个字段配置按钮；保留原来的滑杆 SVG 与紧邻的“新建任务”按钮：

  ```html
  <div class="task-field-config">
    <button id="taskFieldConfigButton" class="table-field-config-button" type="button"
      aria-label="字段配置" aria-haspopup="dialog" aria-expanded="false"
      aria-controls="taskFieldConfigMenu">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16"/>
        <path d="M8 4v4M15 10v4M11 16v4"/>
      </svg>
    </button>
    <section id="taskFieldConfigMenu" class="task-field-config-menu" role="dialog"
      aria-label="字段配置" hidden>
      <p class="task-field-config-title">字段配置</p>
      <button id="taskFieldConfigAddButton" class="task-field-config-add" type="button"
        aria-expanded="false" aria-controls="taskFieldLibraryMenu">
        <span aria-hidden="true">＋</span><span>添加自定义字段</span><span aria-hidden="true">›</span>
      </button>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>负责人</span><span aria-hidden="true">◉</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>开始时间</span><span aria-hidden="true">◉</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>截止时间</span><span aria-hidden="true">◉</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>子任务进度</span><span aria-hidden="true">◌</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>所属清单</span><span aria-hidden="true">◌</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>任务来源</span><span aria-hidden="true">◌</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>创建人</span><span aria-hidden="true">◉</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>分配人</span><span aria-hidden="true">◌</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>关注人</span><span aria-hidden="true">◌</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>创建时间</span><span aria-hidden="true">◌</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>完成时间</span><span aria-hidden="true">◌</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>更新时间</span><span aria-hidden="true">◌</span></div>
      <div class="task-field-config-row"><span aria-hidden="true">⠿</span><span>任务 ID</span><span aria-hidden="true">◌</span></div>
    </section>
    <section id="taskFieldLibraryMenu" class="task-field-library-menu" role="dialog"
      aria-label="添加自定义字段" hidden>
      <p class="task-field-library-title">基础字段</p>
      <div class="task-field-library-row"><span aria-hidden="true">⌄</span><span>单选</span></div>
      <div class="task-field-library-row"><span aria-hidden="true">☷</span><span>多选</span></div>
      <div class="task-field-library-row"><span aria-hidden="true">♙</span><span>人员</span></div>
      <div class="task-field-library-row"><span aria-hidden="true">#</span><span>数值</span></div>
      <div class="task-field-library-row"><span aria-hidden="true">▣</span><span>日期</span></div>
      <div class="task-field-library-row"><span aria-hidden="true">A≡</span><span>文本</span></div>
      <p class="task-field-library-title">推荐字段</p>
      <div class="task-field-library-row"><span aria-hidden="true">⌄</span><span>优先级</span></div>
      <div class="task-field-library-row"><span aria-hidden="true">#</span><span>价格</span></div>
      <div class="task-field-library-row"><span aria-hidden="true">⌄</span><span>风险级</span></div>
      <div class="task-field-library-row"><span aria-hidden="true">#</span><span>成本</span></div>
      <div class="task-field-library-existing"><span aria-hidden="true">▣</span><span>选择已创建的字段</span></div>
    </section>
  </div>
  ```

  左侧字段依次写入：负责人、开始时间、截止时间、子任务进度、所属清单、任务来源、创建人、分配人、关注人、创建时间、完成时间、更新时间、任务 ID。右侧基础字段写入：单选、多选、人员、数值、日期、文本；推荐字段写入：优先级、价格、风险级、成本；末尾写入“选择已创建的字段”。所有图标使用内联 SVG 或带 `aria-hidden="true"` 的纯视觉字符。

- [ ] **Step 2: 添加局部 CSS，不复用 BUG 菜单选择器**

  在 `styles-ui-system.css` 的工具栏规则后新增任务专属规则：

  ```css
  body.ui-a-theme .task-field-config { position: relative; display: inline-flex; }
  body.ui-a-theme .task-field-config-menu,
  body.ui-a-theme .task-field-library-menu {
    position: absolute;
    z-index: 14;
    width: 316px;
    background: var(--ui-surface);
    border: 1px solid var(--ui-border);
    border-radius: 6px;
    box-shadow: 0 8px 22px rgba(31, 56, 88, .14);
  }
  body.ui-a-theme .task-field-config-menu { top: calc(100% + 6px); right: 0; }
  body.ui-a-theme .task-field-library-menu { top: calc(100% + 46px); right: calc(-316px - 6px); }
  ```

  为标题、添加入口、字段行、分区标题和底部入口分别添加 32–40px 的紧凑行高、参考图中的灰色分隔线、悬停底色和可滚动的左面板最大高度。不要修改 `.defect-column-menu`、`.defect-column-menu-option` 或 BUG 相关规则。

- [ ] **Step 3: 运行测试，确认结构和视觉契约通过、交互契约仍失败**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: HTML 与 CSS 断言通过；由于尚未添加 `closeTaskFieldConfig` 和事件处理，交互断言失败。

- [ ] **Step 4: 提交面板标记与样式**

  ```powershell
  git add frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
  git commit -m "feat: add task field config panel layout"
  ```

### Task 3: 实现开闭与二级展开交互

**Files:**
- Modify: `frontend/app.js:300-330,1030-1040,1140-1175`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 注册任务字段配置元素**

  在 `elements` 对象中添加：

  ```js
  taskFieldConfig: $(".task-field-config"),
  taskFieldConfigButton: $("#taskFieldConfigButton"),
  taskFieldConfigMenu: $("#taskFieldConfigMenu"),
  taskFieldConfigAddButton: $("#taskFieldConfigAddButton"),
  taskFieldLibraryMenu: $("#taskFieldLibraryMenu"),
  ```

- [ ] **Step 2: 实现最小状态函数**

  在 `closeBugColumnMenu` 附近新增以下函数：

  ```js
  function closeTaskFieldConfig() {
    if (!elements.taskFieldConfigMenu || !elements.taskFieldConfigButton) return;
    elements.taskFieldConfigMenu.hidden = true;
    elements.taskFieldLibraryMenu.hidden = true;
    elements.taskFieldConfigButton.setAttribute("aria-expanded", "false");
    elements.taskFieldConfigAddButton?.setAttribute("aria-expanded", "false");
  }

  function openTaskFieldLibrary() {
    if (!elements.taskFieldConfigMenu || !elements.taskFieldLibraryMenu) return;
    if (elements.taskFieldConfigMenu.hidden) return;
    elements.taskFieldLibraryMenu.hidden = false;
    elements.taskFieldConfigAddButton?.setAttribute("aria-expanded", "true");
  }
  ```

- [ ] **Step 3: 绑定点击、移入、空白点击与 Esc**

  在 BUG 菜单事件附近添加：

  ```js
  on(elements.taskFieldConfigButton, "click", (event) => {
    event.stopPropagation();
    const isOpening = elements.taskFieldConfigMenu?.hidden;
    closeTaskFieldConfig();
    if (isOpening) {
      elements.taskFieldConfigMenu.hidden = false;
      elements.taskFieldConfigButton.setAttribute("aria-expanded", "true");
    }
  });

  on(elements.taskFieldConfigAddButton, "mouseenter", openTaskFieldLibrary);
  on(elements.taskFieldConfigAddButton, "click", (event) => {
    event.stopPropagation();
    if (elements.taskFieldLibraryMenu?.hidden) openTaskFieldLibrary();
    else elements.taskFieldLibraryMenu.hidden = true;
  });
  on(elements.taskFieldConfig, "mouseleave", () => {
    if (!elements.taskFieldLibraryMenu?.hidden) {
      elements.taskFieldLibraryMenu.hidden = true;
      elements.taskFieldConfigAddButton?.setAttribute("aria-expanded", "false");
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".task-field-config")) closeTaskFieldConfig();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeTaskFieldConfig();
  });
  ```

  右侧字段库不绑定任何新增、拖拽、显示隐藏或 API 请求；这些控制仅展示。

- [ ] **Step 4: 运行前端测试与语法检查**

  Run:

  ```powershell
  node --check frontend/app.js
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: 两个命令均以退出码 0 完成，前端静态测试全绿。

- [ ] **Step 5: 手动验收任务中心**

  运行本地服务后，登录并进入任务中心。依次验证：字段配置按钮打开左面板；移入或点击添加入口打开右面板；点击右面板不会关闭两面板；点击页面空白与按 `Esc` 均关闭；进入 BUG 列表时原字段配置仍显示原有菜单。

- [ ] **Step 6: 提交交互实现**

  ```powershell
  git add frontend/app.js frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
  git commit -m "feat: implement task field config panels"
  ```

### Task 4: 全量回归与交付检查

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 运行最终前端验证**

  Run:

  ```powershell
  node --check frontend/app.js
  node --test frontend/tests/ui-design-system.test.mjs
  git diff --check
  ```

  Expected: 所有命令退出码为 0；测试无失败；`git diff --check` 无空白错误。

- [ ] **Step 2: 核对规格验收项**

  逐项对照 `docs/superpowers/specs/2026-07-18-task-field-config-two-panel-design.md`：任务中心专用、左右两个独立面板、基础与推荐字段分区、空白/Esc 关闭、无表格数据或后端改动、BUG 菜单不变。

- [ ] **Step 3: 提交验证完成状态**

  ```powershell
  git status --short
  git log -1 --oneline
  ```

  Expected: 本功能的提交清晰可识别；未暂存或未跟踪的用户既有文件不被加入提交。
