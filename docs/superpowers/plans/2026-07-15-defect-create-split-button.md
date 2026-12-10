# Defect Create Split Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the defect-list refresh action with a split “+ 新建缺陷” control that opens a creation dialog and exposes the requested import/export menu.

**Architecture:** The BUG list header owns the split-control markup. A new modal reuses the existing `bugForm` and its API submit handler. Small UI-only JavaScript controls the menu and modal state; no file import or download behavior is added.

**Tech Stack:** Static HTML, CSS, vanilla JavaScript, Node built-in test runner.

---

### Task 1: Lock the split-control contract with a failing static test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Assert the requested BUG-list controls exist and the old refresh action is absent**

```js
assert.match(bugView, /id="bugCreateButton"[^>]*>\+\s*新建缺陷<\/button>/);
assert.match(bugView, /id="bugCreateMenuButton"[^>]*aria-expanded="false"/);
assert.match(bugView, /id="bugCreateMenu"[^>]*hidden[\s\S]*?导入缺陷[\s\S]*?导出缺陷/);
assert.doesNotMatch(bugView, /data-refresh-work[^>]*>刷新<\/button>/);
assert.match(uncommentedHtml, /id="bugCreateModal"[^>]*class="modal-overlay"[^>]*hidden/);
```

- [ ] **Step 2: Run the complete static suite to verify the contract fails before implementation**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: the new BUG-list split-control test fails because the refresh button remains and the modal/menu do not exist.

### Task 2: Render and style the new split control and create dialog

**Files:**
- Modify: `frontend/index.html:1144-1151,2306-2570`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Replace the list-header refresh button with split-control markup**

```html
<div class="defect-create-actions">
  <button id="bugCreateButton" class="defect-create-primary" type="button">+ 新建缺陷</button>
  <button id="bugCreateMenuButton" class="defect-create-menu-toggle" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="bugCreateMenu">⌄</button>
  <div id="bugCreateMenu" class="defect-create-menu" role="menu" hidden>
    <button type="button" role="menuitem">导入缺陷</button>
    <button type="button" role="menuitem">导出缺陷</button>
  </div>
</div>
```

- [ ] **Step 2: Move the existing `bugForm` into a `bugCreateModal` overlay**

```html
<div id="bugCreateModal" class="modal-overlay" hidden>
  <div class="modal-box is-wide" role="dialog" aria-modal="true" aria-labelledby="bugCreateModalTitle">
    <div class="modal-head"><h3 id="bugCreateModalTitle">新建缺陷</h3><button type="button" class="modal-close" data-modal-close="bugCreateModal" aria-label="关闭新建缺陷弹窗">×</button></div>
    <form id="bugForm" class="form-grid">…现有缺陷字段…</form>
    <div class="modal-foot"><button type="button" class="modal-btn-cancel" data-modal-close="bugCreateModal">取消</button><button type="submit" form="bugForm" class="modal-btn-save">创建缺陷</button></div>
  </div>
</div>
```

- [ ] **Step 3: Add isolated CSS for the 40px split button and anchored two-row menu**

```css
body.ui-a-theme .defect-create-actions { position: relative; display: inline-flex; height: 40px; }
body.ui-a-theme .defect-create-primary,
body.ui-a-theme .defect-create-menu-toggle { border: 1px solid var(--ui-brand); background: #fff; color: var(--ui-brand); }
body.ui-a-theme .defect-create-menu { position: absolute; top: calc(100% + 4px); right: 0; z-index: 20; min-width: 112px; background: #fff; border: 1px solid var(--ui-border); }
```

### Task 3: Connect modal and dropdown interaction without expanding import/export scope

**Files:**
- Modify: `frontend/app.js:260-320,1628-1654`

- [ ] **Step 1: Add DOM references for the three split-control elements and modal**

```js
bugCreateButton: $("#bugCreateButton"),
bugCreateMenuButton: $("#bugCreateMenuButton"),
bugCreateMenu: $("#bugCreateMenu"),
bugCreateModal: $("#bugCreateModal"),
```

- [ ] **Step 2: Add explicit open/close helpers and event handlers**

```js
function closeBugCreateMenu() {
  elements.bugCreateMenu.hidden = true;
  elements.bugCreateMenuButton.setAttribute("aria-expanded", "false");
}

on(elements.bugCreateButton, "click", () => {
  elements.bugForm.reset();
  setProjectIDDefaults(state.activeProjectId);
  elements.bugCreateModal.hidden = false;
});
```

Toggle the menu from `bugCreateMenuButton`; close it for Escape and document clicks outside `.defect-create-actions`. On successful `bugForm` submit, close `bugCreateModal` after refreshing the current project list.

- [ ] **Step 3: Run the complete static suite to verify the implementation passes**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: all tests pass, including the new split-control contract.
