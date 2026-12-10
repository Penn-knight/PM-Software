# 已创建字段页签底部按钮显示规则 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在“已创建字段”页签中完全隐藏“创建字段”按钮，并保留正确的取消与添加操作。

**Architecture:** `frontend/app.js` 已根据当前页签为两个主按钮设置 `hidden`。本次只为该弹窗底部的保存按钮增加一个显式的 CSS 隐藏规则，防止通用按钮样式让带 `hidden` 的元素继续参与布局；静态测试同时锁定这条规则。

**Tech Stack:** 原生 HTML、CSS、JavaScript、Node.js 内置测试运行器。

---

### Task 1: 隐藏非当前页签的主操作按钮

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: 写入失败的静态回归断言**

在 `task center can attach saved custom fields through the created-field picker` 测试中，加入断言，要求弹窗底部的保存按钮在拥有 `hidden` 属性时不参与布局：

```js
assert.match(
  uncommentedSystemCss,
  /\.task-custom-field-modal-foot\s+\.modal-btn-save\[hidden\]\s*\{[^}]*\bdisplay:\s*none\s*!important/,
  "the inactive custom-field footer action must be removed from layout",
);
```

- [ ] **Step 2: 验证断言失败**

运行：

```powershell
node --test --test-name-pattern="task center can attach saved custom fields" frontend/tests/ui-design-system.test.mjs
```

预期：测试失败，并显示缺少 `.task-custom-field-modal-foot .modal-btn-save[hidden]` 的隐藏规则。

- [ ] **Step 3: 增加最小作用域样式**

在 `frontend/styles-ui-system.css` 的 `.task-custom-field-modal-foot` 规则相邻位置加入：

```css
body.ui-a-theme .task-custom-field-modal-foot .modal-btn-save[hidden] {
  display: none !important;
}
```

这会让 `renderTaskCustomFieldModal()` 已设置的 `hidden` 状态在新建字段和已创建字段页签都可靠生效。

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
