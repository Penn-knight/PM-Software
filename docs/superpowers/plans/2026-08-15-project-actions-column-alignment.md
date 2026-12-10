# Project Actions Column Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让项目列表“操作”表头与每行第一个“编辑”操作使用同一条左边线。

**Architecture:** 在现有项目表 HTML 和行渲染器中增加项目专用操作列类，并在 UI 系统样式中限定居中规则。保持列宽、按钮组件和权限逻辑不变。

**Tech Stack:** HTML、原生 JavaScript、CSS、Node.js `node:test`

---

### Task 1: 锁定操作列对齐合同

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: 写失败测试**

断言项目表头包含 `project-actions-heading`，项目行操作单元格包含 `project-actions-cell`；断言表头和单元格左对齐，按钮组从左侧开始，第一个按钮无左内边距。

- [x] **Step 2: 运行测试确认 RED**

Run: `node --test --test-name-pattern="project action column aligns" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为现有项目操作列没有专用类和居中规则。

### Task 2: 实现项目操作列居中

**Files:**
- Modify: `frontend/index.html:427`
- Modify: `frontend/app.js:7587-7593`
- Modify: `frontend/styles-ui-system.css:5205-5220`

- [x] **Step 1: 写最小实现**

为表头和操作单元格添加专用类；使用项目表限定选择器将表头、单元格和按钮组统一左对齐，并移除第一个按钮的左内边距。

- [x] **Step 2: 运行聚焦测试确认 GREEN**

Run: `node --test --test-name-pattern="project action column aligns" frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

### Task 3: 缓存与完整验证

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: 更新缓存标记**

将前端入口缓存标记统一更新为 `20260815-project-actions-align-v1`，同步测试断言。

- [x] **Step 2: 运行完整验证**

运行 JavaScript 语法检查、聚焦测试、完整 UI 测试和 `git diff --check`；按用户要求不提交代码。
