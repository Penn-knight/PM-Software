# 任务中心操作间距 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 增大任务中心字段配置与新建任务按钮之间的距离，同时保持缺陷列表的原有间距。

**Architecture:** 保留共享的 8px 操作间距，并在其后添加任务中心精确选择器的 16px 覆盖规则。测试将分别断言共享基础规则和任务中心覆盖规则，避免缺陷列表回归。

**Tech Stack:** CSS、Node.js 内置测试运行器。

---

### Task 1: 添加任务中心专属操作间距

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:1274-1278`
- Modify: `frontend/styles-ui-system.css:2443-2448`

- [ ] **Step 1: 写入失败的样式断言**

保留共享 8px 规则断言，并添加任务中心精确选择器的 16px 断言：

```js
assert.match(
  uncommentedSystemCss,
  /\.defect-list-actions,\s*body\.ui-a-theme \.task-list-actions\s*\{[\s\S]*?gap:\s*8px;/,
  "the shared defect and task action baseline must remain 8px",
);
assert.match(
  uncommentedSystemCss,
  /body\.ui-a-theme \.task-list-actions\s*\{[\s\S]*?gap:\s*16px;/,
  "task center field-config and create-task actions must use wider spacing",
);
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: 任务中心 16px 覆盖规则断言失败，因为当前仅有共享 8px 规则。

- [ ] **Step 3: 最小化添加任务中心覆盖规则**

在现有共享操作间距规则之后添加：

```css
body.ui-a-theme .task-list-actions {
  gap: 16px;
}
```

不要修改 `.defect-list-actions`、工具栏的 `28px` 间距、按钮尺寸、字体或交互。

- [ ] **Step 4: 运行最终验证**

Run: `node --test frontend/tests/ui-design-system.test.mjs; node --check frontend/app.js; git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: 前端测试全部通过，语法和限定文件变更检查退出码均为 0。

- [ ] **Step 5: 核对选择器范围**

Run: `rg -n -C 3 "defect-list-actions|task-list-actions|gap: (8|16)px" frontend/styles-ui-system.css`

Expected: 共享规则保留 8px，任务中心单独规则为 16px，缺陷列表没有 16px 覆盖。
