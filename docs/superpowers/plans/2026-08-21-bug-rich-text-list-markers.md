# 缺陷富文本列表标记恢复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 恢复缺陷富文本编辑器中有序列表的十进制编号和无序列表的实心圆点，并保持所有非编辑器列表的现有样式。

**Architecture:** 保留现有 `insertOrderedList` / `insertUnorderedList` 命令、语义化 `ol/ul/li` 数据和全局列表重置。仅在最终 UI 样式层增加 `.bug-rich-text-editable` 作用域的原生列表恢复规则，以 CSS 解决显示问题，不改写编辑器内容或提交链路。

**Tech Stack:** 原生 contenteditable/HTML 列表、CSS 级联、Node.js `node:test`

---

## 文件结构

- `frontend/styles-ui-system.css`：在缺陷富文本编辑区内恢复 `ol`、`ul`、`li` 的浏览器列表语义样式。
- `frontend/tests/ui-design-system.test.mjs`：新增 CSS 契约测试，并同步统一静态资源缓存版本断言。
- `frontend/index.html`：刷新本地入口资源的统一缓存版本。
- `frontend/app.js`：仅刷新三个本地模块 import 的统一缓存版本，不改编辑器 JavaScript 行为。

这些目标文件在任务开始前已有未提交的前序成果，且 `frontend/app.js` 为既有未跟踪文件。实施时只做精确补丁和差异检查，不暂存或提交业务文件，避免把用户已有修改混入新提交。

### Task 1：用失败测试固定富文本列表标记契约

**Files:**
- Test: `frontend/tests/ui-design-system.test.mjs`，放在现有缺陷富文本编辑区样式测试附近

- [ ] **Step 1：新增列表标记 CSS 契约测试**

```js
test("defect rich-text semantic lists restore visible markers inside the editor only", () => {
  const shared = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme .bug-rich-text-editable :is(ol, ul)",
  ).at(-1);
  const ordered = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme .bug-rich-text-editable ol",
  ).at(-1);
  const unordered = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme .bug-rich-text-editable ul",
  ).at(-1);
  const item = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme .bug-rich-text-editable li",
  ).at(-1);

  assert.equal(declarationValue(shared, "list-style-position"), "outside");
  assert.equal(declarationValue(shared, "padding-inline-start"), "28px");
  assert.equal(declarationValue(shared, "margin-block"), "6px");
  assert.equal(declarationValue(ordered, "list-style-type"), "decimal");
  assert.equal(declarationValue(unordered, "list-style-type"), "disc");
  assert.equal(declarationValue(item, "display"), "list-item");
  assert.equal(declarationValue(item, "margin-block"), "2px");
  assert.match(stylesV2Css, /ul,ol\s*\{\s*list-style\s*:\s*none\s*\}/);

  const markerSelectors = extractSelectorPreludes(uncommentedSystemCss)
    .filter(selector => /list-style-(?:type|position)/.test(
      declarationsForExactSelector(uncommentedSystemCss, selector).join(" "),
    ));
  assert.ok(
    markerSelectors
      .filter(selector => selector.includes("bug-rich-text-editable"))
      .every(selector => selector.startsWith("body.ui-a-theme .bug-rich-text-editable")),
    "defect list marker restoration must stay scoped to the rich-text editable",
  );
});
```

- [ ] **Step 2：运行定向测试并确认红灯原因**

Run:

```powershell
node --test --test-name-pattern="defect rich-text semantic lists restore visible markers" frontend/tests/ui-design-system.test.mjs
```

Expected: `FAIL`，缺失 `.bug-rich-text-editable` 局部列表声明；不得因测试语法或解析辅助函数报错。

- [ ] **Step 3：检查测试增量**

Run:

```powershell
node --check frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/tests/ui-design-system.test.mjs
git diff -- frontend/tests/ui-design-system.test.mjs
```

Expected: 语法检查和 whitespace 检查通过；本 Task 只新增上述测试。

### Task 2：增加编辑器作用域的原生列表样式

**Files:**
- Modify: `frontend/styles-ui-system.css:8357`，紧跟 `.bug-rich-text-editable` 基础规则
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1：增加最小列表恢复规则**

```css
body.ui-a-theme .bug-rich-text-editable :is(ol, ul) {
  margin-block: 6px;
  padding-inline-start: 28px;
  list-style-position: outside;
}

body.ui-a-theme .bug-rich-text-editable ol {
  list-style-type: decimal;
}

body.ui-a-theme .bug-rich-text-editable ul {
  list-style-type: disc;
}

body.ui-a-theme .bug-rich-text-editable li {
  display: list-item;
  margin-block: 2px;
}
```

不得删除或修改 `frontend/styles-v2.css` 中的全局 `ul,ol{list-style:none}`，不得使用 `::before` 或 JavaScript 人工生成标记。

- [ ] **Step 2：运行定向测试并确认转绿**

Run:

```powershell
node --test --test-name-pattern="defect rich-text semantic lists restore visible markers" frontend/tests/ui-design-system.test.mjs
```

Expected: 新测试 `PASS`。

- [ ] **Step 3：运行富文本命令与规范化相邻测试**

Run:

```powershell
node --test --test-name-pattern="dispatches retained toolbar actions|keeps only supported rich-text elements|implicitly closes consecutive list items" frontend/tests/bug-rich-text.test.mjs
```

Expected: 相关命令、净化和列表节点测试全部 `PASS`，证明修复未改变数据结构。

- [ ] **Step 4：检查 CSS 作用域与差异**

Run:

```powershell
rg -n "list-style-(type|position)|padding-inline-start" frontend/styles-ui-system.css
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: 新声明只出现在 `.bug-rich-text-editable` 作用域，未新增全局 `ol`/`ul` 覆盖；无 whitespace 错误。由于文件包含任务前修改，本步骤不执行 `git add` 或 `git commit`。

### Task 3：刷新缓存版本并完成回归验证

**Files:**
- Modify: `frontend/index.html:8-12,3054`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs` 中当前统一缓存版本断言

- [ ] **Step 1：统一更新静态资源缓存令牌**

将三个文件中的精确旧令牌：

```text
20260821-bug-create-platform-outside-close-v1
```

统一替换为：

```text
20260821-bug-rich-text-list-markers-v1
```

不得改变本地资源 URL、加载顺序、测试语义或 Task Center 数据缓存 schema。

- [ ] **Step 2：验证缓存令牌分布**

Run:

```powershell
rg -n "20260821-bug-create-platform-outside-close-v1" frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
rg -n "20260821-bug-rich-text-list-markers-v1" frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: 第一条命令无匹配；第二条命令覆盖 `index.html` 的 6 处、`app.js` 的 3 处以及测试中原有的 22 处，共 31 处。

- [ ] **Step 3：运行语法检查**

Run:

```powershell
node --check frontend/app.js
node --check frontend/tests/ui-design-system.test.mjs
```

Expected: 两条命令退出码均为 `0`。

- [ ] **Step 4：运行 UI 设计系统完整测试**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 全部测试 `PASS`，失败数为 `0`。

- [ ] **Step 5：运行前端完整测试**

Run:

```powershell
node --test frontend/tests/*.test.mjs
```

Expected: 全部测试 `PASS`，失败数为 `0`。

- [ ] **Step 6：最终作用域与差异检查**

Run:

```powershell
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git status --short -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: 无新增 whitespace 错误；人工确认本次增量仅为编辑器作用域的列表样式、对应测试和统一缓存令牌更新。目标文件含任务前修改，因此不创建业务代码提交。
