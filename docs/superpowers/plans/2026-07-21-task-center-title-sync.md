# Task Center Title Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the Task Center list title synchronized with the selected left-side task navigation entry.

**Architecture:** Reuse the existing `state.taskCenterFilter` and `renderTaskCenterNavigation()` render path. The task-list heading gains a stable DOM id; the renderer finds the selected navigation button and copies its visible text to that heading, falling back to `任务列表` if no item is active.

**Tech Stack:** Static HTML, vanilla JavaScript, Node.js built-in test runner.

---

### Task 1: Add a title synchronization contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:384-440`

- [ ] **Step 1: Write the failing test**

Add a dedicated assertion after the existing task-list heading assertion:

```js
assert.match(
  taskView,
  /<h2 id="taskListTitle">任务列表<\/h2>/,
  "the task-list heading must expose a stable title target",
);
assert.match(
  appJs,
  /function renderTaskCenterNavigation\(\) \{[\s\S]*?const activeButton = elements\.taskCenterFilterButtons\.find\([\s\S]*?elements\.taskListTitle\.textContent = activeButton\?\.textContent\.trim\(\) \|\| "任务列表"/,
  "the selected task-center entry must synchronize the task-list title",
);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: the task-center heading test fails because `taskListTitle` and the synchronization statement do not yet exist.

- [ ] **Step 3: Commit the failing test**

```bash
git add frontend/tests/ui-design-system.test.mjs
git commit -m "test: cover task center title sync"
```

### Task 2: Synchronize the heading with navigation state

**Files:**
- Modify: `frontend/index.html:921`
- Modify: `frontend/app.js:227,2705-2712`
- Test: `frontend/tests/ui-design-system.test.mjs:384-440`

- [ ] **Step 1: Add the title target**

Replace the static task-list heading with:

```html
<h2 id="taskListTitle">任务列表</h2>
```

- [ ] **Step 2: Register the title element**

Add this member alongside `taskCenterFilterButtons` in `elements`:

```js
taskListTitle: $("#taskListTitle"),
```

- [ ] **Step 3: Update the existing navigation renderer**

Keep its existing active-state loop, then add the selected-button lookup and fallback:

```js
const activeButton = elements.taskCenterFilterButtons.find(
  (button) => button.dataset.taskCenterFilter === state.taskCenterFilter,
);
if (elements.taskListTitle) {
  elements.taskListTitle.textContent = activeButton?.textContent.trim() || "任务列表";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests pass, including the title synchronization contract.

- [ ] **Step 5: Verify JavaScript syntax**

Run: `node --check frontend/app.js`

Expected: command exits with code `0` and no output.

- [ ] **Step 6: Commit the implementation**

```bash
git add frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: sync task center title with navigation"
```

### Task 3: Verify visible Task Center behavior

**Files:**
- Test: `frontend/index.html`
- Test: `frontend/app.js`

- [ ] **Step 1: Open the running local Task Center**

Open `http://localhost:8080` and navigate to the Task Center.

- [ ] **Step 2: Verify quick-access title synchronization**

Click `全部任务`, then `我创建的`, then `已完成`. Confirm the main heading changes immediately to the selected label each time.

- [ ] **Step 3: Verify work-section title synchronization**

Click `我负责的`, `我关注的`, and `动态`. Confirm the main heading changes immediately to the selected label each time.

- [ ] **Step 4: Verify scope isolation**

Navigate to 项目管理 and 缺陷管理. Confirm their list headings do not change when Task Center state is not active.

