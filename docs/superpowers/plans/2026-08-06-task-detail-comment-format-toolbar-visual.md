# 任务详情评论格式工具视觉 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the expanded comment formatting controls to the compact, borderless reference appearance without changing formatting behavior.

**Architecture:** Retain `renderTaskDetailCommentFormatToolbar` markup and event data attributes. Make scoped CSS changes only, protected by the existing comment-composer static test.

**Tech Stack:** CSS, Node.js built-in test runner.

---

### Task 1: Verify and apply the compact format-control visual contract

**Files:**
- Modify: `frontend/styles-ui-system.css:.task-detail-comment-format-toolbar`
- Modify: `frontend/tests/ui-design-system.test.mjs:task detail comment composer expands inline without losing its draft`

- [ ] **Step 1: Add a failing CSS contract test**

Require the exact format-button selector to declare 24px width and height, 18px font size, transparent background, no border, and the toolbar to use 8px gap. Require its hover/focus selector to use a subtle neutral background and blue foreground.

```js
assert.ok(formatButtonStyles.some((block) =>
  declarationValue(block, "width") === "24px" &&
  declarationValue(block, "height") === "24px" &&
  declarationValue(block, "font-size") === "18px" &&
  declarationValue(block, "background") === "transparent" &&
  declarationValue(block, "border") === "0"
));
```

- [ ] **Step 2: Run focused test to verify it fails**

Run:

```powershell
node --test --test-name-pattern="task detail comment composer expands inline" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the current buttons are 28px with 14px text and 4px spacing.

- [ ] **Step 3: Apply minimal scoped CSS**

```css
.task-detail-comment-format-toolbar { gap: 8px; }
.task-detail-comment-format-toolbar button {
  flex-basis: 24px;
  width: 24px;
  height: 24px;
  font-size: 18px;
  background: transparent;
  border: 0;
  border-radius: 0;
}
.task-detail-comment-format-toolbar button:hover,
.task-detail-comment-format-toolbar button:focus-visible {
  color: #246BFD;
  background: #F4F6F8;
}
```

- [ ] **Step 4: Verify the completed change**

Run:

```powershell
node --test --test-name-pattern="task detail comment composer expands inline" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
node --test --test-reporter=dot frontend/tests/*.test.mjs
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all commands exit 0.

- [ ] **Step 5: Commit only if files are isolated**

```powershell
git add -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "style: refine task comment format toolbar"
```

Do not stage if these files contain pre-existing user changes.
