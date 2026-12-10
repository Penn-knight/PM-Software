# 任务详情评论展开富文本编辑器 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 点击任务详情评论的 `Aa` 时，展开为带八个内联格式按钮的多行编辑器；发布后的评论以安全的受限 Markdown 富文本显示。

**Architecture:** 保留 `content` 字符串、评论 API、数据库列和既有提交路径。前端在转义原始 HTML 后，渲染一小组明确允许的 Markdown；抽屉使用独立展开状态切换工具栏，表情、提及、图片和附件仍沿用现有处理。

**Tech Stack:** Vanilla JavaScript、CSS、Node.js 内置测试运行器。

---

## File structure

- `frontend/app.js`：受限 Markdown 渲染函数、`Aa` 状态、工具栏模板、评论正文标记和事件处理。
- `frontend/styles-ui-system.css`：展开布局、左侧格式栏、激活态与评论富文本样式。
- `frontend/tests/ui-design-system.test.mjs`：从源文件提取纯函数进行行为测试，并保护 DOM/CSS 契约。

工作区已有未提交前端修改。执行前保存目标文件 diff；禁止 `git add .`、重置或覆盖既有修改。只有本计划 hunks 能明确分离时才暂存与提交。

### Task 1: 为受限 Markdown 渲染写失败测试

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs`
- Read: `frontend/app.js:8576-8587`

- [ ] **Step 1: 添加可执行的安全渲染测试**

在现有 `extractFunctionBody()` 辅助函数之后添加测试。它提取尚不存在的函数，因此不能因源文本包含字符串而误通过。

```js
test("task detail comments render allowed Markdown and escape unsafe content", () => {
  const inlineBody = extractFunctionBody(
    appJs,
    /function\s+renderTaskDetailCommentInlineMarkdown\s*\(\s*value\s*\)\s*\{/,
  );
  const blockBody = extractFunctionBody(
    appJs,
    /function\s+renderTaskDetailCommentMarkdown\s*\(\s*content\s*\)\s*\{/,
  );
  assert.notEqual(inlineBody, "", "the inline Markdown renderer must exist");
  assert.notEqual(blockBody, "", "the block Markdown renderer must exist");
  const escapeHTML = (value) => String(value ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  const renderComment = new Function(
    "escapeHTML",
    "escapeAttribute",
    `function renderTaskDetailCommentInlineMarkdown(value) {${inlineBody}}
     return function renderTaskDetailCommentMarkdown(content) {${blockBody}};`,
  )(escapeHTML, escapeHTML);

  const output = renderComment("**粗体**\n~~删除~~\n*斜体*\n<u>下划线</u>\n1. 第一项\n- 第二项\n> 引用\n[官网](https://example.com)");
  assert.match(output, /<strong>粗体<\/strong>/);
  assert.match(output, /<s>删除<\/s>/);
  assert.match(output, /<em>斜体<\/em>/);
  assert.match(output, /<u>下划线<\/u>/);
  assert.match(output, /<ol><li>第一项<\/li><\/ol>/);
  assert.match(output, /<ul><li>第二项<\/li><\/ul>/);
  assert.match(output, /<blockquote>引用<\/blockquote>/);
  assert.match(output, /<a href="https:\/\/example\.com\/" target="_blank" rel="noopener noreferrer">官网<\/a>/);

  const unsafe = renderComment('<img src=x onerror=alert(1)>\n[危险](javascript:alert(1))');
  assert.doesNotMatch(unsafe, /<img\b|onerror=|href="javascript:/i);
  assert.match(unsafe, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(unsafe, /\[危险\]\(javascript:alert\(1\)\)/);
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run:

```powershell
node --test --test-name-pattern="task detail comments render allowed Markdown" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，错误为 `the inline Markdown renderer must exist`。

### Task 2: 实现安全渲染并接入评论正文

**Files:**

- Modify: `frontend/app.js:8576-8587,9170`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 在 `escapeHTML()` 后添加这两个渲染函数**

```js
function renderTaskDetailCommentInlineMarkdown(value) {
  const links = [];
  const linked = String(value ?? "").replace(/\[([^\]\n]+)\]\(([^()\s]+)\)/g, (match, label, target) => {
    try {
      const url = new URL(target);
      if (url.protocol !== "http:" && url.protocol !== "https:") return match;
      return `\u0000${links.push(`<a href="${escapeAttribute(url.href)}" target="_blank" rel="noopener noreferrer">${escapeHTML(label)}</a>`) - 1}\u0000`;
    } catch {
      return match;
    }
  });
  return escapeHTML(linked)
    .replace(/&lt;u&gt;([^\n]*?)&lt;\/u&gt;/g, "<u>$1</u>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/~~([^~\n]+)~~/g, "<s>$1</s>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/\u0000(\d+)\u0000/g, (_, index) => links[Number(index)] || "");
}

function renderTaskDetailCommentMarkdown(content) {
  const blocks = [];
  let listType = "";
  const closeList = () => {
    if (listType) blocks.push(`</${listType}>`);
    listType = "";
  };
  for (const line of String(content ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const ordered = line.match(/^\d+\.\s+(.+)$/);
    const unordered = line.match(/^-\s+(.+)$/);
    const nextType = ordered ? "ol" : unordered ? "ul" : "";
    if (nextType) {
      if (listType && listType !== nextType) closeList();
      if (!listType) {
        listType = nextType;
        blocks.push(`<${listType}>`);
      }
      blocks.push(`<li>${renderTaskDetailCommentInlineMarkdown((ordered || unordered)[1])}</li>`);
      continue;
    }
    closeList();
    if (line.startsWith("> ")) blocks.push(`<blockquote>${renderTaskDetailCommentInlineMarkdown(line.slice(2))}</blockquote>`);
    else if (line) blocks.push(`<p>${renderTaskDetailCommentInlineMarkdown(line)}</p>`);
    else blocks.push("<br>");
  }
  closeList();
  return blocks.join("");
}
```

The link wrapper is created only after `URL` accepts `http:` or `https:`. All other source, including supplied tags, first goes through `escapeHTML()`.

- [ ] **Step 2: 替换任务详情评论正文标记**

在 `renderTaskDetailDrawer()` 中只将评论内容片段从：

```js
<p>${escapeHTML(comment.content)}</p>
```

改为：

```js
<div class="task-detail-comment-content">${renderTaskDetailCommentMarkdown(comment.content)}</div>
```

作者名和时间继续使用 `escapeHTML()`；不改 `submitTaskDetailComment()`、API 或附件上传。

- [ ] **Step 3: 重新运行 Task 1 测试**

Run:

```powershell
node --test --test-name-pattern="task detail comments render allowed Markdown" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

### Task 3: 为 Aa 展开状态写失败测试

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs`
- Read: `frontend/app.js:8799-8832,8869-8872,9910-9940`
- Read: `frontend/styles-ui-system.css:1959-2025,2089-2147`

- [ ] **Step 1: 添加以下展开状态断言**

```js
test("task detail Aa expands the composer and moves format actions inline", () => {
  const toolbar = extractFunctionBody(
    appJs,
    /function\s+renderTaskDetailCommentTools\s*\(\s*\)\s*\{/,
  );
  const controls = extractFunctionBody(
    appJs,
    /function\s+renderTaskDetailCommentComposerControls\s*\(\s*\)\s*\{/,
  );
  assert.match(toolbar, /taskDetailCommentComposerExpanded/);
  assert.match(toolbar, /bold[\s\S]*?strike[\s\S]*?italic[\s\S]*?underline[\s\S]*?ordered[\s\S]*?unordered[\s\S]*?quote[\s\S]*?link/);
  assert.match(toolbar, /aria-pressed="\${taskDetailCommentComposerExpanded}"/);
  assert.match(controls, /form\.classList\.toggle\("is-expanded", taskDetailCommentComposerExpanded\)/);
  assert.match(controls, /input\.setSelectionRange\(/);
  assert.match(appJs, /action === "text"[\s\S]*?taskDetailCommentComposerExpanded = !taskDetailCommentComposerExpanded[\s\S]*?taskDetailCommentToolPanel = ""/);
  assert.doesNotMatch(
    extractFunctionBody(appJs, /function\s+renderTaskDetailCommentToolPanel\s*\(\s*\)\s*\{/),
    /task-detail-comment-format-panel/,
  );
  assert.match(uncommentedSystemCss, /\.task-detail-comment-composer\.is-expanded\s*\{[\s\S]*?flex-wrap:\s*wrap[\s\S]*?min-height:\s*112px/);
  assert.match(uncommentedSystemCss, /\.task-detail-comment-composer\.is-expanded\s+textarea\s*\{[\s\S]*?flex:\s*0 0 100%[\s\S]*?height:\s*64px/);
  assert.match(uncommentedSystemCss, /\.task-detail-comment-format-tools\s*\{[\s\S]*?display:\s*inline-flex/);
  assert.match(uncommentedSystemCss, /\.task-detail-comment-tool-text\.is-active\s*\{[\s\S]*?color:\s*#246BFD/);
});
```

- [ ] **Step 1a: 添加抽屉刷新草稿保持断言**

```js
test("task detail refresh keeps a comment draft unless a comment was submitted", () => {
  const refresh = extractFunctionBody(
    appJs,
    /async\s+function\s+refreshTaskDetailDrawer\s*\(\s*taskID\s*,\s*\{\s*preserveCommentDraft\s*=\s*true\s*\}\s*=\s*\{\}\s*\)\s*\{/,
  );
  assert.notEqual(refresh, "", "the detail refresh must accept a draft-preservation option");
  assert.match(refresh, /textarea\[name="content"\][\s\S]*?selectionStart[\s\S]*?renderTaskDetailDrawer[\s\S]*?setSelectionRange/);
  assert.match(
    extractFunctionBody(appJs, /async\s+function\s+submitTaskDetailComment\s*\(\s*form\s*\)\s*\{/),
    /refreshTaskDetailDrawer\(task\.id,\s*\{\s*preserveCommentDraft:\s*false\s*\}\)/,
  );
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run:

```powershell
node --test --test-name-pattern="task detail Aa expands the composer" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL，`renderTaskDetailCommentTools()` 尚未引用 `taskDetailCommentComposerExpanded`。

### Task 4: 实现展开工具栏、草稿选区保持和样式

**Files:**

- Modify: `frontend/app.js:8799-8832,8869-8872,9529-9547,9910-9940`
- Modify: `frontend/styles-ui-system.css:1959-2025,2089-2147,3441-3504`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 将格式工具移入 `renderTaskDetailCommentTools()`**

新增状态：

```js
let taskDetailCommentToolPanel = "";
let taskDetailCommentComposerExpanded = false;
```

工具栏模板在展开时输出格式组，并始终输出动作组。格式按钮按 `bold`、`strike`、`italic`、`underline`、`ordered`、`unordered`、`quote`、`link` 顺序使用现有 `data-task-detail-comment-format-option` 属性。`Aa` 使用以下真实状态：

```js
<button class="task-detail-comment-tool task-detail-comment-tool-text${taskDetailCommentComposerExpanded ? " is-active" : ""}" type="button" data-task-detail-comment-tool="text" aria-pressed="${taskDetailCommentComposerExpanded}" aria-label="显示格式工具栏">Aa</button>
```

`renderTaskDetailCommentToolPanel()` 仅保留 emoji 和 mention 分支；删除它的格式浮层返回分支。`formatTaskDetailCommentText()` 保持原样。

- [ ] **Step 2: 在控制器和事件处理器中切换状态且恢复选区**

在 `renderTaskDetailCommentComposerControls()` 中，在替换工具栏前读取 `selectionStart`、`selectionEnd` 和 `document.activeElement === input`；随后执行：

```js
form.classList.toggle("is-expanded", taskDetailCommentComposerExpanded);
if (input) input.rows = taskDetailCommentComposerExpanded ? 4 : 1;
if (input && hadFocus) {
  input.focus();
  input.setSelectionRange(selectionStart, selectionEnd);
}
```

把 `refreshTaskDetailDrawer` 的签名改为 `async function refreshTaskDetailDrawer(taskID, { preserveCommentDraft = true } = {})`。在请求详情前抓取当前评论输入的 `value`、`selectionStart`、`selectionEnd` 与焦点状态；在 `renderTaskDetailDrawer(detail)` 后恢复它们。`submitTaskDetailComment()` 成功后必须调用 `await refreshTaskDetailDrawer(task.id, { preserveCommentDraft: false })`，让成功发布的评论清空输入框；其它字段刷新与上传刷新沿用默认 `true`。

把点击处理器中的 `text` 路径改为：

```js
if (action === "text") {
  taskDetailCommentComposerExpanded = !taskDetailCommentComposerExpanded;
  taskDetailCommentToolPanel = "";
  renderTaskDetailCommentComposerControls();
  return;
}
```

图片与附件分支不变；emoji/mention 继续使用 `taskDetailCommentToolPanel`。在 `closeTaskDetailDrawer()` 中把两个评论 UI 状态均重置为 `""`/`false`。

- [ ] **Step 3: 添加展开和内容样式**

```css
.task-detail-comment-action-tools,
.task-detail-comment-format-tools {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}
.task-detail-comment-composer.is-expanded {
  flex-wrap: wrap;
  align-items: flex-end;
  min-height: 112px;
  padding: 12px;
}
.task-detail-comment-composer.is-expanded textarea {
  flex: 0 0 100%;
  width: 100%;
  height: 64px;
  max-height: 64px;
  padding: 0 0 10px;
}
.task-detail-comment-composer.is-expanded .task-detail-comment-tools {
  flex: 1;
  justify-content: space-between;
  padding-left: 0;
}
.task-detail-comment-tool-text.is-active {
  color: #246BFD;
  background: #EEF5FF;
  outline: 2px solid #F24E4E;
  outline-offset: 2px;
}
.task-detail-comment-content { margin-top: 6px; color: #4C5D73; line-height: 21px; }
.task-detail-comment-content p { margin: 0; }
.task-detail-comment-content p + p { margin-top: 6px; }
.task-detail-comment-content ul,
.task-detail-comment-content ol { margin: 6px 0; padding-left: 22px; }
.task-detail-comment-content blockquote { margin: 6px 0; padding-left: 10px; color: #6D7C90; border-left: 3px solid #B8CCFF; }
.task-detail-comment-content a { color: #246BFD; text-decoration: underline; }
```

更新主题覆写，使 `.is-expanded textarea` 的 `64px` 高度不被 `body.ui-a-theme .task-detail-comment-composer textarea` 的 `46px` 覆盖；将旧 `.task-detail-comment-list p` 规则迁移到内容容器。

- [ ] **Step 4: 运行展开测试，确认通过**

Run:

```powershell
node --test --test-name-pattern="task detail Aa expands the composer" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS。

### Task 5: 全量验证并仅在可分离时提交

**Files:**

- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: 验证 JavaScript 语法**

Run:

```powershell
node --check frontend/app.js
```

Expected: exit code 0。

- [ ] **Step 2: 运行完整前端测试**

Run:

```powershell
node --test --test-reporter=dot frontend/tests/*.test.mjs
```

Expected: exit code 0、没有失败测试。

- [ ] **Step 3: 检查范围与补丁格式**

Run:

```powershell
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff --stat -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git status --short
```

Expected: `git diff --check` 无输出，且只评估三份目标文件。

- [ ] **Step 4: 仅在 hunks 可分离时提交**

Run:

```powershell
git add -p -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git diff --cached --name-only
git commit -m "feat: expand rich-text task comments"
```

Expected: 暂存清单仅含本计划的三个文件，所选 hunk 均属于安全 Markdown 渲染或 Aa 展开；若与已有未提交工作重叠，跳过提交并说明，绝不夹带其它改动。
