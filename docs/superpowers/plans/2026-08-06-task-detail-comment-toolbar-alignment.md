# 任务详情评论格式栏对齐 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the expanded task-comment formatting row match the approved reference: eight compact format controls on the left and an active `Aa` toggle at the right, without changing comment, emoji, mention, image, attachment, or send behavior.

**Architecture:** Keep existing comment formatting commands and state. Change only the expanded toolbar markup order and scoped CSS grid/flex alignment, with a focused static contract test protecting the reference layout and small-screen behavior.

**Tech Stack:** Vanilla JavaScript, CSS, Node.js built-in test runner.

---

### Task 1: Protect the reference toolbar contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:task detail comment composer expands inline without losing its draft`

- [ ] **Step 1: Add a failing toolbar-alignment assertion**

Add assertions that extract `renderTaskDetailCommentTools` and the expanded-toolbar CSS. The test must require the eight `data-task-detail-comment-format` values in the existing order and require the `text`/`Aa` control to be emitted after the emoji, mention, image, and attachment controls when expanded.

```js
assert.match(
  toolbarRenderer,
  /data-task-detail-comment-tool="emoji"[\s\S]*?data-task-detail-comment-tool="mention"[\s\S]*?data-task-detail-comment-tool="image"[\s\S]*?data-task-detail-comment-tool="attachment"[\s\S]*?data-task-detail-comment-tool="text"/,
  "expanded controls must leave Aa as the compact right-side toggle",
);
```

Require the expanded right-side `Aa` selector to use a right-alignment declaration and retain its active color/background contract. Require a narrow-screen selector that keeps the format toolbar on its own row.

- [ ] **Step 2: Run the focused test to verify it fails**

Run:

```powershell
node --test --test-name-pattern="task detail comment composer expands inline" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the current toolbar emits `Aa` before the other comment controls and does not declare the new right-side alignment rule.

- [ ] **Step 3: Record the failing result in the task notes**

Record the failed assertion name and do not change production code until the failure is observed.

### Task 2: Align the expanded toolbar to the reference

**Files:**
- Modify: `frontend/app.js:renderTaskDetailCommentTools`
- Modify: `frontend/styles-ui-system.css:.task-detail-comment-composer.is-expanded`

- [ ] **Step 1: Reorder the existing controls only for the expanded state**

Keep compact-mode markup unchanged. In the expanded branch, emit emoji, mention, image, and attachment before the existing `Aa` button, preserving all existing data attributes and handlers. Use the same `taskDetailCommentComposerExpanded` state for `Aa` active/pressed behavior.

```js
const formatToggle = `<button class="task-detail-comment-tool task-detail-comment-tool-text${taskDetailCommentComposerExpanded ? " is-active" : ""}" type="button" data-task-detail-comment-tool="text" ...>Aa</button>`;
return `<span class="task-detail-comment-tools" data-task-detail-comment-tools>${taskDetailCommentComposerExpanded ? `${commentTools}${formatToggle}` : `${formatToggle}${commentTools}`}</span>`;
```

- [ ] **Step 2: Add scoped expanded alignment CSS**

Keep the format toolbar in grid column 1 / row 2. Align the right-side action group at the end of row 2 and let the `Aa` control consume the trailing position without changing its active styling.

```css
.task-detail-comment-composer.is-expanded .task-detail-comment-tools {
  grid-column: 2;
  grid-row: 2;
  justify-self: end;
}

.task-detail-comment-composer.is-expanded .task-detail-comment-tool-text {
  margin-left: 6px;
}
```

Retain the existing `@media (max-width: 560px)` three-row layout so the format toolbar occupies its own row and controls cannot overlap.

- [ ] **Step 3: Run focused test to verify it passes**

Run:

```powershell
node --test --test-name-pattern="task detail comment composer expands inline" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS (1/1).

- [ ] **Step 4: Check syntax and full test suite**

Run:

```powershell
node --check frontend/app.js
node --test --test-reporter=dot frontend/tests/*.test.mjs
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all commands exit 0.

- [ ] **Step 5: Commit isolated files only if the working tree permits it**

```powershell
git add -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: align task comment format toolbar"
```

If any staged hunk includes pre-existing user work, leave the implementation uncommitted and report that constraint instead.
