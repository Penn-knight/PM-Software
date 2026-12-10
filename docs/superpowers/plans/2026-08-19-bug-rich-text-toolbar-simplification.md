# Defect Rich Text Toolbar Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the link, line-height, and fullscreen toolbar controls, then rebalance the remaining 16 controls to a 44px toolbar with 28px controls, 13px text, and 17px icons.

**Architecture:** Keep the existing rich-text command and sanitizer layer intact so stored legacy content remains compatible. Change only the toolbar definition/rendering contract and its scoped UI-system CSS. Preserve the existing portal-based picker implementation for the six remaining menu controls.

**Tech Stack:** Vanilla JavaScript, scoped CSS, Node.js built-in test runner, existing fake-DOM test harness.

---

## Safety and scope

- The relevant JavaScript and test files are currently untracked, and the CSS/test files contain user-owned modifications. Do not reset, replace, stage, or commit them.
- Use `apply_patch` for every source edit and inspect the exact surrounding block before patching.
- Do not remove `applyBugRichTextCommand()` support for `link`, `line-height`, or `fullscreen`; only remove their toolbar entries. This preserves legacy content sanitization and programmatic compatibility.
- Do not change the defect title field, right metadata panel, footer actions, modal dimensions, other editors, or other toolbars.
- At every checkpoint run `git diff --check`; do not create a source-code commit in this dirty worktree.

## Task 1: Lock the simplified toolbar DOM contract

**Files:**

- Modify: `frontend/tests/bug-rich-text.test.mjs`
- Modify: `frontend/bug-rich-text.js`

- [ ] **Step 1: Add the failing exact-order test**

Replace the old 19-visible-control expectation with this exact contract:

```js
const expectedVisibleActions = [
  "paragraph",
  "font-family",
  "font-size",
  "bold",
  "italic",
  "underline",
  "strike",
  "text-color",
  "highlight",
  "ordered-list",
  "unordered-list",
  "task-list",
  "multilevel-list",
  "alignment",
  "outdent",
  "indent",
];

assert.deepEqual(visibleActions, expectedVisibleActions);
assert.deepEqual(hiddenActions, ["undo", "redo", "clear", "quote"]);
assert.equal(harness.toolbar.children.length, 20, "16 visible controls plus 4 hidden controls");

for (const action of ["link", "line-height", "fullscreen"]) {
  assert.equal(harness.control(action), undefined, `${action} must not be rendered`);
}

assert.deepEqual(
  groupStartActions,
  ["font-family", "font-size", "bold", "text-color", "ordered-list", "task-list", "alignment"],
);
assert.equal(harness.control("paragraph").hasAttribute("data-bug-rich-text-group-start"), false);
```

Also assert that the toolbar creates no compact picker/menu because line height was its only consumer:

```js
assert.equal(harness.toolbar.querySelector(".bug-rich-text-compact-picker"), null);
assert.equal(harness.documentRef.body.querySelector(".bug-rich-text-compact-menu"), null);
```

- [ ] **Step 2: Run the focused test and confirm RED**

Run:

```powershell
node --test --test-name-pattern="simplified toolbar|creates a fixed accessible toolbar" frontend/tests/bug-rich-text.test.mjs
```

Expected: failure showing the old `link`, `line-height`, and `fullscreen` controls are still present, the toolbar has 23 children, and `paragraph` still starts a group.

- [ ] **Step 3: Remove only the three toolbar definitions**

In `frontend/bug-rich-text.js`:

1. Remove the `link`, `lineHeight`, and `fullscreen` entries from `TOOLBAR_MARKUP` when they have no remaining renderer consumer.
2. Replace the visible portion of `TOOLBAR_CONTROLS` so it contains only the approved 16 controls in this order:

```js
const TOOLBAR_CONTROLS = [
  { kind: "button", action: "undo", label: "撤销", text: "↶", hidden: true },
  { kind: "button", action: "redo", label: "重做", text: "↷", hidden: true },
  { kind: "button", action: "clear", label: "清除格式", text: "⌫", hidden: true },
  {
    kind: "paragraph-picker",
    action: "paragraph",
    label: "段落样式",
    defaultValue: "p",
    options: PARAGRAPH_OPTIONS,
  },
  {
    kind: "font-picker",
    action: "font-family",
    label: "字体",
    defaultValue: "PingFang SC",
    dividerBefore: 5,
    options: FONT_FAMILY_OPTIONS,
    groupStart: true,
  },
  {
    kind: "font-size-picker",
    action: "font-size",
    label: "字号",
    defaultValue: "12px",
    options: [...FONT_SIZES].map((value) => [value, value.replace("px", "")]),
    groupStart: true,
  },
  { kind: "button", action: "bold", label: "加粗", text: "B", groupStart: true },
  { kind: "button", action: "italic", label: "斜体", text: "I" },
  { kind: "button", action: "underline", label: "下划线", markup: TOOLBAR_MARKUP.underline },
  { kind: "button", action: "strike", label: "删除线", markup: TOOLBAR_MARKUP.strike },
  {
    kind: "color-picker",
    action: "text-color",
    label: "文字颜色",
    markup: TOOLBAR_MARKUP.textColor + TOOLBAR_MARKUP.chevron,
    defaultValue: "#ef4444",
    options: TEXT_COLOR_PALETTE.map((value) => [value, value]),
    groupStart: true,
  },
  {
    kind: "color-picker",
    action: "highlight",
    label: "高亮颜色",
    markup: TOOLBAR_MARKUP.highlight + TOOLBAR_MARKUP.chevron,
    defaultValue: "#fff3bf",
    options: [["", "清除高亮"], ...BACKGROUND_COLOR_PALETTE.map((value) => [value, value])],
  },
  { kind: "button", action: "ordered-list", label: "有序列表", markup: TOOLBAR_MARKUP.orderedList, groupStart: true },
  { kind: "button", action: "unordered-list", label: "无序列表", markup: TOOLBAR_MARKUP.unorderedList },
  { kind: "button", action: "quote", label: "引用", text: "❝", hidden: true },
  { kind: "button", action: "task-list", label: "任务列表", markup: TOOLBAR_MARKUP.taskList, groupStart: true },
  { kind: "button", action: "multilevel-list", label: "多级列表", markup: TOOLBAR_MARKUP.multilevelList },
  {
    kind: "alignment-picker",
    action: "alignment",
    label: "对齐",
    markup: TOOLBAR_MARKUP.alignment,
    defaultValue: "align-left",
    options: [["align-left", "左对齐"], ["align-center", "居中对齐"], ["align-right", "右对齐"]],
    groupStart: true,
  },
  { kind: "button", action: "outdent", label: "减少缩进", markup: TOOLBAR_MARKUP.outdent },
  { kind: "button", action: "indent", label: "增加缩进", markup: TOOLBAR_MARKUP.indent },
];
```

Do not remove these existing compatibility paths:

```js
applyBugRichTextCommand("link", ...);
applyBugRichTextCommand("line-height", ...);
applyBugRichTextCommand("fullscreen", ...);
sanitizeRichTextMarkup(...); // continues to whitelist safe line-height values
```

- [ ] **Step 4: Retire obsolete UI-only line-height/fullscreen tests without weakening compatibility tests**

Update the rich-text test suite as follows:

- Keep the dispatcher matrix tests for `link`, safe `line-height`, rejected unsafe `line-height`, and `fullscreen`.
- Remove `link`, `line-height`, and `fullscreen` from SVG/toolbar-interaction loops.
- Replace portal geometry/lifecycle coverage that uses the compact line-height menu with a remaining menu, preferably `font-size`, while retaining body portal, viewport clamp, ancestor scroll, resize, outside-click, disabled, and destroy assertions.
- Remove the line-height-menu-only click/keyboard/close tests; their replacement is the negative assertion that no compact picker/menu is created.
- Remove toolbar-fullscreen click tests and fullscreen button ARIA assertions. Preserve editor value, focus, selection, disabled state, clear behavior, multi-editor isolation, and destruction coverage using remaining controls.
- In shared picker keyboard tests, assert Escape stops propagation and restores trigger focus without first entering fullscreen.
- Preserve sanitizer tests proving safe legacy `line-height` content round-trips and unsafe values are stripped.

- [ ] **Step 5: Run the rich-text suite and confirm GREEN**

Run:

```powershell
node --check frontend/bug-rich-text.js
node --test frontend/tests/bug-rich-text.test.mjs
```

Expected: syntax exit code 0 and all rich-text tests pass.

- [ ] **Checkpoint: Inspect only the intended JavaScript/test diff**

Run:

```powershell
git diff --check
git status --short -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
```

Expected: no whitespace errors; both files remain user-owned/untracked and are not staged.

## Task 2: Lock and implement the balanced visual contract

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Replace old Figure 2 metrics with failing balanced-density assertions**

Create/update one focused CSS contract test that resolves the final cascade and requires:

```js
assert.equal(declarationValue(toolbarRule, "height"), "44px");
assert.equal(declarationValue(toolbarRule, "min-height"), "44px");
assert.equal(declarationValue(toolbarRule, "padding"), "0 8px");
assert.equal(declarationValue(toolbarRule, "gap"), "2px");
assert.equal(declarationValue(buttonRule, "height"), "28px");
assert.equal(declarationValue(buttonRule, "min-height"), "28px");
assert.equal(declarationValue(buttonRule, "border-radius"), "4px");
assert.equal(declarationValue(buttonRule, "color"), "#53657a");
assert.match(declarationValue(buttonRule, "font"), /13px\/20px/i);
assert.equal(declarationValue(iconRule, "width"), "17px");
assert.equal(declarationValue(iconRule, "height"), "17px");
assert.equal(declarationValue(groupDividerRule, "height"), "22px");
```

Add final-cascade checks for:

- hover/focus/pressed color `#334861`
- hover/focus/pressed background `#f3f6fa`
- disabled color `#9aa8b8`
- chevron size `8px × 5px`
- widths: paragraph 48, font 68, font-size 50, format 28, colors 34, ordered/unordered 36, task/multilevel 32, alignment 32, outdent/indent 28
- group-start widths after the 8px inset: bold 36, ordered-list 44, task-list 40
- no scoped final selectors that display `link`, `line-height`, or `fullscreen`
- no compact-picker/menu styling remains in the active defect-toolbar block

- [ ] **Step 2: Run the focused CSS tests and confirm RED**

Run:

```powershell
node --test --test-name-pattern="balanced defect toolbar|simplified defect toolbar|defect rich-text toolbar" frontend/tests/ui-design-system.test.mjs
```

Expected: failures against the old 52px toolbar, 18px icons, 24px divider, compact line-height menu, and old action widths.

- [ ] **Step 3: Apply the scoped CSS replacement**

Update the final high-specificity defect toolbar rules in `frontend/styles-ui-system.css` to this contract:

```css
body.ui-a-theme .bug-rich-text-toolbar,
body.ui-a-theme .bug-create-main-panel .bug-rich-text-toolbar {
  flex-wrap: nowrap;
  gap: 2px;
  height: 44px;
  min-height: 44px;
  padding: 0 8px;
  overflow-x: auto;
  overflow-y: hidden;
}

body.ui-a-theme .bug-rich-text-toolbar > [data-bug-rich-text-group-start] {
  position: relative;
  margin-left: 7px;
  padding-left: 8px;
}

body.ui-a-theme .bug-rich-text-toolbar > [data-bug-rich-text-group-start]::before {
  width: 1px;
  height: 22px;
  background: #e7ebf0;
}

body.ui-a-theme .bug-rich-text-toolbar :is(button, select) {
  height: 28px;
  min-height: 28px;
  border: 0;
  border-radius: 4px;
  color: #53657a;
  background: transparent;
  font: 13px/20px "PingFang SC", "Microsoft YaHei", sans-serif;
}

body.ui-a-theme .bug-rich-text-toolbar :is(button, select):not(:disabled):is(:hover, :focus-visible),
body.ui-a-theme .bug-rich-text-toolbar button[aria-pressed="true"] {
  color: #334861;
  background: #f3f6fa;
}

body.ui-a-theme .bug-rich-text-toolbar :is(button, select):disabled {
  color: #9aa8b8;
}

body.ui-a-theme .bug-rich-text-toolbar svg {
  width: 17px;
  height: 17px;
}

body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-trigger-chevron {
  width: 8px;
  height: 5px;
}
```

Retain the existing icon stroke/fill rules and the red text-color/yellow highlight accent bars. Update action-specific widths to the approved values. Place the three direct-button group-start overrides after all action width/padding rules so the final cascade is:

```css
body.ui-a-theme .bug-rich-text-toolbar > button[data-bug-rich-text-group-start="bold"][data-rich-text-action="bold"] {
  width: 36px;
  padding-left: 8px;
}

body.ui-a-theme .bug-rich-text-toolbar > button[data-bug-rich-text-group-start="ordered-list"][data-rich-text-action="ordered-list"] {
  width: 44px;
  padding-left: 8px;
}

body.ui-a-theme .bug-rich-text-toolbar > button[data-bug-rich-text-group-start="task-list"][data-rich-text-action="task-list"] {
  width: 40px;
  padding-left: 8px;
}
```

Remove only toolbar-scoped selectors dedicated to the deleted controls and `.bug-rich-text-compact-*`. Keep generic `.bug-rich-text-menu--portal` rules because the remaining paragraph/font/font-size/color/alignment menus still use them. Keep `.bug-rich-text--fullscreen` container rules because internal compatibility is intentionally preserved.

- [ ] **Step 4: Run the UI-system suite and confirm GREEN**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: all UI-system tests pass with the new final cascade.

- [ ] **Checkpoint: Inspect the scoped CSS/test diff**

Run:

```powershell
git diff --check
git status --short -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: no whitespace errors; only the intended user-owned modified files are listed and nothing is staged.

## Task 3: Prove behavior and visual integrity end to end

**Files:**

- Verify: `frontend/bug-rich-text.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/bug-rich-text.test.mjs`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the complete automated regression suite**

Run:

```powershell
node --check frontend/bug-rich-text.js
node --test frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/*.test.mjs
git diff --check
```

Expected: syntax succeeds, every test passes, and `git diff --check` reports no errors.

- [ ] **Step 2: Verify the local page resources before browser QA**

Start the existing project server using the repository's documented command, then verify:

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/ | Select-Object StatusCode
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/frontend/bug-rich-text.js | Select-Object StatusCode
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/frontend/styles-ui-system.css | Select-Object StatusCode
```

Expected: all three return `200`.

- [ ] **Step 3: Perform visual QA in the defect creation modal**

Open the defect creation modal and confirm:

- exactly 16 controls appear in the approved order;
- link/“插入”, line-height, and fullscreen controls do not appear;
- paragraph is first and has no leading divider;
- seven group dividers appear only before font, font-size, bold, text-color, ordered-list, task-list, and alignment;
- toolbar is 44px tall, controls are 28px, text is 13px, icons are 17px;
- text and icon color is the balanced blue-gray, hover/focus is darker with a subtle `#f3f6fa` background;
- the desktop modal does not show an unnecessary horizontal scrollbar; a deliberately narrow viewport keeps horizontal scrolling rather than wrapping;
- paragraph, font, font-size, text color, highlight, and alignment menus still open above other modal content, respond to keyboard navigation, close correctly, and retain viewport/scroll positioning;
- the title field, editor body, metadata sidebar, and footer remain unchanged.

Capture one desktop screenshot for comparison if the browser tooling is available. If browser automation is blocked, report the exact blocker and include the successful HTTP/test evidence without claiming visual verification.

- [ ] **Step 4: Run a read-only final review**

Review the final diff against `docs/superpowers/specs/2026-08-19-bug-rich-text-toolbar-simplification-design.md`. Report findings first by severity. Do not modify unrelated code. If a real issue is found, return to the relevant RED/GREEN step and repeat the full regression suite.

- [ ] **Step 5: Final workspace audit**

Run:

```powershell
git status --short
git diff --check
```

Expected: no files are staged or committed by this implementation; pre-existing unrelated changes remain untouched.
