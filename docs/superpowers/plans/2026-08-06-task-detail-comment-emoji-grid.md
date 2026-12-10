# 任务详情评论表情网格 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the short task-comment emoji picker with the approved compact, full Unicode Emoji grid.

**Architecture:** Keep the existing `emoji` tool-panel state and click handler. Replace only its in-function emoji array and change the emoji panel from wrapping flex items to a responsive ten-column CSS Grid.

**Tech Stack:** Vanilla JavaScript, CSS, Node.js built-in test runner.

---

### Task 1: Cover the full emoji grid contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:task detail comment composer exposes usable attachment, image, emoji, and mention tools`

- [ ] **Step 1: Add a failing emoji-grid test**

Extract `renderTaskDetailCommentToolPanel` and require a named `emojis` array containing at least 80 Unicode entries. Assert representative values from the approved categories (`😀`, `🤬`, `🤓`, `🤡`, `👿`, `😭`, `💋`, `❤️`, `👍`, `☕`). Require the emoji-panel CSS to use a ten-column grid and 32px buttons.

```js
assert.match(toolPanelRenderer, /const\s+emojis\s*=\s*\[[\s\S]*?"😀"[\s\S]*?"☕"/);
assert.match(uncommentedSystemCss, /\.task-detail-comment-emoji-panel\s*\{[\s\S]*?display:\s*grid[\s\S]*?grid-template-columns:\s*repeat\(10,\s*32px\)/);
```

- [ ] **Step 2: Run the focused test to verify it fails**

Run:

```powershell
node --test --test-name-pattern="task detail comment composer exposes usable attachment" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the current picker has only 18 values and uses the shared wrapping flex panel layout.

### Task 2: Render the approved full Unicode grid

**Files:**
- Modify: `frontend/app.js:renderTaskDetailCommentToolPanel`
- Modify: `frontend/styles-ui-system.css:.task-detail-comment-emoji-panel`

- [ ] **Step 1: Replace the short picker list**

Use a complete array of approximately 90 native emoji values, keeping current `data-task-detail-comment-emoji-option`, `value`, and accessible label markup.

```js
const emojis = [
  "😀", "🥹", "🤩", "😲", "😎", "😭", "😤", "🤭", "😏", "😪",
  "😡", "🤬", "😜", "😁", "🤫", "😒", "😳", "😆", "🥺", "🤭",
  "🤓", "👻", "💀", "🤡", "👿", "😴", "😎", "😔", "🤤", "😐",
  "💋", "❤️", "💔", "🙋", "👍", "👎", "🤝", "✌️", "👌", "🙏", "☕"
];
```

Expand the shown set with the remaining reference expressions and gestures until the array has at least 80 entries. Do not change the existing insertion/close event handler.

- [ ] **Step 2: Add grid-specific CSS**

Keep the shared popup positioning, background, border, and scroll behavior. Override only emoji-panel layout to a compact ten-column grid and stop shared flex wrapping from governing its layout.

```css
.task-detail-comment-emoji-panel {
  display: grid;
  grid-template-columns: repeat(10, 32px);
  gap: 4px;
  width: min(356px, calc(100vw - 32px));
}
```

Keep button dimensions at 32px and the existing hover/focus background. At narrow widths, use `grid-template-columns: repeat(auto-fit, minmax(28px, 1fr))` only if the fixed ten-column panel would exceed the viewport.

- [ ] **Step 3: Run focused test to verify it passes**

Run:

```powershell
node --test --test-name-pattern="task detail comment composer exposes usable attachment" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS (1/1).

- [ ] **Step 4: Run full verification**

Run:

```powershell
node --check frontend/app.js
node --test --test-reporter=dot frontend/tests/*.test.mjs
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all commands exit 0.

- [ ] **Step 5: Commit only isolated files when safe**

```powershell
git add -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: expand task comment emoji picker"
```

If current files contain unrelated user changes, do not stage them; leave the implementation uncommitted and report the reason.
