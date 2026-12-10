# Task Center Tree Icon Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the task-title status circles and replace the Task Center progress/comment metadata icons with crisp dedicated 14px outline SVGs.

**Architecture:** Keep the existing tree renderer and interaction model. Add one Task Center-only icon helper beside `taskCommentCount`, use it from `renderTaskTitleCell`, remove the obsolete status-marker markup/CSS, and refresh the frontend asset version so browsers load the new visuals.

**Tech Stack:** Vanilla JavaScript, inline SVG, CSS, Node.js built-in test runner.

**Workspace note:** The repository already contains unrelated modified and untracked application files. Do not stage or commit implementation files unless the user explicitly authorizes it; use exact-file diffs and verification commands instead.

---

### Task 1: Define and render dedicated tree metadata icons

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:12821-12920`
- Modify: `frontend/app.js:7069-7130`

- [ ] **Step 1: Write the failing renderer test**

Update the existing Task Center title-cell executable test so it extracts and executes a new `taskTreeMetaIcon(name)` helper. Assert that the old status marker is absent and that the progress/comment metadata use distinct dedicated icons:

```js
const treeMetaIconBody = extractFunctionBody(
  appJs,
  /\bfunction\s+taskTreeMetaIcon\s*\(\s*name\s*\)\s*\{/,
);
assert.notEqual(treeMetaIconBody, "", "Task Center metadata needs dedicated SVGs");
const taskTreeMetaIcon = new Function(
  `return function taskTreeMetaIcon(name) {${treeMetaIconBody}};`,
)();

assert.match(taskTreeMetaIcon("subtask-count"), /task-tree-meta-icon[^>]*data-task-tree-icon="subtask-count"/);
assert.match(taskTreeMetaIcon("subtask-count"), /M3\.5 2\.5v6/);
assert.match(taskTreeMetaIcon("comment-count"), /task-tree-meta-icon[^>]*data-task-tree-icon="comment-count"/);
assert.match(taskTreeMetaIcon("comment-count"), /M3\.25 3\.25h9\.5v7/);
assert.notEqual(taskTreeMetaIcon("subtask-count"), taskTreeMetaIcon("comment-count"));
assert.equal(taskTreeMetaIcon("unknown"), "");
```

Construct `renderTaskTitleCell` with `taskTreeMetaIcon` rather than `taskDetailIcon`, then update its assertions:

```js
assert.doesNotMatch(collapsed, /task-tree-status/, "title status circles are removed");
assert.match(
  collapsed,
  /task-tree-progress[^>]*>[\s\S]*?data-task-tree-icon="subtask-count"[\s\S]*?>\s*1\s*\/\s*3\s*</,
);
assert.match(
  collapsed,
  /task-tree-comment-count[\s\S]*?data-task-tree-icon="comment-count"[\s\S]*?>\s*2\s*</,
);
assert.doesNotMatch(child, /task-tree-status/, "child title status circles are removed");
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern "task center title cells execute tree disclosure" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `taskTreeMetaIcon` does not exist and `.task-tree-status` is still rendered.

- [ ] **Step 3: Add the minimal Task Center icon helper**

Add this helper immediately after `taskCommentCount`:

```js
function taskTreeMetaIcon(name) {
  const icons = {
    "subtask-count": '<svg class="task-tree-meta-icon" data-task-tree-icon="subtask-count" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 2.5v6a3 3 0 0 0 3 3h6"/><path d="m10 9 2.5 2.5L10 14"/></svg>',
    "comment-count": '<svg class="task-tree-meta-icon" data-task-tree-icon="comment-count" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.25 3.25h9.5v7H7l-3.75 2.5v-9.5Z"/></svg>',
  };
  return icons[name] || "";
}
```

In `renderTaskTitleCell`, remove `const status = taskStatusOption(task.status);`, remove the `.task-tree-status` span, and render metadata with the new helper:

```js
const progress = total > 0
  ? `<span class="task-tree-progress" aria-label="子任务完成 ${completed}/${total}">${taskTreeMetaIcon("subtask-count")}<span>${completed} / ${total}</span></span>`
  : "";
const comments = commentCount > 0
  ? `<span class="task-tree-comment-count" aria-label="评论 ${commentCount} 条">${taskTreeMetaIcon("comment-count")}<span>${commentCount}</span></span>`
  : "";
```

- [ ] **Step 4: Run the focused renderer test and verify GREEN**

Run the Step 2 command again.

Expected: the focused test passes; parent and child output contains no `.task-tree-status`.

---

### Task 2: Remove obsolete circle styles and style the new SVGs

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:13162-13210`
- Modify: `frontend/styles-ui-system.css:2892-2995`
- Modify: `frontend/index.html:10,2803`
- Modify: all asset-version assertions in `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing CSS and asset-version assertions**

Extend the tree-style test with these contracts:

```js
assert.doesNotMatch(uncommentedSystemCss, /\.task-tree-status\b/);
assert.match(
  uncommentedSystemCss,
  /\.task-tree-meta-icon\s*\{[^}]*width:\s*14px;[^}]*height:\s*14px;[^}]*fill:\s*none;[^}]*stroke:\s*currentColor;[^}]*stroke-width:\s*1\.6;/i,
);
assert.match(
  uncommentedSystemCss,
  /\.task-tree-meta-icon\s*\{[^}]*stroke-linecap:\s*round;[^}]*stroke-linejoin:\s*round;/i,
);
```

Change both expected asset URLs to:

```text
20260811-task-center-tree-icon-refresh-v1
```

- [ ] **Step 2: Run the CSS-focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern "task center tree styles keep hierarchy controls" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the old circle selectors remain and `.task-tree-meta-icon` has no dedicated style.

- [ ] **Step 3: Apply the minimal CSS cleanup**

Delete the `.task-tree-status` base and completed-status rule blocks. Replace the generic metadata SVG rule with:

```css
body.ui-a-theme #tasksView .task-tree-meta-icon {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
```

Keep `.task-tree-title-layout`, `.task-tree-toggle`, `.task-tree-title-meta`, the detail hit area, and subtask connector rules unchanged. If visual spacing is loose after removing the circle, change only the title-layout `gap` from `5px` to `4px`.

- [ ] **Step 4: Refresh asset URLs**

In `frontend/index.html`, set both CSS and JavaScript query versions to:

```html
<link rel="stylesheet" href="/styles-ui-system.css?v=20260811-task-center-tree-icon-refresh-v1" />
<script src="/app.js?v=20260811-task-center-tree-icon-refresh-v1"></script>
```

Mechanically replace the previous Task Center tree version literal in the UI tests with the same new value.

- [ ] **Step 5: Run the focused CSS test and verify GREEN**

Run the Step 2 command again.

Expected: PASS with no `.task-tree-status` CSS and one 14px outline icon contract.

---

### Task 3: Regression and visible verification

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/index.html`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the complete frontend regression suite**

Run:

```powershell
node --test frontend/tests/login-tech-background.test.mjs frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Expected: all tests pass, JavaScript syntax is valid, and diff check reports no errors.

- [ ] **Step 2: Verify the running page**

Using the persistent local service, verify in the Task Center:

1. Parent and child titles have no leading status circle.
2. The disclosure triangle still expands and collapses.
3. Parent `x/x` uses the new branch icon.
4. Non-zero comment count uses the new bubble icon; zero comment count stays hidden.
5. Child indentation and L connector remain intact.
6. Title editing and blank-area detail opening still work.
7. Browser console has no errors or warnings.

- [ ] **Step 3: Inspect the exact-file diff**

Run:

```powershell
git diff -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs
git status --short
```

Expected: only the requested icon/status-circle changes appear in these files; unrelated workspace changes remain untouched and no implementation files are staged.
