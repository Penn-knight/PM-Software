# 缺陷列表精简 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将缺陷管理页精简为缺陷列表，不保留子页签、筛选栏、关联追踪、评论和附件区域。

**Architecture:** 前端仍使用现有 `bugs` 视图和 `loadBugs()` 列表请求。删除只服务于被移除 DOM 的元素缓存和事件绑定，保留其它 BUG 面板与现有接口，避免扩展为后端改造。

**Tech Stack:** 原生 HTML、CSS、浏览器 JavaScript、Node.js `node:test`。

---

### Task 1: 固化缺陷页精简契约

**Files:**
- Modify: `frontend/index.html:112-132,1133-1263`
- Modify: `frontend/styles-ui-system.css:237-247`
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 写入失败测试**

```js
test("bug management renders only the defect list workspace and table", () => {
  assert.match(uncommentedHtml, /<section\b[^>]*\bid="bugListSection"[^>]*>[\s\S]*?缺陷列表[\s\S]*?<\/section>/i);
  assert.doesNotMatch(html, /<div class="module-tabs">[\s\S]*?data-tab="bug-list"/);
  assert.doesNotMatch(html, /<form id="bugFilterForm"/);
  assert.doesNotMatch(html, /<section class="detail-layout">[\s\S]*?<h2>关联追踪<\/h2>/);
  assert.doesNotMatch(html, /<h2>BUG 评论<\/h2>|<h2>BUG 附件<\/h2>/);
  assert.match(uncommentedSystemCss, /data-active-view="bugs"\][\s\S]*?project-scope-section[\s\S]*?display:\s*none/i);
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: 失败，指出页面仍含 `BUG 列表` 工作页签、`bugFilterForm` 和关联区域。

- [ ] **Step 3: 提交测试变更**

```bash
git add frontend/tests/ui-design-system.test.mjs
git commit -m "test: cover simplified defect list"
```

### Task 2: 移除缺陷页冗余标记与监听

**Files:**
- Modify: `frontend/index.html:1133-1263`
- Modify: `frontend/app.js:255-320,1091-1199,5072-5320`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 删除页面区域并改造左侧工作区**

在 `frontend/index.html` 中新增仅供缺陷页显示的 `bugListSection`，使用与其它工作子页签一致的缩进圆点和 `缺陷列表` 文案；删除 `module-tabs`、`bugFilterForm` 和 `bug-list` 面板内的关联追踪、评论、附件节点；保留列表标题、刷新按钮和 `bugTableBody`。在 `frontend/styles-ui-system.css` 中仅在 `data-active-view="bugs"` 时隐藏原始项目范围工作区、显示 `bugListSection`。

- [ ] **Step 2: 删除失效的元素与事件引用**

从 `frontend/app.js` 的 `elements` 映射及 `on(...)` 事件绑定中移除仅供缺陷页 DOM 使用的 `bugFilterForm`、`bugCommentForm`、`bugAttachmentForm`、`bugComments`、`bugAttachments`；同步清除只用于这些节点的筛选/重置/导出调用。保留供任务、用例共用的评论与附件函数。

- [ ] **Step 3: 运行回归测试确认通过**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: 所有测试通过，新增缺陷页契约测试通过。

- [ ] **Step 4: 提交实现变更**

```bash
git add frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: simplify defect list page"
```

### Task 3: 最终核验

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 检查删除范围**

Run: `rg -n "bugFilterForm|bugCommentForm|bugAttachmentForm|<h2>关联追踪</h2>|<h2>BUG 评论</h2>|<h2>BUG 附件</h2>" frontend\\index.html frontend\\app.js`

Expected: 不返回仅服务于缺陷列表已删除区域的引用；任务与用例页的同名区域不在本次检查范围内。

- [ ] **Step 2: 运行完整前端界面测试**

Run: `node --test frontend\\tests\\ui-design-system.test.mjs`

Expected: exit code 0，0 failures。
