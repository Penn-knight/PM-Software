# 任务标题行内编辑 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让任务标题文字进入行内编辑，而标题单元格其余区域继续打开任务详情。

**Architecture:** `renderTaskTableRow` 生成分离的编辑触发器和详情命中区；任务列表的事件委托识别编辑、保存、取消和详情四类操作。编辑状态只保存在前端，成功后复用现有任务列表刷新。

**Tech Stack:** 原生 JavaScript、现有任务 REST API、Node `node:test`、CSS。

---

### Task 1: 锁定标题区域交互

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
test("task title text edits inline while its remaining cell area opens detail", () => {
  assert.match(appJs, /data-task-title-inline-edit/);
  assert.match(appJs, /data-task-detail-trigger/);
  assert.match(appJs, /data-task-title-inline-save/);
  assert.match(appJs, /event\.key\s*===\s*["']Enter["']/);
  assert.match(appJs, /event\.key\s*===\s*["']Escape["']/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because title-inline markers do not yet exist.

- [ ] **Step 3: Write minimal implementation**

Add a title-cell renderer, edit-state lifecycle, event handlers, and scoped styles required by the test.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 2: 验证真实页面行为

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Verify the page in the local browser**

Open Task Center, click a task title, save a changed title, then click the remaining blank title-cell area.

- [ ] **Step 2: Run complete regression suites**

Run: `node --test frontend/tests/ui-design-system.test.mjs frontend/tests/login-tech-background.test.mjs`

Run: `go test ./... -count=1` from `backend/`.

Expected: all tests pass.
