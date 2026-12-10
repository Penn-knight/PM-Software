# 全局文字操作按钮视觉统一 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将系统内现有文字操作按钮统一为 28px 高、14px/500 字体、12px 水平内边距、8px 圆角且无阴影位移的紧凑视觉，同时保留登录页、导航、菜单、图标按钮及布局宽度例外。

**Architecture:** 保持表单控件的 `--ui-control-height: 36px` 不变，将按钮高度从控件高度中解耦为独立 `28px` 令牌。在最后加载的设计系统样式表中扩展既有文字按钮注册表，统一最终尺寸和排版；分割按钮、AI 侧栏满宽按钮、弹窗固定宽度及登录页通过更具体规则保留结构例外。合同测试验证令牌、注册按钮、四个截图按钮、排除项和最终级联。

**Tech Stack:** CSS、HTML、Node.js 内置测试运行器、`node:assert/strict`

---

### Task 1: 建立 28px 文字操作按钮视觉契约

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:11320-11530`
- Modify: `frontend/styles-ui-system.css:24-52`
- Modify: `frontend/styles-ui-system.css:10248-10340`

- [ ] **Step 1: 记录修改前完整 UI 测试基线**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 记录总数、通过数、失败数及失败测试名称。当前共享工作区可能有与按钮任务无关的既有失败；后续完整回归必须逐名比较。

- [ ] **Step 2: 先修改令牌与注册表合同测试**

在 `test("standard single-line controls share one global height and vertical alignment contract", ...)` 中，将主题令牌断言调整为字段与按钮分离：

```js
assert.ok(
  themeDeclarations.some((block) =>
    declarationValue(block, "--ui-control-height") === "36px" &&
    declarationValue(block, "--ui-button-height") === "28px" &&
    declarationValue(block, "--ui-button-padding-inline") === "12px" &&
    declarationValue(block, "--ui-button-radius") === "var(--ui-radius-control)"),
  "fields must remain 36px while text action buttons use the shared 28px compact contract",
);
```

保留后续 input/select 使用 `--ui-control-height` 的断言，不把表单控件压缩到 28px。

在 `test("standard text buttons share global height, typography, and semantic colors", ...)` 中，将 `buttonSelectors` 更新为：

```js
const buttonSelectors = [
  "body.ui-a-theme .primary-button",
  "body.ui-a-theme .ghost-button",
  "body.ui-a-theme .tool-button",
  "body.ui-a-theme .modal-btn-save",
  "body.ui-a-theme .modal-btn-cancel",
  "body.ui-a-theme .modal-btn-danger",
  "body.ui-a-theme .project-create-header-button",
  "body.ui-a-theme .defect-column-menu-toggle",
  "body.ui-a-theme .table-field-config-button",
  "body.ui-a-theme .defect-create-primary",
  "body.ui-a-theme .defect-create-menu-toggle",
  "body.ui-a-theme .link-button",
];
```

将 `requiredTokens` 中的按钮尺寸项改为并扩展为：

```js
["--ui-button-height", "28px"],
["--ui-button-padding-inline", "12px"],
["--ui-button-radius", "var(--ui-radius-control)"],
["--ui-button-font-size", "14px"],
["--ui-button-font-weight", "500"],
```

将每个注册选择器的共同声明断言扩展为：

```js
declarations.some((block) =>
  declarationValue(block, "height") === "var(--ui-button-height) !important" &&
  declarationValue(block, "min-height") === "var(--ui-button-height) !important" &&
  declarationValue(block, "box-sizing") === "border-box" &&
  declarationValue(block, "align-items") === "center" &&
  declarationValue(block, "justify-content") === "center" &&
  declarationValue(block, "padding") === "0 var(--ui-button-padding-inline) !important" &&
  declarationValue(block, "border-radius") === "var(--ui-button-radius) !important" &&
  declarationValue(block, "box-shadow") === "none !important" &&
  declarationValue(block, "transform") === "none !important" &&
  declarationValue(block, "font-size") === "var(--ui-button-font-size) !important" &&
  declarationValue(block, "font-weight") === "var(--ui-button-font-weight) !important")
```

- [ ] **Step 3: 添加四个截图按钮和排除项的失败断言**

在上述测试后新增：

```js
test("current primary and secondary action examples join the compact text-button family", () => {
  for (const pattern of [
    /<button\b[^>]*class="[^"]*primary-button[^"]*ai-work-submit[^"]*"[^>]*>\s*生成用例\s*<\/button>/,
    /<button\b[^>]*class="[^"]*primary-button[^"]*"[^>]*data-open-task-create[^>]*>\+\s*新建任务<\/button>/,
    /<button\b[^>]*class="[^"]*primary-button[^"]*"[^>]*data-open-project-create[^>]*>\+\s*新建项目<\/button>/,
    /<button\b[^>]*class="[^"]*ghost-button[^"]*"[^>]*data-refresh-work[^>]*>移动用例<\/button>/,
  ]) {
    assert.match(uncommentedHtml, pattern);
  }

  const aiSubmit = declarationsForExactSelector(
    uncommentedSystemCss,
    'body.ui-a-theme:not(.is-login)[data-active-view="ai"] .ai-sidebar-generator .ai-work-submit',
  ).at(-1) ?? "";
  assert.equal(declarationValue(aiSubmit, "width"), "calc(100% - 20px)");

  const loginButton = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme.is-login .login-panel .primary-button",
  ).at(-1) ?? "";
  assert.equal(declarationValue(loginButton, "height"), "46px !important");
  assert.equal(declarationValue(loginButton, "min-height"), "46px !important");

  const longTextButton = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme .task-detail-text-button",
  ).at(-1) ?? "";
  assert.equal(declarationValue(longTextButton, "white-space"), "pre-wrap");
});
```

- [ ] **Step 4: 运行聚焦测试并确认 RED**

Run:

```powershell
node --test --test-name-pattern "standard single-line controls share one global height and vertical alignment contract|standard text buttons share global height, typography, and semantic colors|current primary and secondary action examples join the compact text-button family" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL。令牌仍将按钮绑定到 `36px`，注册表尚无统一 padding/radius/shadow/transform，登录页最终规则也未以 `!important` 保留 46px。

- [ ] **Step 5: 将按钮令牌与字段令牌解耦**

在 `body.ui-a-theme` 令牌区保留：

```css
--ui-control-height: 36px;
```

将按钮令牌定义更新为：

```css
--ui-button-height: 28px;
--ui-button-padding-inline: 12px;
--ui-button-radius: var(--ui-radius-control);
--ui-button-font-size: 14px;
--ui-button-font-weight: 500;
```

- [ ] **Step 6: 扩展最终文字按钮注册表**

在 `frontend/styles-ui-system.css` 的 `Standard text actions` 最终注册表中保留现有选择器列表，并为共同声明补齐：

```css
box-sizing: border-box;
display: inline-flex;
align-items: center;
justify-content: center;
height: var(--ui-button-height) !important;
min-height: var(--ui-button-height) !important;
padding: 0 var(--ui-button-padding-inline) !important;
border-radius: var(--ui-button-radius) !important;
box-shadow: none !important;
transform: none !important;
font-size: var(--ui-button-font-size) !important;
font-weight: var(--ui-button-font-weight) !important;
```

不要修改主、次、危险按钮的现有颜色令牌和交互色规则。

- [ ] **Step 7: 恢复结构性例外**

在共同注册表之后保留分割按钮结构：

```css
body.ui-a-theme .defect-list-actions > .defect-create-actions > .defect-create-primary {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0 var(--ui-button-padding-inline) !important;
  border-radius: var(--ui-button-radius) 0 0 var(--ui-button-radius) !important;
  white-space: nowrap;
}

body.ui-a-theme .defect-list-actions > .defect-create-actions > .defect-create-menu-toggle {
  flex: 0 0 30px;
  width: 30px;
  padding: 0 !important;
  border-radius: 0 var(--ui-button-radius) var(--ui-button-radius) 0 !important;
}
```

为普通项目头部按钮恢复内容自适应宽度：

```css
body.ui-a-theme .project-create-header-button {
  min-width: 0;
}
```

在最终注册表之后为登录页保留现有品牌入口：

```css
body.ui-a-theme.is-login .login-panel .primary-button {
  height: 46px !important;
  min-height: 46px !important;
  padding: 0 20px !important;
  border-radius: 11px !important;
  box-shadow:
    0 10px 20px rgba(83, 147, 204, .22),
    0 1px 0 rgba(255, 255, 255, .34) inset !important;
  font-weight: 700 !important;
  letter-spacing: .1em;
}

body.ui-a-theme.is-login .login-panel .primary-button:hover {
  transform: translateY(-2px) !important;
}

body.ui-a-theme.is-login .login-panel .primary-button:active {
  transform: translateY(0) !important;
}
```

AI 侧栏 `.ai-work-submit` 的宽度和 margin 规则不修改；弹窗已有固定宽度规则不修改。

- [ ] **Step 8: 运行聚焦与按钮族回归并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern "standard single-line controls share one global height and vertical alignment contract|standard text buttons share global height, typography, and semantic colors|current primary and secondary action examples join the compact text-button family|all native action buttons stay on one line unless explicitly exempted|bug list exposes the requested new-defect split control|task toolbar fields and the new-task button share one exact control height" frontend/tests/ui-design-system.test.mjs
```

Expected: 6 tests pass，0 fail。

- [ ] **Step 9: 检查目标差异并提交核心契约**

Run:

```powershell
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: 差异只包含按钮令牌、文字按钮最终注册表、结构例外和对应测试。只暂存目标 hunks 后提交：

```powershell
git diff --cached --check
git commit -m "fix: unify compact text action buttons"
```

---

### Task 2: 发布缓存版本并完成全量验收

**Files:**
- Modify: `frontend/index.html:8-12,3132`
- Modify: `frontend/tests/ui-design-system.test.mjs`（现有入口资源版本断言）

- [ ] **Step 1: 先将最新入口版本合同改为新版本**

在 `frontend/tests/ui-design-system.test.mjs` 中，将所有精确入口版本字面量：

```text
20260901-action-button-nowrap-v15
```

替换为：

```text
20260901-compact-text-actions-v16
```

只替换该精确旧值，不修改历史版本常量或其他模块版本。

- [ ] **Step 2: 运行缓存相关测试并确认 RED**

Run:

```powershell
node --test --test-name-pattern "latest defect detail layout invalidates cached entry assets|defect fixed fields cache contract uses one version for every local frontend asset|defect list actions removal versions every local entry and imported module with one exact cache token|the app imports and creates one global assignee controller with the stable asset token" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，因为 `frontend/index.html` 仍引用 `20260901-action-button-nowrap-v15`。

- [ ] **Step 3: 更新配对入口资源版本**

在 `frontend/index.html` 中只更新以下两个入口：

```html
<link rel="stylesheet" href="/styles-ui-system.css?v=20260901-compact-text-actions-v16" />
<script type="module" src="/app.js?v=20260901-compact-text-actions-v16"></script>
```

不要改动 `styles.css`、`styles-v2.css`、日期样式、提醒样式或动态 import 的独立版本。

- [ ] **Step 4: 运行缓存与按钮测试并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern "latest defect detail layout invalidates cached entry assets|defect fixed fields cache contract uses one version for every local frontend asset|defect list actions removal versions every local entry and imported module with one exact cache token|the app imports and creates one global assignee controller with the stable asset token|current primary and secondary action examples join the compact text-button family|standard text buttons share global height, typography, and semantic colors" frontend/tests/ui-design-system.test.mjs
```

Expected: 6 tests pass，0 fail。

- [ ] **Step 5: 运行完整 UI 测试并与 Task 1 Step 1 基线比较**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 新增合同测试通过，且相较修改前基线没有新增失败。真实报告既有失败，不得将非全绿套件描述为通过。

- [ ] **Step 6: 完成浏览器验收**

在应用中检查项目管理、任务中心、缺陷管理、用例生成和常用弹窗：

- “生成用例”“+ 新建任务”“+ 新建项目”“移动用例”均为 28px 高、14px/500、12px 水平内边距、8px 圆角且无阴影位移；
- “生成用例”继续保持侧栏满宽；
- “+ 新建缺陷”继续保持 132px 总宽度和 30px 菜单分区；
- 弹窗对称按钮可以保留固定宽度；
- 登录按钮仍为 46px，导航、页签、菜单、图标按钮和任务详情长文本按钮保持原样；
- 窄视口中按钮文字不换行，容器负责换行或滚动。

- [ ] **Step 7: 检查并提交缓存发布改动**

Run:

```powershell
git diff --check -- frontend/index.html frontend/tests/ui-design-system.test.mjs
git diff -- frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Expected: 只包含两个配对入口版本和对应精确测试字面量。只暂存目标 hunks 后提交：

```powershell
git diff --cached --check
git commit -m "chore: version compact text actions"
```
