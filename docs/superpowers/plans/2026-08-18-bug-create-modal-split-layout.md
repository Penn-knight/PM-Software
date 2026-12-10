# 新建缺陷弹窗左右分栏布局 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在当前 760px 宽度的新建缺陷弹窗内实现参考图式的左侧编辑主区、右侧基础信息栏和固定底部操作。

**Architecture:** 仅重新组织 `#bugForm` 内已有字段的 DOM 分组并添加布局类；控件 `name`、id、data 属性、富文本宿主和事件处理保持不变。CSS 在桌面端使用两列嵌套区域，在 `760px` 以下回退单列；静态资源版本统一升级保证新样式可见。

**Tech Stack:** HTML、CSS、Node.js `node:test`

---

### Task 1: 用可执行结构合同锁定主区与侧栏

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:7850-7888,8145-8157`
- Modify: `frontend/index.html:2486-2604`

- [ ] **Step 1: 写入失败的主区/侧栏结构合同**

在 `defect create modal exposes fifteen vertical fields and only two explicit submit actions` 中提取 `#bugForm`，并断言：

```js
assert.match(form, /<section class="bug-create-main-panel">/);
assert.match(form, /<aside class="bug-create-side-panel"[^>]*aria-labelledby="bugCreateSidebarTitle">/);
assert.match(form, /<h4 id="bugCreateSidebarTitle"[^>]*>基础信息<\/h4>/);
assert.deepEqual(mainFields, ["title", "description", "reproduce_steps"]);
assert.deepEqual(sideFields, [
  "project_id", "assignee_id", "type", "is_reproducible", "platforms", "severity",
  "priority", "found_version_id", "related_task_id", "related_test_case_id", "images", "attachments",
]);
```

继续断言所有 15 个 `data-bug-create-field` 仅出现一次、两个富文本宿主保留、底部只有 `continue` 和 `close` 两个显式提交按钮。

- [ ] **Step 2: 运行聚焦测试并确认 RED**

Run:

```powershell
node --test --test-name-pattern "defect create modal exposes fifteen vertical fields" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL；当前表单没有 `bug-create-main-panel` 或 `bug-create-side-panel`。

- [ ] **Step 3: 最小重组 `#bugForm` 子节点**

将表单改为以下骨架，原有每个字段的完整控件标记原样放入相应区域：

```html
<form id="bugForm" class="modal-body defect-create-modal-body defect-create-split-form" aria-busy="false">
  <section class="bug-create-main-panel">
    <!-- title, description, reproduce_steps：保留原 id/name/data 属性 -->
  </section>
  <aside class="bug-create-side-panel" aria-labelledby="bugCreateSidebarTitle">
    <h4 id="bugCreateSidebarTitle">基础信息</h4>
    <!-- project_id through attachments：保留原 id/name/data 属性 -->
    <div class="defect-attachment-draft" data-bug-attachment-draft="create" aria-live="polite" hidden></div>
  </aside>
</form>
```

给主区的标题、描述、复现步骤行分别加入 `bug-create-main-title`、`bug-create-main-rich`；可见标签改为 `sr-only`，但 `bugCreateDescriptionLabel`、`bugCreateStepsLabel` id 和富文本 `aria-labelledby` 不变。

- [ ] **Step 4: 运行聚焦测试并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern "defect create modal exposes fifteen vertical fields|defect create and edit forms expose reusable rich-text hosts" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

### Task 2: 用 CSS 实现紧凑左右分栏与移动端回退

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:8145-8157`
- Modify: `frontend/styles-ui-system.css:7240-7615`

- [ ] **Step 1: 写入失败的布局合同**

在现有弹窗布局测试中增加以下断言：

```js
assert.match(uncommentedSystemCss, /\.defect-create-split-form\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+220px[^}]*column-gap:\s*20px/);
assert.match(uncommentedSystemCss, /\.bug-create-side-panel\s*\{[^}]*border-left:\s*1px\s+solid/);
assert.match(uncommentedSystemCss, /\.bug-create-side-panel\s+\.bug-create-field-row\s*\{[^}]*grid-template-columns:\s*74px\s+minmax\(0,\s*1fr\)/);
assert.match(uncommentedSystemCss, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.defect-create-split-form\s*\{[^}]*grid-template-columns:\s*1fr/);
```

- [ ] **Step 2: 运行聚焦测试并确认 RED**

Run:

```powershell
node --test --test-name-pattern "defect create modal keeps header and footer visible around one scroll body" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL；生产 CSS 还没有分栏规则。

- [ ] **Step 3: 实现最小桌面和移动端 CSS**

添加规则：

```css
body.ui-a-theme .defect-create-split-form {
  grid-template-columns: minmax(0, 1fr) 220px;
  column-gap: 20px;
  align-items: start;
  padding: 16px 24px 24px;
}

body.ui-a-theme .bug-create-main-panel { min-width: 0; }
body.ui-a-theme .bug-create-side-panel {
  min-width: 0;
  padding-left: 16px;
  border-left: 1px solid #edf1f6;
}
body.ui-a-theme .bug-create-side-panel .bug-create-field-row {
  grid-template-columns: 74px minmax(0, 1fr);
  padding: 8px 0;
  gap: 8px;
}
@media (max-width: 760px) {
  body.ui-a-theme .defect-create-split-form { grid-template-columns: 1fr; }
  body.ui-a-theme .bug-create-side-panel { padding-left: 0; border-left: 0; }
}
```

补齐主区标题和富文本行的单列规则，隐藏主区装饰图标、让富文本编辑器宽度填满主区；不修改 `.defect-create-modal-box` 的 760px 宽度和固定头尾规则。

- [ ] **Step 4: 运行聚焦测试并确认 GREEN**

Run:

```powershell
node --test --test-name-pattern "defect create modal keeps header and footer visible around one scroll body|defect rich-text fullscreen escapes modal transforms" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

### Task 3: 升级缓存 token 并完成回归

**Files:**
- Modify: `frontend/index.html:8-12,3052`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs` 缓存合同

- [ ] **Step 1: 将缓存合同期望值改为新 token 并确认 RED**

将预期统一版本改为：

```js
const expectedVersion = "20260818-bug-create-modal-split-layout-v1";
```

Run:

```powershell
node --test --test-name-pattern "cache contract|cache version|versions every entry asset" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL；入口仍使用旧 token。

- [ ] **Step 2: 更新全部本地入口 token 并确认 GREEN**

在 5 个本地 CSS、`/app.js` 入口、`app.js` 顶部 3 个 import 和缓存 fixtures 中，把旧 token 统一替换为 `20260818-bug-create-modal-split-layout-v1`；不改路径或 localStorage schema。

Run:

```powershell
node --test --test-name-pattern "cache contract|cache version|versions every entry asset" frontend/tests/ui-design-system.test.mjs
node --test --test-reporter=dot frontend/tests/*.test.mjs
node --check frontend/app.js
node --check frontend/bug-rich-text.js
git diff --check -- frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: 缓存专项与完整前端测试通过，两个脚本语法检查退出码为 0，diff-check 无空白错误。

- [ ] **Step 3: 不提交业务实现文件**

共享工作区包含用户既有未提交改动；不执行 `git add`、`git commit`、`git reset` 或 `git clean`。
