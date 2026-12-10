# 新建缺陷弹窗紧凑字段间距 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将新建缺陷弹窗桌面端标签列从 `112px` 收紧为 `72px`，列间距从 `12px` 收紧为 `8px`，同时保持移动端布局和其他交互不变。

**Architecture:** 继续使用现有三列 CSS Grid，不改 HTML 或 JavaScript。先让现有布局合同测试期望新尺寸并观察 RED，再做两处 CSS 数值替换；最后统一更新本地资源缓存 token，确保部署后浏览器加载新样式。

**Tech Stack:** HTML/CSS、Node.js `node:test`、Codex in-app browser

---

### Task 1: 收紧桌面端字段网格

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:8145-8157`
- Modify: `frontend/styles-ui-system.css:7254-7264`

- [ ] **Step 1: 更新布局合同测试为新尺寸**

将桌面端字段网格断言改为同时要求 `72px` 标签列和 `8px` 间距：

```js
assert.match(
  uncommentedSystemCss,
  /\.bug-create-field-row\s*\{[^}]*grid-template-columns:\s*24px\s+72px\s+minmax\(0,\s*1fr\)[^}]*gap:\s*8px/,
);
```

保留同一测试中移动端 `24px minmax(0, 1fr)` 的断言，不修改任务中心相关合同。

- [ ] **Step 2: 运行聚焦测试并确认 RED**

Run:

```powershell
node --test --test-name-pattern "defect create modal keeps header and footer visible around one scroll body" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL；生产 CSS 仍为 `24px 112px minmax(0, 1fr)` 且 `gap: 12px`。

- [ ] **Step 3: 最小修改生产 CSS**

将字段行规则改为：

```css
body.ui-a-theme .bug-create-field-row {
  display: grid;
  grid-template-columns: 24px 72px minmax(0, 1fr);
  align-items: center;
  box-sizing: border-box;
  min-width: 0;
  margin: 0;
  padding: 14px 0;
  gap: 8px;
  border: 0;
  border-bottom: 1px solid #edf1f6;
}
```

不修改 `@media (max-width: 760px)` 内现有两列布局。

- [ ] **Step 4: 运行聚焦测试并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern "defect create modal keeps header and footer visible around one scroll body" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

### Task 2: 更新静态资源缓存版本

**Files:**
- Modify: `frontend/index.html:8-12,3052`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs` 中缓存合同及 fixtures

- [ ] **Step 1: 先只更新缓存合同期望值**

将测试中的统一版本常量改为：

```js
const expectedVersion = "20260818-bug-create-compact-spacing-v1";
```

- [ ] **Step 2: 运行缓存合同并确认 RED**

Run:

```powershell
node --test --test-name-pattern "cache contract|cache version|versions every entry asset" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL；活动 CSS/JS 入口仍使用 `20260818-bug-create-modal-rich-text-v1`。

- [ ] **Step 3: 最小替换活动入口 token**

把以下本地资源 URL 中的旧 token 统一替换为 `20260818-bug-create-compact-spacing-v1`：

- `frontend/index.html` 的 5 个本地 CSS 和 `/app.js`。
- `frontend/app.js` 顶部 3 个静态模块 import。
- `frontend/tests/ui-design-system.test.mjs` 的缓存 fixtures。

路径、顺序、业务文案和 localStorage key 均不改变。

- [ ] **Step 4: 运行缓存合同并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern "cache contract|cache version|versions every entry asset" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS，且旧 token 在 `frontend/index.html`、`frontend/app.js`、缓存测试中为 0 处。

### Task 3: 回归与浏览器验收

**Files:**
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 运行完整前端回归与语法检查**

Run:

```powershell
node --test --test-reporter=dot frontend/tests/*.test.mjs
node --check frontend/app.js
node --check frontend/bug-rich-text.js
git diff --check -- frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: 前端测试全部通过，两个脚本语法检查退出码为 0，diff-check 无空白错误。

- [ ] **Step 2: 桌面浏览器验收**

重新加载 `http://127.0.0.1:8080/`，打开新建缺陷弹窗，读取第一条字段行的 computed style：

```js
const rowStyle = getComputedStyle(document.querySelector('#bugForm .bug-create-field-row'));
({ columns: rowStyle.gridTemplateColumns, gap: rowStyle.gap });
```

Expected: 三列实际宽度对应 `24px 72px` 与剩余控件列，`gap` 为 `8px`；所有控件左边缘继续对齐。

- [ ] **Step 3: 移动端浏览器验收**

将视口设为 `640x720`，确认字段标签和控件仍按原两列布局堆叠，表单 `scrollWidth === clientWidth`，无横向溢出；随后恢复桌面视口。

- [ ] **Step 4: 保留共享工作区状态**

不执行 `git add`、`git commit`、`git reset` 或 `git clean`；本实施只交付已验证的工作区改动。
