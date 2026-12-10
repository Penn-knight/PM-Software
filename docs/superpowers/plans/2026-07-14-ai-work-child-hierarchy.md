# AI 工作子项层级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 使 AI 工作区域的模块、版本号和生成按钮呈现为与项目项一致的子层级。

**Architecture:** 在既有 `#aiGenerateForm` 内添加仅供样式使用的子项标签和现有圆点类；由 A 主题样式定义缩进，不改 JavaScript 或 API。

**Tech Stack:** 原生 HTML、CSS、Node.js 内置测试。

---

### Task 1: 锁定 AI 工作子项层级

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

要求模块和版本标签均有 `.ai-work-child` 与 `.project-dot`，并要求主题 CSS 为子项提供左内边距、为输入和生成按钮提供更深的内容缩进。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: AI 工作层级测试失败，提示缺少子项标签或缩进规则。

### Task 2: 最小层级样式

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add child markup**

为模块和版本标签添加 `.ai-work-child`，并在标签文字前放置现有 `.project-dot`。

- [ ] **Step 2: Add scoped CSS**

在 AI 侧栏范围内为 `.ai-work-child` 设置项目项级别的左缩进，并让输入、选择器和提交按钮继承子内容缩进。

- [ ] **Step 3: Run test to verify it passes**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: 50 tests pass, 0 failures.
