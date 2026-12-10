# Task Center Status Menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Task Center-only status dropdown to the “全部任务” toolbar control and filter the loaded task list immediately.

**Architecture:** A `taskStatusScope` field in existing frontend state selects `open`, `completed`, or `all`. The toolbar trigger controls a native-hidden menu, and one pure frontend predicate filters `state.tasks` immediately before the existing task-table rendering path; no API or backend code changes are needed.

**Tech Stack:** Static HTML, CSS, vanilla JavaScript, Node.js built-in test runner.

---

### Task 1: Define the dropdown and client-side filtering contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:384-440,1460-1495`

- [ ] **Step 1: Write the failing test**

Add a test named `task center status menu filters the loaded task list` that requires the Task Center panel to contain:

```js
assert.match(
  taskListPanel,
  /<button id="taskStatusMenuButton" class="task-list-toolbar-item" type="button" aria-label="任务状态范围" aria-haspopup="menu" aria-expanded="false" aria-controls="taskStatusMenu">[\s\S]*?全部任务[\s\S]*?<\/button>[\s\S]*?<section id="taskStatusMenu" class="task-status-menu" role="menu" aria-label="任务状态范围" hidden>[\s\S]*?未完成[\s\S]*?已完成[\s\S]*?全部任务[\s\S]*?<\/section>/,
  "task center must expose the requested three-option status menu",
);
assert.match(
  appJs,
  /taskStatusScope:\s*"open"/,
  "unfinished must be the default task status scope",
);
assert.match(
  appJs,
  /function filterTasksByStatusScope\(tasks\)\s*\{[\s\S]*?case "open"[\s\S]*?!\["done", "closed"\]\.includes\(task\.status\)[\s\S]*?case "completed"[\s\S]*?\["done", "closed"\]\.includes\(task\.status\)/,
  "task scopes must map unfinished and completed to the approved status groups",
);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: the new test fails because the task-status trigger, menu, and status-scope helper do not yet exist.

- [ ] **Step 3: Commit the failing test**

```bash
git add frontend/tests/ui-design-system.test.mjs
git commit -m "test: cover task status menu filtering"
```

### Task 2: Add the accessible Task Center dropdown

**Files:**
- Modify: `frontend/index.html:923-950`
- Modify: `frontend/styles-ui-system.css:2365-2421`
- Test: `frontend/tests/ui-design-system.test.mjs:384-440`

- [ ] **Step 1: Replace the static all-tasks toolbar item**

Replace the existing static all-tasks button with this scoped menu markup:

```html
<div class="task-status-control">
  <button id="taskStatusMenuButton" class="task-list-toolbar-item" type="button" aria-label="任务状态范围" aria-haspopup="menu" aria-expanded="false" aria-controls="taskStatusMenu">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h2M7 4h6M3 8h2M7 8h6M3 12h2M7 12h6"/><circle cx="4" cy="4" r="1"/><circle cx="4" cy="8" r="1"/><circle cx="4" cy="12" r="1"/></svg>
    <span>全部任务</span>
  </button>
  <section id="taskStatusMenu" class="task-status-menu" role="menu" aria-label="任务状态范围" hidden>
    <button type="button" role="menuitemradio" data-task-status-scope="open" aria-checked="true"><span>未完成</span><span class="task-status-menu-check" aria-hidden="true">✓</span></button>
    <button type="button" role="menuitemradio" data-task-status-scope="completed" aria-checked="false"><span>已完成</span><span class="task-status-menu-check" aria-hidden="true">✓</span></button>
    <button type="button" role="menuitemradio" data-task-status-scope="all" aria-checked="false"><span>全部任务</span><span class="task-status-menu-check" aria-hidden="true">✓</span></button>
  </section>
</div>
```

- [ ] **Step 2: Add scoped visual rules**

Use the existing toolbar muted color for all toolbar entries. Keep `.task-list-toolbar-item.is-active` from changing color or weight, then add:

```css
body.ui-a-theme .task-status-control { position: relative; }
body.ui-a-theme .task-status-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  width: 126px;
  padding: 4px 0;
  background: var(--ui-surface);
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  box-shadow: 0 6px 16px rgb(15 23 42 / 12%);
}
body.ui-a-theme .task-status-menu button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 32px;
  padding: 0 12px;
  color: var(--ui-text);
  font: inherit;
  font-size: 14px;
  text-align: left;
  background: transparent;
  border: 0;
  cursor: pointer;
}
body.ui-a-theme .task-status-menu button[aria-checked="true"] { color: var(--ui-brand); }
body.ui-a-theme .task-status-menu-check { visibility: hidden; }
body.ui-a-theme .task-status-menu button[aria-checked="true"] .task-status-menu-check { visibility: visible; }
```

- [ ] **Step 3: Run test to verify it remains failing only for behavior**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: the structural assertions pass, while behavior assertions fail because the trigger has no state or event handling yet.

### Task 3: Wire scope state, filtering, and menu dismissal

**Files:**
- Modify: `frontend/app.js:120-200,220-330,1120-1150,1380-1410,1539-1557,5196-5208`
- Test: `frontend/tests/ui-design-system.test.mjs:384-440,1460-1495`

- [ ] **Step 1: Register state and elements**

Add the default state and DOM references:

```js
taskStatusScope: "open",
```

```js
taskStatusMenuButton: $("#taskStatusMenuButton"),
taskStatusMenu: $("#taskStatusMenu"),
```

- [ ] **Step 2: Add the scope predicate and menu renderer**

Add these helpers near existing task rendering helpers:

```js
function filterTasksByStatusScope(tasks) {
  const taskItems = Array.isArray(tasks) ? tasks : [];
  if (state.taskStatusScope === "open") {
    return taskItems.filter((task) => !["done", "closed"].includes(task.status));
  }
  if (state.taskStatusScope === "completed") {
    return taskItems.filter((task) => ["done", "closed"].includes(task.status));
  }
  return taskItems;
}

function renderTaskStatusMenu() {
  if (!elements.taskStatusMenu) return;
  $$('[data-task-status-scope]', elements.taskStatusMenu).forEach((item) => {
    item.setAttribute("aria-checked", String(item.dataset.taskStatusScope === state.taskStatusScope));
  });
}

function closeTaskStatusMenu() {
  if (!elements.taskStatusMenu || !elements.taskStatusMenuButton) return;
  elements.taskStatusMenu.hidden = true;
  elements.taskStatusMenuButton.setAttribute("aria-expanded", "false");
}
```

- [ ] **Step 3: Apply scope before table rendering**

Replace the first line of `renderTasks(tasks)` with:

```js
const taskItems = filterTasksByStatusScope(tasks);
```

This keeps `state.tasks` intact while filtering only the rendered task table.

- [ ] **Step 4: Bind trigger, selection, outside-click, and Escape behavior**

Add the event handlers:

```js
on(elements.taskStatusMenuButton, "click", (event) => {
  event.stopPropagation();
  if (!elements.taskStatusMenu || !elements.taskStatusMenuButton) return;
  const isOpening = elements.taskStatusMenu.hidden;
  closeTaskStatusMenu();
  elements.taskStatusMenu.hidden = !isOpening;
  elements.taskStatusMenuButton.setAttribute("aria-expanded", String(isOpening));
});

on(elements.taskStatusMenu, "click", (event) => {
  const item = event.target.closest("[data-task-status-scope]");
  if (!item) return;
  state.taskStatusScope = item.dataset.taskStatusScope || "open";
  renderTaskStatusMenu();
  renderTasks(state.tasks);
  closeTaskStatusMenu();
});
```

Extend the existing document capture-click handler with:

```js
if (!event.target.closest(".task-status-control")) closeTaskStatusMenu();
```

Extend the existing Escape key branch with:

```js
closeTaskStatusMenu();
```

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass, including the task-status menu contract.

- [ ] **Step 6: Verify JavaScript syntax and whitespace**

Run: `node --check frontend/app.js; git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: both commands exit with code `0`.

- [ ] **Step 7: Commit the implementation**

```bash
git add frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: add task status menu filter"
```

### Task 4: Verify Task Center behavior in the browser

**Files:**
- Test: `frontend/index.html`
- Test: `frontend/app.js`

- [ ] **Step 1: Open the local Task Center**

Open `http://localhost:8080`, navigate to 任务中心, and click the toolbar’s `全部任务` button.

- [ ] **Step 2: Check visual treatment**

Confirm that every toolbar entry uses the same muted color and normal weight. Confirm the three menu rows are 未完成、已完成、全部任务, and 未完成 is blue with a check.

- [ ] **Step 3: Check filtering and selection**

Select 已完成, then 全部任务, then 未完成. After each selection, confirm the check moves to the chosen row, the menu closes, and the rendered task table updates without a network refresh.

- [ ] **Step 4: Check dismissal and isolation**

Open the menu, click an empty page area, then reopen and press Escape. Confirm both dismiss it. Navigate to 项目管理 and 缺陷管理 and confirm no status menu is present.
