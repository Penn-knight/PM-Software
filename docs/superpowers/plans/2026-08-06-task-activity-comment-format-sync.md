# Task Activity Comment Format Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render comment activity bodies with the exact same safe Markdown renderer and content styles used by task-detail comments.

**Architecture:** Keep `taskActivityCommentMarkup()` as the activity-specific guard and wrapper, but delegate all body rendering to `renderTaskDetailCommentMarkdown()`. Apply both the activity and task-detail comment content classes so the timeline retains its spacing while sharing paragraph, list, quote, and link styling.

**Tech Stack:** Vanilla JavaScript, existing safe comment Markdown renderer, CSS, Node.js built-in test runner.

---

### Task 1: Reuse the task-detail comment renderer in activity

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:10399-10430`
- Modify: `frontend/app.js:7322-7329`
- Modify: `frontend/styles-ui-system.css:7600-7607`

- [ ] **Step 1: Write the failing activity-renderer test**

Add this test after the existing task-activity content test:

```js
test("task activity comments reuse task-detail Markdown rendering", () => {
  const activityRendererBody = extractFunctionBody(
    appJs,
    /\bfunction\s+taskActivityCommentMarkup\s*\(\s*log\s*\)\s*\{/,
  );

  assert.match(
    activityRendererBody,
    /renderTaskDetailCommentMarkdown\(content\)/,
    "comment activity must delegate body rendering to the shared safe Markdown renderer",
  );
  assert.match(
    activityRendererBody,
    /class="task-activity-comment-content task-detail-comment-content"/,
    "comment activity must reuse the task-detail rich-content style scope",
  );
  assert.doesNotMatch(
    activityRendererBody,
    /\.split\(\/\(@\[\^\\s@\]\+\)\/g\)|escapeHTML\(part\)/,
    "activity must not keep a second comment parsing path",
  );

  let received = "";
  const renderActivityComment = new Function(
    "log",
    "renderTaskDetailCommentMarkdown",
    `return (function taskActivityCommentMarkup(log) {${activityRendererBody}})(log);`,
  );
  const rendered = renderActivityComment(
    { action: "commented", new_value: "**加粗**\n~~删除~~" },
    (content) => {
      received = content;
      return "<p><strong>加粗</strong></p><p><s>删除</s></p>";
    },
  );

  assert.equal(received, "**加粗**\n~~删除~~");
  assert.equal(
    rendered,
    '<div class="task-activity-comment-content task-detail-comment-content"><p><strong>加粗</strong></p><p><s>删除</s></p></div>',
  );
  assert.equal(
    renderActivityComment({ action: "updated", new_value: "**不应显示**" }, () => "unexpected"),
    "",
  );
});
```

Also assert the activity container uses normal rich-text whitespace handling:

```js
const activityCommentStyles = declarationsForExactSelector(
  uncommentedSystemCss,
  "body.ui-a-theme #tasksView .task-activity-comment-content",
);
assert.ok(
  activityCommentStyles.some((block) => declarationValue(block, "white-space") === "normal"),
  "rendered activity Markdown must not inherit the old pre-wrapped source-text behavior",
);
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-reporter=spec --test-name-pattern "task activity comments reuse task-detail Markdown rendering" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because activity currently escapes/splits the raw comment and never calls `renderTaskDetailCommentMarkdown()`.

- [ ] **Step 3: Apply the minimal shared-renderer implementation**

Replace `taskActivityCommentMarkup()` with:

```js
function taskActivityCommentMarkup(log) {
  const content = String(log?.new_value || "").trim();
  if (log?.action !== "commented" || !content) return "";
  return `<div class="task-activity-comment-content task-detail-comment-content">${renderTaskDetailCommentMarkdown(content)}</div>`;
}
```

In the existing activity comment CSS block, preserve display, spacing, color, line height, and word breaking, but change:

```css
white-space: normal;
```

Do not modify the shared Markdown parser, attachment activity rendering, timeline grouping, or comment submission flow.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run:

```powershell
node --test --test-reporter=spec --test-name-pattern "task activity comments reuse|task-detail comments render the supported Markdown safely|task activity renders comment text" frontend/tests/ui-design-system.test.mjs
```

Expected: the new linkage test, the existing Markdown safety test, and the existing activity-content test all pass.

- [ ] **Step 5: Run complete verification**

Run:

```powershell
node --check frontend/app.js
node --test --test-reporter=dot frontend/tests/*.test.mjs
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: every command exits `0`; the complete front-end suite reports no failed tests. Existing LF-to-CRLF notices are informational.

- [ ] **Step 6: Hand off without an implementation commit**

Do not stage or commit the JavaScript, CSS, or test files because they contain pre-existing user changes in the shared dirty worktree. Report the exact files changed and fresh verification evidence.
