# 任务清单分组更多菜单 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为任务中心每个动态任务清单分组提供与参考图一致的三个点更多菜单，并支持打开与关闭交互。

**Architecture:** `renderTaskLists()` 是动态分组行的唯一渲染入口，负责输出行容器、分组按钮和菜单触发器/浮层。`app.js` 通过任务清单容器上的事件委托管理单一打开菜单，并在文档外部点击与 Escape 时清理状态；不会调用重命名、归档或移除 API。

**Tech Stack:** 原生 HTML、CSS、浏览器 DOM 事件、Node.js 内置 `node:test`。

---

### Task 1: 为分组更多菜单写失败的界面契约测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:780-808`
- Inspect: `frontend/index.html:176-185`, `frontend/app.js:4763-4777`

- [ ] **Step 1: 添加任务清单动态行的菜单契约测试**

在现有任务中心结构测试之后增加下列测试，读取已有的 `appJs` 和 `uncommentedSystemCss`：

```js
test("task list groups render the requested more menu without changing list data", () => {
  const renderTaskLists = appJs.match(/function renderTaskLists\(taskLists\) \{[\s\S]*?\n\}/)?.[0] || "";
  assert.match(renderTaskLists, /class="task-list-item"/);
  assert.match(renderTaskLists, /class="task-list-more-button"/);
  assert.match(renderTaskLists, /aria-label="更多"/);
  assert.match(renderTaskLists, /class="task-list-more-menu"[\s\S]*?hidden/);
  assert.match(renderTaskLists, />重命名</);
  assert.match(renderTaskLists, />归档</);
  assert.match(renderTaskLists, />移除</);
  assert.doesNotMatch(renderTaskLists, /api\(|PATCH|DELETE|archiveTaskList|removeTaskList/);
  assert.match(appJs, /on\(elements\.taskListItems, "click",[\s\S]*?task-list-more-button/);
  assert.match(appJs, /function closeTaskListMoreMenus\(\)/);
  assert.match(appJs, /event\.key === "Escape"[\s\S]*?closeTaskListMoreMenus\(\)/);
  assert.match(uncommentedSystemCss, /\.task-list-more-button[\s\S]*?\.task-list-more-menu/);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 新测试失败，因为当前 `renderTaskLists()` 只有 `.task-tree-item`；其它测试保持通过。

- [ ] **Step 3: 不提交生产代码**

保持本任务仅包含失败测试，进入下一任务后再修改 HTML、CSS 和 JavaScript。

### Task 2: 渲染分组行、三个点菜单和样式

**Files:**
- Modify: `frontend/app.js:4763-4777`
- Modify: `frontend/styles-ui-system.css:2824-2831`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 将动态分组行渲染为按钮与更多菜单的组合**

将 `renderTaskLists()` 中的模板替换为下列结构。`item.id` 是现有 API 提供的数值 ID；菜单项均为无副作用的原生按钮：

```js
      (item) => `
        <div class="task-list-item" data-task-list-id="${item.id}">
          <button class="menu-item task-tree-item" type="button" data-task-list-id="${item.id}">
            <span class="menu-icon neutral"></span>
            ${escapeHTML(item.name)}
          </button>
          <div class="task-list-more">
            <button class="task-list-more-button" type="button" aria-label="更多" aria-haspopup="menu" aria-expanded="false" aria-controls="taskListMoreMenu-${item.id}" data-task-list-more-button>
              <span aria-hidden="true">···</span>
            </button>
            <div id="taskListMoreMenu-${item.id}" class="task-list-more-menu" role="menu" aria-label="任务清单更多操作" hidden>
              <button type="button" role="menuitem" data-task-list-more-action="rename">重命名</button>
              <div class="task-list-more-divider" role="separator"></div>
              <button type="button" role="menuitem" data-task-list-more-action="archive">归档</button>
              <button type="button" role="menuitem" data-task-list-more-action="remove">移除</button>
            </div>
          </div>
        </div>
      `,
```

- [ ] **Step 2: 添加仅作用于任务清单区域的样式**

在 `.task-list-items` 规则之后新增以下规则。它让行保持原宽度、三个点靠右、悬停显示黑色“更多”提示，菜单定位在按钮下方：

```css
body.ui-a-theme .task-list-item { position: relative; display: flex; align-items: center; min-width: 0; }
body.ui-a-theme .task-list-item .task-tree-item { min-width: 0; padding-right: 40px; }
body.ui-a-theme .task-list-more { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); }
body.ui-a-theme .task-list-more-button { display: inline-grid; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--ui-text-muted); cursor: pointer; }
body.ui-a-theme .task-list-more-button:hover, body.ui-a-theme .task-list-more-button:focus-visible { background: var(--ui-button-secondary-hover-background); color: var(--ui-text); }
body.ui-a-theme .task-list-more-button::after { content: "更多"; position: absolute; right: -4px; bottom: calc(100% + 8px); padding: 7px 10px; border-radius: 8px; background: #252b33; color: #fff; font-size: 12px; opacity: 0; pointer-events: none; transform: translateY(3px); transition: opacity .15s ease, transform .15s ease; }
body.ui-a-theme .task-list-more-button:hover::after, body.ui-a-theme .task-list-more-button:focus-visible::after { opacity: 1; transform: translateY(0); }
body.ui-a-theme .task-list-more-menu { position: absolute; z-index: 20; top: calc(100% + 6px); right: 0; width: 120px; padding: 6px 0; overflow: hidden; border: 1px solid var(--ui-border); border-radius: 8px; background: #fff; box-shadow: 0 8px 20px rgba(18, 42, 66, .14); }
body.ui-a-theme .task-list-more-menu[hidden] { display: none; }
body.ui-a-theme .task-list-more-menu button { display: flex; width: 100%; min-height: 34px; padding: 0 12px; align-items: center; border: 0; background: transparent; color: var(--ui-text); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
body.ui-a-theme .task-list-more-menu button:hover, body.ui-a-theme .task-list-more-menu button:focus-visible { background: var(--ui-button-secondary-hover-background); outline: 0; }
body.ui-a-theme .task-list-more-divider { height: 1px; margin: 6px 0; background: var(--ui-border); }
```

- [ ] **Step 3: 运行新测试确认仍失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 结构和样式断言通过，但事件委托、外部点击和 Escape 关闭断言仍失败。

### Task 3: 实现菜单切换与关闭逻辑

**Files:**
- Modify: `frontend/app.js:897-908`, `frontend/app.js:1264-1282`, `frontend/app.js:4763-4777`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 定义关闭和切换帮助函数**

在任务清单事件监听附近添加：

```js
function closeTaskListMoreMenus() {
  elements.taskListItems?.querySelectorAll(".task-list-more-menu").forEach((menu) => {
    menu.hidden = true;
  });
  elements.taskListItems?.querySelectorAll("[data-task-list-more-button]").forEach((button) => {
    button.setAttribute("aria-expanded", "false");
  });
}

function toggleTaskListMoreMenu(button) {
  const menuID = button.getAttribute("aria-controls");
  const menu = menuID ? document.getElementById(menuID) : null;
  if (!menu) return;
  const isOpening = menu.hidden;
  closeTaskListMoreMenus();
  menu.hidden = !isOpening;
  button.setAttribute("aria-expanded", String(isOpening));
}
```

- [ ] **Step 2: 在分组容器上使用事件委托**

在新增分组输入监听之后添加。点击分组名称维持现状；更多触发器展开/收起当前菜单；无功能菜单项只关闭菜单：

```js
on(elements.taskListItems, "click", (event) => {
  const trigger = event.target.closest("[data-task-list-more-button]");
  if (trigger) {
    event.preventDefault();
    event.stopPropagation();
    toggleTaskListMoreMenu(trigger);
    return;
  }
  if (event.target.closest("[data-task-list-more-action]")) {
    event.preventDefault();
    closeTaskListMoreMenus();
  }
});
```

- [ ] **Step 3: 扩展文档关闭监听**

将已有捕获阶段点击和 Escape 处理器扩展为：

```js
document.addEventListener("click", (event) => {
  if (!event.target.closest(".task-field-config")) closeTaskFieldConfig();
  if (!event.target.closest(".task-list-more")) closeTaskListMoreMenus();
}, true);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeTaskListMoreMenus();
    closeTaskFieldConfig();
    closeBugCreateMenu();
    closeBugColumnMenu();
  }
});
```

- [ ] **Step 4: 在重新渲染前清除菜单状态**

在 `renderTaskLists()` 设置 `innerHTML` 前调用：

```js
  closeTaskListMoreMenus();
  elements.taskListItems.innerHTML = (taskLists || [])
```

- [ ] **Step 5: 运行完整验证**

Run: `node --check frontend/app.js`

Expected: exit code 0.

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 全部测试通过，包括新的更多菜单契约测试。

- [ ] **Step 6: 提交最小功能文件集**

```bash
git add frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: add task list more menu"
```

仅在工作区没有混入用户的未关联修改时执行；否则保留改动并在交付时说明，不扩大暂存范围。
