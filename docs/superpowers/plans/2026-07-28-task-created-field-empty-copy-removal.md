# 移除已创建字段空状态文字 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除已创建字段页签中无字段或搜索无结果时的提示文字。

**Architecture:** 清理 `frontend/index.html` 中的空状态段落、`frontend/app.js` 中的元素引用和动态文案、`frontend/styles-ui-system.css` 中的空状态专用样式。字段列表仍按现有逻辑清空，搜索框与底部操作保持不变。

**Tech Stack:** 原生 HTML、CSS、JavaScript、Node.js 内置测试运行器。

---

### Task 1: 清理已创建字段的空状态提示

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: 增加失败的空状态回归测试**

在 `task center can attach saved custom fields through the created-field picker` 测试中加入：

```js
assert.doesNotMatch(taskCustomFieldModal, /taskCustomFieldCreatedEmpty|暂无已创建字段|未找到已创建字段/);
assert.doesNotMatch(appJs, /taskCustomFieldCreatedEmpty|暂无已创建字段|未找到已创建字段/);
assert.doesNotMatch(uncommentedSystemCss, /task-custom-field-created-empty/);
```

- [ ] **Step 2: 验证新断言失败**

运行：

```powershell
node --test --test-name-pattern="task center can attach saved custom fields" frontend/tests/ui-design-system.test.mjs
```

预期：测试失败，因为现有空状态元素、动态文案和 CSS 仍存在。

- [ ] **Step 3: 删除空状态实现**

删除 `#taskCustomFieldCreatedEmpty` 段落、`elements.taskCustomFieldCreatedEmpty` 引用、`renderTaskCustomFieldCreatedList()` 中的 `hidden` 和 `textContent` 赋值，以及 `.task-custom-field-created-empty` CSS 规则。

- [ ] **Step 4: 验证定向测试通过**

运行：

```powershell
node --test --test-name-pattern="task center can attach saved custom fields" frontend/tests/ui-design-system.test.mjs
```

预期：`pass 1`，`fail 0`。

- [ ] **Step 5: 执行完整验证**

运行：

```powershell
node --test frontend/tests/*.test.mjs
node --check frontend/app.js
git diff --check
```

预期：全部测试通过、脚本语法正确、改动无空白错误。
