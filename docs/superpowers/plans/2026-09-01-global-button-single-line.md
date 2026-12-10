# 全局按钮文字单行显示 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 UI A 主题中的所有原生操作按钮默认保持单行显示，同时保留任务详情长文本按钮的多行展示能力。

**Architecture:** 在最后加载的设计系统样式表中建立 `body.ui-a-theme button` 全局契约，使静态按钮和动态生成按钮自动继承单行行为；通过更具体的业务选择器登记长文本按钮例外。使用现有 CSS 解析辅助函数编写合同测试，锁定默认规则和例外规则，不修改按钮尺寸、DOM 或交互逻辑。

**Tech Stack:** CSS、HTML、Node.js 内置测试运行器、`node:assert/strict`

---

### Task 1: 建立全局按钮单行契约

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:11343-11382`
- Modify: `frontend/styles-ui-system.css:1348-1362`
- Modify: `frontend/styles-ui-system.css`（UI A 全局基础规则区域）

- [ ] **Step 1: 记录修改前完整测试基线**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 记录测试总数、通过数、失败数及每个失败测试的名称。工作区可能已有与本任务无关的失败；该基线用于 Step 7 判断本任务是否引入新失败，不得省略。

- [ ] **Step 2: 先写失败的 CSS 合同测试**

在 `test("standard single-line controls share one global height and vertical alignment contract", ...)` 后新增：

```js
test("all native action buttons stay on one line unless explicitly exempted", () => {
  const globalButtonDeclarations = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme button",
  );
  const longTextButtonDeclarations = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme .task-detail-text-button",
  );

  assert.ok(
    globalButtonDeclarations.some((block) =>
      declarationValue(block, "white-space") === "nowrap"),
    "every native action button must inherit the global single-line contract",
  );
  assert.ok(
    longTextButtonDeclarations.some((block) =>
      declarationValue(block, "white-space") === "pre-wrap"),
    "the task-detail long-text trigger must remain an explicit multiline exception",
  );
});
```

- [ ] **Step 3: 运行聚焦测试并确认 RED**

Run:

```powershell
node --test --test-name-pattern "all native action buttons stay on one line unless explicitly exempted" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，消息包含 `every native action button must inherit the global single-line contract`，因为当前不存在精确选择器 `body.ui-a-theme button`。如果失败原因是语法错误或文件读取错误，先修正测试再重新运行，直到它因缺少全局规则而失败。

- [ ] **Step 4: 添加最小全局规则并登记明确例外**

在 `frontend/styles-ui-system.css` 的 UI A 全局基础规则区域添加：

```css
/* Native action labels stay intact; responsive action rows may wrap whole buttons. */
body.ui-a-theme button {
  white-space: nowrap;
}
```

将现有长文本按钮选择器从：

```css
.task-detail-text-button {
```

改为：

```css
body.ui-a-theme .task-detail-text-button {
```

保留该规则中已有的：

```css
white-space: pre-wrap;
```

不要修改按钮宽度、高度、内边距、颜色、字体、圆角、禁用状态、焦点状态、HTML 或 JavaScript。

- [ ] **Step 5: 运行聚焦测试并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern "all native action buttons stay on one line unless explicitly exempted" frontend/tests/ui-design-system.test.mjs
```

Expected: 1 test pass，0 fail。

- [ ] **Step 6: 运行按钮相关隔离回归测试**

Run:

```powershell
node --test --test-name-pattern "all native action buttons stay on one line unless explicitly exempted|standard text buttons share global height, typography, and semantic colors|bug list exposes the requested new-defect split control|task toolbar fields and the new-task button share one exact control height" frontend/tests/ui-design-system.test.mjs
```

Expected: 4 tests pass，0 fail。该命令同时确认全局规则没有破坏公共按钮设计令牌、“+ 新建缺陷”分割按钮和任务工具栏按钮高度。

- [ ] **Step 7: 运行完整 UI 测试并比较基线**

实现后再次运行：

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 新增测试通过，且相较修改前基线没有新增失败。若仓库已有与本任务无关的失败，逐项比对测试名称并保留真实结果，不得把已知失败描述为全绿。

- [ ] **Step 8: 完成静态检查和浏览器验收**

Run:

```powershell
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: `git diff --check` 无错误；差异只包含全局按钮规则、长文本按钮选择器收窄和对应合同测试。

在可用浏览器中打开应用，检查页面顶部、任务列表、缺陷列表、常用弹窗和窄视口：

- 普通操作按钮的文字不拆行；
- 空间不足时由已有操作容器移动整个按钮，而不是在按钮内部换行；
- 任务详情长文本按钮仍保留原有换行和空白；
- “+ 新建缺陷”保持 132px × 28px 的既有尺寸。

- [ ] **Step 9: 只提交目标改动**

因为工作区存在用户的其他未提交修改，只暂存这两个文件中的目标 hunks。确认暂存区不包含其他变更后运行：

```powershell
git diff --cached --check
git diff --cached --stat
git commit -m "fix: keep action button labels on one line"
```

Expected: 提交仅包含 `frontend/styles-ui-system.css` 和 `frontend/tests/ui-design-system.test.mjs` 的目标 hunks。
