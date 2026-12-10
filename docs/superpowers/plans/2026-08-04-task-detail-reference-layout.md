# 任务详情参考布局 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 使任务详情抽屉在保留真实操作能力的前提下匹配参考图的紧凑布局。

**Architecture:** `renderTaskDetailDrawer` 继续生成抽屉内容，但将默认展示态与临时编辑态分开；事件委托复用现有保存接口。CSS 只负责参考图的行式布局、编辑态和评论底部区域。

**Tech Stack:** Vanilla JavaScript、CSS、Node static tests。

---

### Task 1: 锁定参考布局契约

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [x] **Step 1: 写失败的布局断言**

断言抽屉渲染 `task-detail-compact-row`、`task-detail-inline-value`、`task-detail-comment-composer`，并且默认内容不直接包含负责人、日期、清单、优先级的 `<select>` 或 `<input>`。

- [x] **Step 2: 运行失败测试**

Run: `node --test --test-name-pattern="reference layout" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL，因为当前实现将字段编辑器直接渲染在主体中。

### Task 2: 重构抽屉渲染与编辑态

**Files:**
- Modify: `frontend/app.js`

- [x] **Step 1: 实现默认展示行**

`renderTaskDetailDrawer` 使用行式标签与文本值渲染属性；点击 `data-task-detail-edit-field` 后只替换该行内容为选择器或日期输入框。

- [x] **Step 2: 复用保存逻辑**

编辑器 change、标题 Enter/blur、描述 blur 继续调用 `saveTaskDetailField`、`refreshTaskDetailDrawer`；评论、附件和子任务接口不变。

- [x] **Step 3: 运行布局测试**

Run: `node --test --test-name-pattern="reference layout" frontend/tests/ui-design-system.test.mjs`

Expected: PASS。

### Task 3: 对齐视觉与完整验证

**Files:**
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/index.html`

- [x] **Step 1: 实现紧凑行式样式**

将属性行改为图标、标签和值的紧凑排列；评论编辑器与关注人区域位于底部，宽度、间距、分隔线和操作按钮贴近参考图。

- [x] **Step 2: 更新缓存版本与运行完整验证**

Run: `node --check frontend/app.js`

Run: `node --test --test-reporter=dot frontend/tests/*.test.mjs`

Expected: syntax check and all tests pass.
