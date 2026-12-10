# Bug Rich Text Toolbar Reference Copy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the defect rich-text toolbar so its visible controls, order, grouping, icon language, density, and single-line layout match the user-provided figure 2.

**Architecture:** Keep the existing dependency-free `createBugRichTextEditor` implementation and managed-HTML sanitizer. Extend its command table and toolbar definitions for the target-visible controls, render icons as inline SVG, and apply one scoped CSS contract to all defect rich-text instances. Preserve selection ownership, sanitization, menus, disabled state, and fullscreen behavior.

**Tech Stack:** Browser DOM APIs, ES modules, CSS, Node.js built-in test runner, in-app browser for screenshot verification.

---

## File map

- Modify `frontend/bug-rich-text.js`: safe command values, target toolbar definitions, SVG markup, group metadata, and compact line-spacing menu.
- Modify `frontend/tests/bug-rich-text.test.mjs`: sanitizer, command-dispatch, toolbar-order, visibility, icon, menu, focus, and disabled-state tests.
- Modify `frontend/styles-ui-system.css`: target single-line toolbar geometry, group dividers, trigger sizes, inline SVG states, and responsive overflow.
- Modify `frontend/tests/ui-design-system.test.mjs`: static CSS contract for the target toolbar.
- Read-only reference `docs/superpowers/specs/2026-08-19-bug-rich-text-toolbar-reference-copy-design.md` and the two user-supplied screenshots.

The current worktree already contains user-owned changes in all relevant frontend files, including untracked `frontend/bug-rich-text.js` and `frontend/tests/bug-rich-text.test.mjs`. Do not reset, replace, or bulk-stage them. Code commits below are conditional: skip them when the task diff cannot be isolated from the pre-existing user changes.

### Task 1: Add safe target command behavior

**Files:**
- Modify: `frontend/tests/bug-rich-text.test.mjs`
- Modify: `frontend/bug-rich-text.js:15-58,325-351,433-493`

- [ ] **Step 1: Write failing sanitizer and dispatcher tests**

Add these tests beside the existing style sanitization and dispatcher tables:

```js
test("preserves only approved rich-text line spacing", () => {
  const value = '<div data-pm-rich-text="1"><p><span style="line-height:1.1">compact</span><span style="line-height:9">unsafe</span></p></div>';
  assert.equal(
    normalizeBugRichText(value),
    '<div data-pm-rich-text="1"><p><span style="line-height:1.1">compact</span><span>unsafe</span></p></div>',
  );
});

test("dispatches the figure-2 task, multilevel, indent, and line-spacing controls", () => {
  const cases = [
    ["task-list", undefined, ["command", "insertText", "☐ "]],
    ["multilevel-list", undefined, ["command", "insertOrderedList", undefined]],
    ["outdent", undefined, ["command", "outdent", undefined]],
    ["indent", undefined, ["command", "indent", undefined]],
    ["line-height", "1.1", ["style", "line-height", "1.1"]],
    ["line-height", "1.5", ["style", "line-height", "1.5"]],
  ];
  for (const [action, value, expectedMutation] of cases) {
    const { calls, dependencies } = makeCommandDependencies();
    assert.equal(applyBugRichTextCommand(action, value, dependencies), true, `${action}:${value}`);
    assert.deepEqual(calls, [
      ["restore"],
      expectedMutation,
      ["sync"],
      ["focus"],
    ]);
  }

  const { calls, dependencies } = makeCommandDependencies();
  assert.equal(applyBugRichTextCommand("line-height", "9", dependencies), false);
  assert.deepEqual(calls, []);
});
```

- [ ] **Step 2: Run the focused tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="line spacing|figure-2 task" frontend/tests/bug-rich-text.test.mjs
```

Expected: FAIL because `line-height`, `task-list`, `multilevel-list`, `outdent`, and `indent` are not yet accepted.

- [ ] **Step 3: Implement the minimal safe command allowlist**

Add the value allowlist near `FONT_SIZES`:

```js
const LINE_HEIGHTS = new Set(["1", "1.1", "1.5", "2"]);
```

Extend `safeStyle` inside the `node.name === "span"` branch:

```js
if (LINE_HEIGHTS.has(declarations.get("line-height"))) kept.push(`line-height:${declarations.get("line-height")}`);
```

Extend `COMMAND_ACTIONS`:

```js
["task-list", ["insertText", "☐ "]],
["multilevel-list", ["insertOrderedList"]],
["outdent", ["outdent"]],
["indent", ["indent"]],
```

Add this dispatcher branch immediately after the font-size branch:

```js
} else if (action === "line-height" && LINE_HEIGHTS.has(value)) {
  mutationDependency = "applyStyle";
  mutation = () => dependencies.applyStyle("line-height", value);
```

- [ ] **Step 4: Run the focused tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="line spacing|figure-2 task" frontend/tests/bug-rich-text.test.mjs
```

Expected: PASS.

- [ ] **Step 5: Commit only if the two files have an isolated baseline**

Run:

```powershell
git status --short -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
```

Current expected result is two untracked/user-owned files, so skip staging and record that the commit was intentionally omitted. If both files are clean in the execution environment, use:

```powershell
git add -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
git commit -m "feat: add target rich text commands"
```

### Task 2: Render the exact target-visible control sequence

**Files:**
- Modify: `frontend/tests/bug-rich-text.test.mjs`
- Modify: `frontend/bug-rich-text.js:496-568,1095-1288,1290-1600`

- [ ] **Step 1: Write the failing toolbar contract test**

Replace the current fixed-toolbar count/order assertions with:

```js
assert.equal(harness.toolbar.children.length, 23);
const topLevelControls = harness.toolbar
  .querySelectorAll("[data-rich-text-action]")
  .filter(control => control.getAttribute("role") !== "menuitemradio");
assert.deepEqual(
  topLevelControls.filter(control => !control.hasAttribute("hidden")).map(control => control.getAttribute("data-rich-text-action")),
  [
    "link", "paragraph", "font-family", "font-size",
    "bold", "italic", "underline", "strike",
    "text-color", "highlight",
    "ordered-list", "unordered-list",
    "task-list", "multilevel-list",
    "alignment", "outdent", "indent", "line-height", "fullscreen",
  ],
);
assert.deepEqual(
  topLevelControls.filter(control => control.hasAttribute("hidden")).map(control => control.getAttribute("data-rich-text-action")),
  ["undo", "redo", "clear", "quote"],
);
for (const action of [
  "link", "underline", "strike", "text-color", "highlight",
  "ordered-list", "unordered-list", "task-list", "multilevel-list",
  "alignment", "outdent", "indent", "line-height", "fullscreen",
]) {
  assert.match(harness.control(action).innerHTML, /<svg\b/, `${action} must use target-style SVG markup`);
}
assert.deepEqual(
  harness.toolbar.children
    .filter(item => item.hasAttribute("data-bug-rich-text-group-start"))
    .map(item => item.getAttribute("data-bug-rich-text-group-start")),
  ["paragraph", "font-family", "font-size", "bold", "text-color", "ordered-list", "task-list", "alignment"],
);
```

Add a compact-picker behavior test:

```js
test("opens the figure-2 line-spacing menu and applies its selected value", () => {
  const harness = createEditorHarness();
  const editor = createBugRichTextEditor(harness);
  const trigger = harness.control("line-height");
  const menu = harness.toolbar.querySelector('[data-bug-rich-text-compact-menu="line-height"]');
  const options = menu.querySelectorAll('[data-bug-rich-text-compact-option="line-height"]');
  assert.deepEqual(options.map(option => option.value), ["1", "1.1", "1.5", "2"]);
  trigger.dispatchEvent(fakeEvent("click"));
  assert.equal(menu.hasAttribute("hidden"), false);
  harness.documentRef.selection.range = new FakeRange(harness.editable);
  options.find(option => option.value === "1.5").dispatchEvent(fakeEvent("click"));
  assert.equal(menu.hasAttribute("hidden"), true);
  assert.equal(trigger.value, "1.5");
  editor.destroy();
});
```

- [ ] **Step 2: Run the toolbar tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="fixed accessible toolbar|figure-2 line-spacing" frontend/tests/bug-rich-text.test.mjs
```

Expected: FAIL with the old 18-control contract and missing compact menu.

- [ ] **Step 3: Add the reusable inline SVG markup**

Add this map before `TOOLBAR_CONTROLS`:

```js
const TOOLBAR_MARKUP = {
  link: '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="6.25"/><path d="M9 5.5v7M5.5 9h7"/></svg><span>插入</span>',
  underline: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M5.5 3.5v5a3.5 3.5 0 0 0 7 0v-5M4 14.5h10"/></svg>',
  strike: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M12.7 5.2c-.7-1-1.8-1.5-3.2-1.5-2 0-3.3.9-3.3 2.3 0 1.2 1.3 1.8 3.4 2.2 2 .4 3.2 1 3.2 2.4 0 1.6-1.5 2.5-3.5 2.5-1.6 0-2.9-.5-3.7-1.6M3.8 8.5h10.4"/></svg>',
  textColor: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="m5.5 12.5 3.3-9h.5l3.3 9M6.8 9h4.4"/><path class="bug-rich-text-icon-accent" d="M4 15h10"/></svg>',
  highlight: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="m4 12.7 6.8-6.8 3.3 3.3-6.8 6.8-3 .5zM10.8 5.9 12 4.7a1.2 1.2 0 0 1 1.7 0l.9.9a1.2 1.2 0 0 1 0 1.7l-.5.5"/><path class="bug-rich-text-icon-accent" d="M3.5 16h10"/></svg>',
  orderedList: '<svg viewBox="0 0 22 18" aria-hidden="true"><path d="M7 4h8M7 9h8M7 14h8"/><text x="1" y="5">1</text><text x="1" y="10">2</text><text x="1" y="15">3</text><path d="m18 7 2 2 2-2"/></svg>',
  unorderedList: '<svg viewBox="0 0 22 18" aria-hidden="true"><circle cx="2.5" cy="4" r=".8"/><circle cx="2.5" cy="9" r=".8"/><circle cx="2.5" cy="14" r=".8"/><path d="M7 4h8M7 9h8M7 14h8m3-7 2 2 2-2"/></svg>',
  taskList: '<svg viewBox="0 0 18 18" aria-hidden="true"><rect x="3" y="3" width="12" height="12" rx="1.5"/><path d="m6 9 2 2 4-5"/></svg>',
  multilevelList: '<svg viewBox="0 0 24 18" aria-hidden="true"><text x="1" y="11">1.1</text><path d="m20 7 2 2 2-2"/></svg>',
  alignment: '<svg viewBox="0 0 22 18" aria-hidden="true"><path d="M2 4h12M2 8h9M2 12h12M2 16h8m8-9 2 2 2-2"/></svg>',
  outdent: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M8 4h7M8 8h7M8 12h7M8 16h7M6 7 3 9l3 2"/></svg>',
  indent: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4h7M3 8h7M3 12h7M3 16h7m2-9 3 2-3 2"/></svg>',
  lineHeight: '<svg viewBox="0 0 22 18" aria-hidden="true"><path d="M7 4h9M7 9h9M7 14h9M2 4v10m-2-8 2-2 2 2m-4 6 2 2 2-2m14-5 2 2 2-2"/></svg>',
  fullscreen: '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M6.5 3H3v3.5M11.5 3H15v3.5M6.5 15H3v-3.5M11.5 15H15v-3.5"/></svg>',
};
```

- [ ] **Step 4: Replace `TOOLBAR_CONTROLS` with the target contract**

Use the following complete definition array:

```js
const TOOLBAR_CONTROLS = [
  { kind: "button", action: "undo", label: "撤销", text: "↶", hidden: true },
  { kind: "button", action: "redo", label: "重做", text: "↷", hidden: true },
  { kind: "button", action: "clear", label: "清除格式", text: "⌫", hidden: true },
  { kind: "button", action: "link", label: "插入链接", markup: TOOLBAR_MARKUP.link },
  { kind: "paragraph-picker", action: "paragraph", label: "段落样式", defaultValue: "p", options: PARAGRAPH_OPTIONS, groupStart: true },
  { kind: "font-picker", action: "font-family", label: "字体", defaultValue: "PingFang SC", dividerBefore: 5, options: FONT_FAMILY_OPTIONS, groupStart: true },
  { kind: "font-size-picker", action: "font-size", label: "字号", defaultValue: "12px", options: [...FONT_SIZES].map(value => [value, value.replace("px", "")]), groupStart: true },
  { kind: "button", action: "bold", label: "加粗", text: "B", groupStart: true },
  { kind: "button", action: "italic", label: "斜体", text: "I" },
  { kind: "button", action: "underline", label: "下划线", markup: TOOLBAR_MARKUP.underline },
  { kind: "button", action: "strike", label: "删除线", markup: TOOLBAR_MARKUP.strike },
  { kind: "color-picker", action: "text-color", label: "文字颜色", markup: TOOLBAR_MARKUP.textColor, defaultValue: "#ef4444", options: TEXT_COLOR_PALETTE.map(value => [value, value]), groupStart: true },
  { kind: "color-picker", action: "highlight", label: "高亮颜色", markup: TOOLBAR_MARKUP.highlight, defaultValue: "#fff3bf", options: [["", "清除高亮"], ...BACKGROUND_COLOR_PALETTE.map(value => [value, value])] },
  { kind: "button", action: "ordered-list", label: "有序列表", markup: TOOLBAR_MARKUP.orderedList, groupStart: true },
  { kind: "button", action: "unordered-list", label: "无序列表", markup: TOOLBAR_MARKUP.unorderedList },
  { kind: "button", action: "quote", label: "引用", text: "❝", hidden: true },
  { kind: "button", action: "task-list", label: "任务列表", markup: TOOLBAR_MARKUP.taskList, groupStart: true },
  { kind: "button", action: "multilevel-list", label: "多级列表", markup: TOOLBAR_MARKUP.multilevelList },
  { kind: "alignment-picker", action: "alignment", label: "对齐", markup: TOOLBAR_MARKUP.alignment, defaultValue: "align-left", options: [["align-left", "左对齐"], ["align-center", "居中对齐"], ["align-right", "右对齐"]], groupStart: true },
  { kind: "button", action: "outdent", label: "减少缩进", markup: TOOLBAR_MARKUP.outdent },
  { kind: "button", action: "indent", label: "增加缩进", markup: TOOLBAR_MARKUP.indent },
  { kind: "compact-picker", action: "line-height", label: "行距", markup: TOOLBAR_MARKUP.lineHeight, defaultValue: "1.1", options: [["1", "1.0"], ["1.1", "1.1"], ["1.5", "1.5"], ["2", "2.0"]] },
  { kind: "button", action: "fullscreen", label: "全屏编辑", markup: TOOLBAR_MARKUP.fullscreen },
];
```

- [ ] **Step 5: Teach the renderer about markup, hidden controls, groups, and the compact picker**

For ordinary buttons and color triggers, choose `markup` before `text`:

```js
if (definition.markup) control.innerHTML = definition.markup;
else control.textContent = definition.text;
```

After each toolbar item is pushed, apply its visibility and grouping metadata:

```js
const toolbarItem = toolbarItems.at(-1);
if (definition.hidden) control.setAttribute("hidden", "");
if (definition.groupStart && toolbarItem) {
  toolbarItem.setAttribute("data-bug-rich-text-group-start", definition.action);
}
```

Add `compact-picker` to the button-producing kind list and create the picker using this branch before the alignment branch:

```js
} else if (definition.kind === "compact-picker") {
  const picker = doc.createElement("div");
  const menu = doc.createElement("div");
  const options = [];
  picker.classList.add("bug-rich-text-compact-picker");
  picker.setAttribute("data-bug-rich-text-compact-picker", definition.action);
  control.classList.add("bug-rich-text-compact-trigger");
  control.setAttribute("type", "button");
  control.setAttribute("aria-haspopup", "menu");
  control.setAttribute("aria-expanded", "false");
  control.value = definition.defaultValue;
  control.innerHTML = definition.markup;
  menu.classList.add("bug-rich-text-compact-menu");
  menu.setAttribute("data-bug-rich-text-compact-menu", definition.action);
  menu.setAttribute("role", "menu");
  menu.setAttribute("hidden", "");
  picker.appendChild(control);
  picker.appendChild(menu);
  compactPickers.set(control, { menu, options });
  for (const [optionValue, optionLabel] of definition.options) {
    const option = doc.createElement("button");
    option.setAttribute("type", "button");
    option.setAttribute("role", "menuitemradio");
    option.setAttribute("data-bug-rich-text-compact-option", definition.action);
    option.setAttribute("aria-label", `${definition.label}：${optionLabel}`);
    option.value = optionValue;
    option.textContent = optionLabel;
    listen(option, "mousedown", event => event.preventDefault());
    listen(option, "click", () => {
      if (option.disabled) return;
      control.value = optionValue;
      updateCompactPickerSelection(control);
      setCompactPickerOpen(control, false);
      runAction(control);
    });
    options.push(option);
    controls.push(option);
    menu.appendChild(option);
  }
  updateCompactPickerSelection(control);
  listen(control, "mousedown", event => event.preventDefault());
  listen(control, "click", () => {
    if (control.disabled) return;
    setCompactPickerOpen(control, menu.hasAttribute("hidden"));
  });
  controls.push(control);
  toolbarItems.push(picker);
```

Create `compactPickers`, `setCompactPickerOpen`, `closeCompactPickers`, and `updateCompactPickerSelection` beside the other picker maps. Opening it must close color, paragraph, font, font-size, and alignment menus; each existing picker opener must close compact pickers. Use:

```js
const compactPickers = new Map();
let openCompactPicker = null;
const setCompactPickerOpen = (control, nextOpen) => {
  const picker = compactPickers.get(control);
  if (!picker) return false;
  if (nextOpen) {
    closeColorPickers();
    closeParagraphPickers();
    closeFontPickers();
    closeFontSizePickers();
    closeAlignmentPickers();
    picker.menu.removeAttribute("hidden");
    control.setAttribute("aria-expanded", "true");
    openCompactPicker = control;
    return true;
  }
  picker.menu.setAttribute("hidden", "");
  control.setAttribute("aria-expanded", "false");
  if (openCompactPicker === control) openCompactPicker = null;
  return true;
};
const closeCompactPickers = () => {
  let changed = false;
  for (const [control, picker] of compactPickers) {
    if (!picker.menu.hasAttribute("hidden")) changed = true;
    setCompactPickerOpen(control, false);
  }
  return changed;
};
const updateCompactPickerSelection = control => {
  const picker = compactPickers.get(control);
  if (!picker) return;
  for (const option of picker.options) option.setAttribute("aria-checked", String(option.value === control.value));
};
```

Include `closeCompactPickers()` in the document Escape/outside-close path and in every other picker opener.

- [ ] **Step 6: Run the toolbar tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="fixed accessible toolbar|figure-2 line-spacing" frontend/tests/bug-rich-text.test.mjs
```

Expected: PASS with 19 visible target controls and four hidden non-target controls.

- [ ] **Step 7: Commit only if the task diff is isolated**

If the relevant files are clean and tracked, run:

```powershell
git add -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
git commit -m "feat: mirror target rich text controls"
```

Otherwise skip this commit to avoid capturing user-owned baseline content.

### Task 3: Apply the figure-2 single-line visual contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/styles-ui-system.css:7610-8246`

- [ ] **Step 1: Add a failing static CSS contract test**

Add this test near the other defect rich-text UI assertions:

```js
test("defect rich text toolbar mirrors the figure-2 single-line contract", () => {
  assert.match(systemCss, /\.bug-rich-text-toolbar\s*\{[^}]*flex-wrap\s*:\s*nowrap[^}]*height\s*:\s*52px[^}]*overflow-x\s*:\s*auto/s);
  assert.match(systemCss, /\.bug-rich-text-toolbar\s*>\s*\[data-bug-rich-text-group-start\]\s*\{[^}]*margin-left\s*:\s*7px[^}]*padding-left\s*:\s*8px/s);
  assert.match(systemCss, /\.bug-rich-text-toolbar\s*>\s*\[data-bug-rich-text-group-start\]::before\s*\{[^}]*width\s*:\s*1px[^}]*height\s*:\s*24px[^}]*background\s*:\s*#e7ebf0/s);
  assert.match(systemCss, /\.bug-rich-text-toolbar\s+:is\(button,\s*select\)\s*\{[^}]*min-height\s*:\s*28px[^}]*color\s*:\s*#53657a[^}]*background\s*:\s*transparent/s);
  assert.match(systemCss, /\.bug-rich-text-toolbar\s+svg\s*\{[^}]*width\s*:\s*18px[^}]*height\s*:\s*18px[^}]*stroke\s*:\s*currentColor/s);
  assert.match(systemCss, /data-rich-text-action="text-color"[^}]*\.bug-rich-text-icon-accent[^}]*stroke\s*:\s*#ef4444/s);
  assert.match(systemCss, /data-rich-text-action="highlight"[^}]*\.bug-rich-text-icon-accent[^}]*stroke\s*:\s*#facc15/s);
  assert.match(systemCss, /data-rich-text-action="fullscreen"[^}]*display\s*:\s*inline-flex/s);
  assert.doesNotMatch(systemCss, /\[data-rich-text-action="fullscreen"\][^{]*\{[^}]*display\s*:\s*none/s);
});
```

- [ ] **Step 2: Run the focused UI test and verify RED**

Run:

```powershell
node --test --test-name-pattern="figure-2 single-line contract" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the toolbar currently wraps, is 40px high, uses background-image icons, and hides fullscreen.

- [ ] **Step 3: Replace the old visibility rule and append the scoped target toolbar contract**

Keep only the non-target controls hidden:

```css
body.ui-a-theme .bug-rich-text-toolbar [data-rich-text-action="undo"],
body.ui-a-theme .bug-rich-text-toolbar [data-rich-text-action="redo"],
body.ui-a-theme .bug-rich-text-toolbar [data-rich-text-action="clear"],
body.ui-a-theme .bug-rich-text-toolbar [data-rich-text-action="quote"] {
  display: none;
}
```

Append this later than the existing rich-text toolbar rules so it wins without global `!important` declarations:

```css
body.ui-a-theme .bug-rich-text-toolbar {
  display: flex;
  box-sizing: border-box;
  height: 52px;
  min-height: 52px;
  align-items: center;
  flex-wrap: nowrap;
  gap: 0;
  padding: 0 11px;
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid #e7ebf0;
  background: #fff;
  scrollbar-width: thin;
}

body.ui-a-theme .bug-rich-text-toolbar > * {
  flex: 0 0 auto;
}

body.ui-a-theme .bug-rich-text-toolbar > [data-bug-rich-text-group-start] {
  position: relative;
  margin-left: 7px;
  padding-left: 8px;
}

body.ui-a-theme .bug-rich-text-toolbar > [data-bug-rich-text-group-start]::before {
  position: absolute;
  top: 50%;
  left: 0;
  width: 1px;
  height: 24px;
  background: #e7ebf0;
  content: "";
  transform: translateY(-50%);
}

body.ui-a-theme .bug-rich-text-toolbar :is(button, select) {
  box-sizing: border-box;
  width: auto;
  min-width: 24px;
  min-height: 28px;
  padding: 0 5px;
  gap: 3px;
  color: #53657a;
  background: transparent;
  background-image: none;
  border: 0;
  border-radius: 3px;
  box-shadow: none;
  font: 13px/20px "PingFang SC", "Microsoft YaHei", sans-serif;
}

body.ui-a-theme .bug-rich-text-toolbar button:is(:hover, :focus-visible, [aria-pressed="true"], [aria-expanded="true"]) {
  color: #334861;
  background: #f3f4f6;
  border: 0;
  box-shadow: none;
  outline: 0;
}

body.ui-a-theme .bug-rich-text-toolbar button:focus-visible {
  outline: 2px solid #8fb3ff;
  outline-offset: -2px;
}

body.ui-a-theme .bug-rich-text-toolbar svg {
  display: block;
  width: 18px;
  height: 18px;
  overflow: visible;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.25;
  stroke-linecap: round;
  stroke-linejoin: round;
}

body.ui-a-theme .bug-rich-text-toolbar svg text {
  fill: currentColor;
  stroke: none;
  font: 7px Arial, sans-serif;
}

body.ui-a-theme .bug-rich-text-toolbar [data-rich-text-action="text-color"] .bug-rich-text-icon-accent {
  stroke: #ef4444;
  stroke-width: 2;
}

body.ui-a-theme .bug-rich-text-toolbar [data-rich-text-action="highlight"] .bug-rich-text-icon-accent {
  stroke: #facc15;
  stroke-width: 2;
}

body.ui-a-theme .bug-rich-text-toolbar [data-rich-text-action="link"] {
  min-width: 58px;
  justify-content: flex-start;
  padding: 0 4px;
}

body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-paragraph-trigger { min-width: 48px; }
body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-font-trigger { min-width: 72px; }
body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-font-size-trigger { min-width: 54px; }

body.ui-a-theme .bug-rich-text-toolbar :is(
  [data-rich-text-action="bold"],
  [data-rich-text-action="italic"],
  [data-rich-text-action="underline"],
  [data-rich-text-action="strike"]
) {
  width: 24px;
  min-width: 24px;
  padding: 0;
}

body.ui-a-theme .bug-rich-text-color-picker,
body.ui-a-theme .bug-rich-text-color-picker + .bug-rich-text-color-picker {
  margin: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}

body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-color-trigger {
  width: 38px;
  min-width: 38px;
  padding: 0 14px 0 5px;
  background-color: transparent;
}

body.ui-a-theme .bug-rich-text-toolbar :is(
  [data-rich-text-action="ordered-list"],
  [data-rich-text-action="unordered-list"]
) {
  width: 40px;
  min-width: 40px;
  margin: 0;
  padding: 0 3px;
  background-image: none;
}

body.ui-a-theme .bug-rich-text-toolbar :is(
  [data-rich-text-action="task-list"],
  [data-rich-text-action="multilevel-list"],
  [data-rich-text-action="outdent"],
  [data-rich-text-action="indent"],
  [data-rich-text-action="fullscreen"]
) {
  display: inline-flex;
  width: 28px;
  min-width: 28px;
  padding: 0 4px;
  background-image: none;
}

body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-alignment-trigger,
body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-compact-trigger {
  width: 36px;
  min-width: 36px;
  padding: 0 4px;
  background-image: none;
}

body.ui-a-theme .bug-rich-text-compact-picker {
  position: relative;
  display: flex;
  align-items: center;
}

body.ui-a-theme .bug-rich-text-compact-menu {
  position: absolute;
  z-index: 3101;
  top: calc(100% + 5px);
  right: 0;
  width: 76px;
  padding: 4px 0;
  border: 1px solid #e2e8f0;
  border-radius: 2px;
  background: #fff;
  box-shadow: 0 8px 20px rgba(30, 57, 87, .16);
}

body.ui-a-theme .bug-rich-text-compact-menu[hidden] { display: none; }

body.ui-a-theme .bug-rich-text-compact-menu [data-bug-rich-text-compact-option] {
  width: 100%;
  min-height: 34px;
  justify-content: flex-start;
  padding: 0 12px;
}
```

- [ ] **Step 4: Run the focused UI test and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="figure-2 single-line contract" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS.

- [ ] **Step 5: Commit only if the CSS/test diff is isolated**

Current expected status is modified user-owned files, so do not stage them unless their baseline is explicitly isolated. If clean, use:

```powershell
git add -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "style: mirror target rich text toolbar"
```

### Task 4: Regression and visual verification

**Files:**
- Verify: `frontend/bug-rich-text.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/tests/bug-rich-text.test.mjs`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run syntax and focused behavior verification**

Run:

```powershell
node --check frontend/bug-rich-text.js
node --test frontend/tests/bug-rich-text.test.mjs
node --test --test-name-pattern="defect rich text toolbar|rich text" frontend/tests/ui-design-system.test.mjs
```

Expected: all commands exit 0.

- [ ] **Step 2: Run the complete frontend suite**

Run:

```powershell
node --test --test-reporter=dot frontend/tests/*.test.mjs
```

Expected: all frontend tests pass with zero failures.

- [ ] **Step 3: Check patch hygiene without touching unrelated files**

Run:

```powershell
git diff --check -- frontend/bug-rich-text.js frontend/styles-ui-system.css frontend/tests/bug-rich-text.test.mjs frontend/tests/ui-design-system.test.mjs
git status --short -- frontend/bug-rich-text.js frontend/styles-ui-system.css frontend/tests/bug-rich-text.test.mjs frontend/tests/ui-design-system.test.mjs
```

Expected: no whitespace errors; status still reflects the pre-existing ownership state plus the narrow implementation edits.

- [ ] **Step 4: Verify the real defect-create editor in the browser**

Start the existing local application only if port 8080 is not already serving it:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-local.ps1
```

Open `http://localhost:8080`, sign in with the existing local session or `alice/alice123`, enter Defects, open the create dialog, and capture the description toolbar at the same scale as figure 2. Verify:

- exactly 19 visible controls in the target order;
- eight dividers at the approved group boundaries;
- one unwrapped row at desktop width;
- no border around the paired color controls;
- red text-color underline and yellow highlighter accent;
- the right-side alignment, outdent, indent, line-spacing, and fullscreen controls remain visible;
- the toolbar scrolls horizontally instead of wrapping at a narrow modal width;
- every menu stays attached to its trigger and Escape closes it.

- [ ] **Step 5: Make only measured visual corrections and re-run verification**

If screenshot comparison shows drift, adjust only the numeric values in the scoped toolbar rules: `height`, `padding`, group `margin-left`/`padding-left`, trigger widths, SVG size, or divider height. Re-run Steps 1-4 after every correction. Do not change the approved control set or introduce global overrides.

- [ ] **Step 6: Report completion without staging user-owned baseline changes**

Summarize the modified files, tests run, browser scenario checked, and any code commits skipped because relevant files were already modified or untracked. Include a direct link to this plan and the approved design spec.
