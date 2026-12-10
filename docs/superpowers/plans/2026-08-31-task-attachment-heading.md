# Task Detail Attachment Heading Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将任务中心任务详情的附件入口改为静态“回形针 + 附件”标题和右侧独立“+”按钮，并保证只有“+”能够打开现有图片/视频文件选择器。

**Architecture:** 保留现有隐藏文件输入框、事件委托选择器和全部上传/预览/删除/下载流程，只替换 `renderTaskDetailDrawer` 里的附件标题标记，并增加任务专属 CSS。通过源码结构测试锁定静态标题、唯一上传触发器、可访问名称和视觉布局，同时继续运行已有附件回归测试。

**Tech Stack:** Vanilla JavaScript、HTML 模板字符串、CSS、Node.js 内置测试运行器（`node --test`）。

---

## File map

- `frontend/app.js`：渲染任务详情附件标题；把现有上传数据属性只放到右侧“+”按钮上，复用已有点击路由。
- `frontend/styles-ui-system.css`：新增任务详情附件标题与“+”按钮的专属布局、悬停和键盘聚焦样式。
- `frontend/tests/ui-design-system.test.mjs`：新增结构、交互选择器和样式契约测试，并复用已有附件上传/预览回归覆盖。

### Task 1: Lock the approved task attachment heading contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:31161-31200`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing structure and style test**

在缺陷详情附件标题测试之后加入以下测试，明确任务详情与缺陷详情各自使用独立标题类，并要求上传数据属性只存在于“+”按钮：

```js
test("task detail attachment area keeps only the plus button interactive", () => {
  const renderBody = extractFunctionBody(appJs, /function\s+renderTaskDetailDrawer\s*\([^)]*\)\s*\{/);
  const section = renderBody.match(/<section class="task-detail-reference-section task-detail-attachment-section"[\s\S]*?<\/section>/)?.[0] || "";
  assert.notEqual(section, "", "task detail must render its dedicated attachment section");
  assert.match(section, /<div class="task-detail-attachment-heading">/);
  assert.match(section, /taskDetailTooltipIcon\("attachment",\s*"附件"\)/);
  assert.match(section, /<span class="task-detail-attachment-label">附件<\/span>/);
  const triggers = [...section.matchAll(/<button\b[^>]*>/g)]
    .map(match => match[0])
    .filter(tag => htmlTagHasExactAttribute(tag, "data-task-detail-attachment"));
  assert.equal(triggers.length, 1, "the plus button must be the only upload trigger");
  assert.equal(htmlTagHasExactAttribute(triggers[0], "type", "button"), true);
  assert.equal(htmlTagHasExactAttribute(triggers[0], "aria-label", "添加附件"), true);
  assert.equal(htmlTagHasExactAttribute(triggers[0], "title", "添加附件"), true);
  assert.match(section, /data-task-detail-attachment[^>]*>\+<\/button>/);
  assert.doesNotMatch(section, /task-detail-text-button/);
  assert.doesNotMatch(section, /<span[^>]*>添加附件<\/span>/);
  assert.match(section, /data-task-detail-attachment-input[^>]*accept="image\/\*,video\/\*"[^>]*multiple/);

  const drawerClick = extractFunctionBody(appJs, /on\(taskDetailDrawer,\s*"click",\s*\(event\)\s*=>\s*\{/);
  assert.match(drawerClick, /event\.target\.closest\("\[data-task-detail-attachment\]"\)[\s\S]*?data-task-detail-attachment-input[\s\S]*?\.click\(\)/);
  assert.match(systemCss, /\.task-detail-attachment-heading\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*18px\s+74px\s+minmax\(0,\s*1fr\)/);
  assert.match(systemCss, /\.task-detail-attachment-add\s*\{[^}]*justify-self:\s*end/);
  assert.match(systemCss, /\.task-detail-attachment-add:hover,[\s\S]*?\.task-detail-attachment-add:focus-visible/);
});
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```powershell
node --test --test-name-pattern="task detail attachment area keeps only the plus button interactive" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，因为当前任务附件区域仍是带“添加附件”文字的 `.task-detail-text-button`，且任务专属标题样式不存在。

- [ ] **Step 3: Commit the failing contract test**

```powershell
git add -- frontend/tests/ui-design-system.test.mjs
git commit -m "test: define task attachment heading contract"
```

### Task 2: Render and style the approved heading

**Files:**
- Modify: `frontend/app.js:17360`
- Modify: `frontend/styles-ui-system.css:2609-2616`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Replace the full-row upload button with static heading content and a plus trigger**

将 `renderTaskDetailDrawer` 中现有附件 `<section>` 替换为下面的模板。隐藏 input、附件列表和 `data-task-detail-attachment` 选择器仍沿用现有逻辑，但选择器只放在“+”按钮上：

```js
<section class="task-detail-reference-section task-detail-attachment-section" aria-label="附件">
  <input type="file" data-task-detail-attachment-input accept="image/*,video/*" multiple hidden />
  <div class="task-detail-attachment-heading">
    ${taskDetailTooltipIcon("attachment", "附件")}
    <span class="task-detail-attachment-label">附件</span>
    <button type="button" class="task-detail-attachment-add" data-task-detail-attachment aria-label="添加附件" title="添加附件">+</button>
  </div>
  <div class="task-detail-attachments">${attachments.map((attachment) => renderTaskDetailAttachment(attachment, task)).join("")}</div>
</section>
```

- [ ] **Step 2: Add task-specific heading and plus-button styles**

紧跟 `.task-detail-reference-section .task-detail-compact-row` 规则加入：

```css
.task-detail-attachment-heading {
  display: grid;
  grid-template-columns: 18px 74px minmax(0, 1fr);
  min-height: 38px;
  align-items: center;
  gap: 8px;
  color: #65778b;
  font: 14px/22px "Microsoft YaHei", "微软雅黑", sans-serif;
}

.task-detail-attachment-label {
  min-width: 0;
}

.task-detail-attachment-add {
  justify-self: end;
  width: 26px;
  height: 26px;
  padding: 0;
  color: #64748b;
  background: transparent;
  border: 0;
  border-radius: 4px;
  font: 20px/26px "Microsoft YaHei", "微软雅黑", sans-serif;
  cursor: pointer;
}

.task-detail-attachment-add:hover,
.task-detail-attachment-add:focus-visible {
  color: #2563eb;
  background: #eef4ff;
  outline: 0;
}
```

- [ ] **Step 3: Run the focused test and verify it passes**

Run:

```powershell
node --test --test-name-pattern="task detail attachment area keeps only the plus button interactive" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

- [ ] **Step 4: Run the task and defect attachment regression group**

Run:

```powershell
node --test --test-name-pattern="task detail attachment|task attachment delete|defect detail attachment" frontend/tests/ui-design-system.test.mjs
```

Expected: 所有匹配测试 PASS；任务附件仍支持图片/视频多选、缩略图预览、删除和下载，缺陷附件标题及上传流程不变。

- [ ] **Step 5: Commit the implementation**

```powershell
git add -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: simplify task attachment heading"
```

### Task 3: Verify the complete frontend contract

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the complete UI design-system suite**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 新增任务附件标题测试及既有附件测试 PASS；若仓库已有与本改动无关的基线失败，逐项核对仍为已知失败并记录，不修改无关功能。

- [ ] **Step 2: Check formatting and inspect the scoped diff**

Run:

```powershell
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: `git diff --check` 无输出；差异只包含任务附件标题标记、任务专属样式和对应测试，不改变缺陷详情、上传函数、预览、删除、下载或评论区。

- [ ] **Step 3: Commit any verification-only corrections**

仅当验证发现并修正了本功能范围内的问题时执行：

```powershell
git add -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "fix: finalize task attachment heading"
```
