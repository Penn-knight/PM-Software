# AI 用例页仅保留任务历史 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 移除 AI 用例页的输入与结果面板，仅显示可刷新的任务历史记录。

**Architecture:** 页面层只删除 `#aiView` 中的 `.ai-layout` 和任务历史说明，不变更应用状态、请求函数或后端接口。前端静态测试验证被删元素不可再出现，并验证保留的历史表格结构。

**Tech Stack:** 原生 HTML、JavaScript、Node.js 内置测试运行器。

---

### Task 1: 为删除范围添加回归测试

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:2006-2029`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

替换当前“AI generation exposes project-aware context fields”断言，使其检查 `#aiView` 不含 `#aiGenerateForm`、`#aiJobStatus`、`#aiDraftList`、`需求输入`、`生成结果` 和任务历史说明，同时保留 `#aiJobRows` 和带 `data-refresh-work` 的刷新按钮。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: AI 页面测试失败，指出仍存在生成表单或结果区域。

### Task 2: 删除截图框选的界面内容

**Files:**
- Modify: `frontend/index.html:1754-1813`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write minimal implementation**

删除 `#aiView` 中的 `<div class="split-grid ai-layout">...</div>`，并删除“任务历史”标题中的 `<p>查看当前项目的 AI 生成任务记录。</p>`。保留外层 `section.data-panel`、刷新按钮、表头和 `<tbody id="aiJobRows">`。

- [ ] **Step 2: Run test to verify it passes**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: 50 tests pass, 0 failures.

### Task 3: 最终核验

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Confirm retained and removed selectors**

Run: `rg -n 'aiGenerateForm|aiJobStatus|aiDraftList|aiJobRows|查看当前项目的 AI 生成任务记录' frontend\\index.html`

Expected: 仅 `aiJobRows` 出现在 `frontend/index.html`。

- [ ] **Step 2: Run the complete front-end test suite**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: exit code 0 with 50 passing tests and 0 failures.

No commit is planned: the repository has an unborn `master` branch and all workspace files are already untracked, so staging would capture unrelated user files.
