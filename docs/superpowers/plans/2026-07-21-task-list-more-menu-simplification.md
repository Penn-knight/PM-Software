# Task List More Menu Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the task-list “archive” menu item and divider so each more menu contains only rename and remove.

**Architecture:** The task-list menu is rendered from the template in `frontend/app.js`; remove the obsolete menu markup there. Delete the now-orphaned divider style in `frontend/styles-ui-system.css`, and make the source-level UI regression test assert exactly the two remaining actions.

**Tech Stack:** Vanilla JavaScript, CSS, Node.js built-in test runner.

---

### Task 1: Remove the archive option and its divider

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:1042-1070`
- Modify: `frontend/app.js:5031-5035`
- Modify: `frontend/styles-ui-system.css:3014-3018`

- [ ] **Step 1: Change the menu regression test to expect the two remaining actions and no divider**

Replace the three-action expectation with the exact remaining action list, then add negative assertions:

```js
const controlledMenuActions = [...controlledMenuTemplate.matchAll(
  /data-task-list-more-action="([^"]+)"/g,
)].map((match) => match[1]);
assert.deepEqual(
  controlledMenuActions,
  ["rename", "remove"],
  "the task-list more menu must contain only rename and remove actions",
);
assert.doesNotMatch(controlledMenuTemplate, /归档|data-task-list-more-action="archive"/);
assert.doesNotMatch(controlledMenuTemplate, /task-list-more-divider|role="separator"/);
```

- [ ] **Step 2: Run the test to verify the old menu fails the new requirement**

Run:

```powershell
node --test frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL because the current template still includes `archive` and `task-list-more-divider`.

- [ ] **Step 3: Remove obsolete menu markup and divider CSS**

Update the menu template to:

```html
<div id="task-list-more-menu-${item.id}" class="task-list-more-menu" role="menu" aria-label="任务清单更多操作" hidden>
  <button type="button" role="menuitem" data-task-list-more-action="rename">重命名</button>
  <button type="button" role="menuitem" data-task-list-more-action="remove">移除</button>
</div>
```

Delete the complete `.task-list-more-divider` CSS rule. Keep generic menu close, click, and keyboard code unchanged because it already supports an arbitrary number of `menuitem` buttons.

- [ ] **Step 4: Run automated verification**

Run:

```powershell
node --check frontend\app.js
node --test frontend\tests\ui-design-system.test.mjs
git diff --check
```

Expected: script syntax succeeds, all UI design-system tests pass, and the diff check exits with code 0.

- [ ] **Step 5: Verify the rendered menu in the browser**

Open the task center, hover a task-list row to reveal `⋯`, open its menu, and confirm it displays only “重命名” and “移除” with no divider.

- [ ] **Step 6: Preserve the user-owned working tree**

Do not stage, commit, merge, push, reset, or clean the repository. This task runs directly in an existing dirty `master` workspace.
