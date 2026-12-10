# New Defect Modal Metadata Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the new-defect modal compact, replace the boxed title with a single underline, show the owner as avatar plus name, and render five metadata values as task-center-style colored tags.

**Architecture:** Keep the existing form controls as the single source of submitted values. Add a create-modal-only owner listbox synchronized to the existing `assignee_id` select, and add presentation mirrors for the other native controls so their validation, keyboard behavior, and project-change pipeline remain intact.

**Tech Stack:** Static HTML, vanilla JavaScript ES modules, CSS, Node.js built-in test runner.

---

## Workspace and file map

The shared worktree already contains user-owned modified and untracked source files. Do not reset, replace, stage, or commit source files. Use `apply_patch`, inspect the exact current content before every edit, and finish each task with `git diff --check` plus a scoped status audit.

- `frontend/index.html` — new-defect form structure, field labels, hidden source controls, visible owner picker, and colored-value presentation nodes.
- `frontend/app.js` — owner picker rendering/state/keyboard behavior and metadata presentation synchronization.
- `frontend/styles-ui-system.css` — compact main-panel layout, underline title, owner identity/listbox, and colored tag presentation.
- `frontend/tests/ui-design-system.test.mjs` — DOM, executable behavior, cascade, accessibility, cache, and regression contracts.

No new runtime file is required. The feature remains scoped to the existing new-defect modal.

### Task 1: Compact main panel and single-line title editor

**Files:**
- Modify: `frontend/styles-ui-system.css:7243-7249,7577-7588`
- Test: `frontend/tests/ui-design-system.test.mjs` near the existing defect-create modal layout tests

- [ ] **Step 1: Add a failing final-cascade test**

Add a test that extracts the last exact rule for each selector and checks the final effective declarations:

```js
test("defect create title and editor stack use the compact underline contract", () => {
  const mainPanel = declarationsForExactSelector(
    uncommentCss(systemCss),
    "body.ui-a-theme .bug-create-main-panel",
  ).at(-1);
  assert.equal(declarationValue(mainPanel, "align-content"), "start");
  assert.equal(declarationValue(mainPanel, "gap"), "8px");

  const title = declarationsForExactSelector(
    uncommentCss(systemCss),
    "body.ui-a-theme .bug-create-title-row input",
  ).at(-1);
  assert.equal(declarationValue(title, "border"), "0");
  assert.equal(declarationValue(title, "border-bottom"), "1px solid #d7e0ea");
  assert.equal(declarationValue(title, "border-radius"), "0");
  assert.equal(declarationValue(title, "background"), "transparent");

  const focus = declarationsForExactSelector(
    uncommentCss(systemCss),
    "body.ui-a-theme .bug-create-title-row input:focus",
  ).at(-1);
  assert.equal(declarationValue(focus, "border-bottom-color"), "#6696ff");
  assert.equal(declarationValue(focus, "box-shadow"), "none");
});
```

Use the file's existing comment-strip helper name if it differs from `uncommentCss`; do not create a second parser.

- [ ] **Step 2: Run the focused test and confirm RED**

Run:

```powershell
node --test --test-name-pattern="compact underline contract" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the panel still has `align-content: stretch`, `gap: 16px`, and the title still has a four-sided border.

- [ ] **Step 3: Implement the minimal final CSS override**

Change the existing declarations rather than adding another late duplicate:

```css
body.ui-a-theme .bug-create-main-panel {
  display: grid;
  min-width: 0;
  align-content: start;
  gap: 8px;
  padding: 20px 32px 24px 0;
}

body.ui-a-theme .bug-create-title-row input {
  min-height: 40px;
  padding: 0 2px;
  border: 0;
  border-bottom: 1px solid #d7e0ea;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  font-size: 16px;
}

body.ui-a-theme .bug-create-title-row input:focus {
  border-bottom-color: #6696ff;
  box-shadow: none;
  outline: 0;
}
```

- [ ] **Step 4: Run focused and full UI tests**

Run:

```powershell
node --test --test-name-pattern="compact underline contract|defect create modal keeps its body" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: focused tests PASS, the full UI suite reports zero failures, and diff check exits `0` apart from existing line-ending warnings.

- [ ] **Step 5: Audit the scoped changes without staging**

Run:

```powershell
git status --short -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff --cached --exit-code
```

Expected: only the two intended files are dirty for this task and the staged diff is empty.

### Task 2: Owner avatar-and-name picker

**Files:**
- Modify: `frontend/index.html:2507-2514`
- Modify: `frontend/app.js:3021-3068,3081-3092,5392-5425,8804-8811`
- Modify: `frontend/styles-ui-system.css:7301-7569`
- Test: `frontend/tests/ui-design-system.test.mjs` near the existing defect assignee candidate/default tests

- [ ] **Step 1: Add failing DOM and source-of-truth tests**

Add static assertions for the create-only structure while preserving the real submitted select:

```js
test("defect create owner uses one submitted select and one accessible avatar picker", () => {
  const form = html.match(/<form id="bugForm"[\s\S]*?<\/form>/)?.[0] || "";
  assert.match(form, /data-bug-create-field="assignee_id"[\s\S]*?>负责人</);
  assert.match(form, /<select[^>]*name="assignee_id"[^>]*data-bug-assignee-picker[^>]*hidden/);
  assert.match(form, /data-bug-create-assignee-trigger[^>]*aria-haspopup="listbox"[^>]*aria-expanded="false"/);
  assert.match(form, /data-bug-create-assignee-value/);
  assert.match(form, /data-bug-create-assignee-options[^>]*role="listbox"[^>]*hidden/);
  assert.equal((form.match(/name="assignee_id"/g) || []).length, 1);
});
```

Add executable tests for helper output and synchronization:

```js
assert.match(rendered, /task-detail-assignee-avatar|bug-create-assignee-avatar/);
assert.match(rendered, />Alice</);
assert.equal(select.value, "2");
assert.equal(trigger.getAttribute("aria-expanded"), "false");
assert.equal(selectedOption.getAttribute("aria-selected"), "true");
```

The fake DOM used by the test must support only the methods exercised by the production helper; extend it minimally rather than switching to a different test framework.

- [ ] **Step 2: Add failing keyboard and lifecycle tests**

Build the harness with `keydown(target, key)` returning an event object whose `preventDefault` and `stopPropagation` calls are counted, then assert these transitions:

```js
keydown(trigger, "ArrowDown");
assert.equal(trigger.getAttribute("aria-expanded"), "true");
assert.equal(documentRef.activeElement, selectedOption);

keydown(lastOption, "ArrowDown");
assert.equal(documentRef.activeElement, firstOption);
keydown(firstOption, "ArrowUp");
assert.equal(documentRef.activeElement, lastOption);
keydown(lastOption, "Home");
assert.equal(documentRef.activeElement, firstOption);
keydown(firstOption, "End");
assert.equal(documentRef.activeElement, lastOption);

keydown(bobOption, "Enter");
assert.equal(select.value, "3");
assert.equal(changeCount, 1);
assert.equal(options.hasAttribute("hidden"), true);
assert.equal(documentRef.activeElement, trigger);

const previous = select.value;
keydown(trigger, "ArrowDown");
keydown(selectedOption, "Escape");
assert.equal(select.value, previous);
assert.equal(documentRef.activeElement, trigger);

open();
pointerdown(outsideNode);
assert.equal(options.hasAttribute("hidden"), true);

render([{ id: 2, display_name: "Alice" }]);
assert.equal(select.value, "2");
render([]);
assert.equal(value.textContent, "未分配");
```

Also assert that validation focus for `assignee_id` targets `[data-bug-create-assignee-trigger]`, not the hidden select.

- [ ] **Step 3: Run the owner tests and confirm RED**

Run:

```powershell
node --test --test-name-pattern="defect create owner|avatar picker|assignee.*keyboard|assignee.*focus" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the markup is still a visible native select and no create-owner listbox helpers exist.

- [ ] **Step 4: Replace only the create-modal assignee markup**

Use this structure in `frontend/index.html`; keep the existing select ID/name/data attribute so the submission and candidate renderers still find it:

```html
<div class="bug-create-field-row" data-bug-create-field="assignee_id">
  <span class="bug-create-field-icon" data-bug-create-icon="person" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.25"/><path d="M5.5 20c.8-3.2 3.1-5 6.5-5s5.7 1.8 6.5 5"/></svg></span>
  <span class="bug-create-field-label" id="bugCreateAssigneeLabel">负责人</span>
  <div class="bug-create-assignee-picker" data-bug-create-assignee-picker>
    <select id="bugCreateAssignee" name="assignee_id" data-bug-assignee-picker hidden tabindex="-1" aria-hidden="true"></select>
    <button type="button" class="bug-create-assignee-trigger" data-bug-create-assignee-trigger
      aria-haspopup="listbox" aria-expanded="false" aria-labelledby="bugCreateAssigneeLabel bugCreateAssigneeValue">
      <span id="bugCreateAssigneeValue" class="bug-create-assignee-value" data-bug-create-assignee-value></span>
      <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" /></svg>
    </button>
    <div class="bug-create-assignee-options" data-bug-create-assignee-options role="listbox"
      aria-label="负责人列表" hidden></div>
  </div>
</div>
```

- [ ] **Step 5: Implement shared rendering and synchronization helpers**

Add focused helpers near the existing bug-assignee functions:

```js
function bugCreateAssigneePicker() {
  return elements.bugForm?.querySelector("[data-bug-create-assignee-picker]") || null;
}

function bugCreateAssigneeIdentity(user) {
  const name = String(user?.display_name || user?.username || "未分配").trim() || "未分配";
  const avatar = user?.avatar_url
    ? `<img class="bug-create-assignee-avatar" src="${escapeAttribute(user.avatar_url)}" alt="" />`
    : `<span class="bug-create-assignee-avatar" aria-hidden="true">${memberInitial(name)}</span>`;
  return `${avatar}<span class="bug-create-assignee-name">${escapeHTML(name)}</span>`;
}

function syncBugCreateAssigneePicker(selectable = bugAssigneeCandidateUsers(state.users, state.members, state.user)) {
  const root = bugCreateAssigneePicker();
  const select = elements.bugForm?.elements.assignee_id;
  if (!root || !select) return;
  const selected = selectable.find(user => String(user.id) === String(select.value));
  root.querySelector("[data-bug-create-assignee-value]").innerHTML = bugCreateAssigneeIdentity(selected);
  root.querySelectorAll("[data-bug-create-assignee-option]").forEach(option => {
    const isSelected = option.dataset.userId === String(select.value);
    option.setAttribute("aria-selected", String(isSelected));
    option.classList.toggle("is-selected", isSelected);
    option.tabIndex = isSelected ? 0 : -1;
  });
}

function renderBugCreateAssigneeOptions(selectable) {
  const options = bugCreateAssigneePicker()?.querySelector("[data-bug-create-assignee-options]");
  if (!options) return;
  options.innerHTML = selectable.map(user => {
    const name = String(user.display_name || user.username || "成员");
    return `<button type="button" class="bug-create-assignee-option" data-bug-create-assignee-option data-user-id="${escapeAttribute(user.id)}" role="option" aria-selected="false" tabindex="-1">${bugCreateAssigneeIdentity(user)}</button>`;
  }).join("") || '<span class="bug-create-assignee-empty">暂无可选负责人</span>';
  syncBugCreateAssigneePicker(selectable);
}
```

Update `renderBugAssigneePickerOptions()` to populate all existing native selects, call `renderBugCreateAssigneeOptions(selectable)`, and return the existing default ID. Do not change `bugAssigneeCandidateUsers()` or `bugCreateDefaultAssigneeID()`.

- [ ] **Step 6: Implement one open/close and keyboard state machine**

Add one `setBugCreateAssigneePickerOpen(open, options)` function that owns `hidden`, `aria-expanded`, selected focus, and trigger return focus. Add one delegated click handler and one delegated keydown handler on `elements.bugForm`; do not install per-option listeners.

On selection, execute exactly:

```js
select.value = option.dataset.userId || "";
select.dispatchEvent(new Event("change", { bubbles: true }));
syncBugCreateAssigneePicker();
setBugCreateAssigneePickerOpen(false, { returnFocus: true });
```

Add a document `pointerdown` listener that only closes an open create-owner picker when the event target is outside its root. Ensure closing the modal or resetting the form also leaves the picker closed.

- [ ] **Step 7: Wire defaults, project errors, and validation focus**

After `applyBugCreateDefaults()` assigns `assignee_id`, call `syncBugCreateAssigneePicker()`. After a context-load failure empties the assignee options, render/sync the visible picker as unassigned. Replace direct validation focus with a helper:

```js
function focusBugCreateInvalidField(form, field) {
  if (field === "assignee_id") {
    form.querySelector("[data-bug-create-assignee-trigger]")?.focus();
    return;
  }
  form.elements[field]?.focus?.();
}
```

- [ ] **Step 8: Add create-owner CSS using task-center dimensions**

Add create-scoped styles:

```css
body.ui-a-theme .bug-create-assignee-picker { position: relative; grid-column: 3; min-width: 0; }
body.ui-a-theme .bug-create-assignee-trigger {
  display: flex; width: 100%; min-height: 32px; align-items: center;
  justify-content: space-between; padding: 3px 4px; border: 0;
  color: #52657c; background: transparent; cursor: pointer;
}
body.ui-a-theme .bug-create-assignee-value { display: inline-flex; min-width: 0; align-items: center; gap: 7px; }
body.ui-a-theme .bug-create-assignee-avatar {
  display: inline-grid; width: 24px; height: 24px; flex: 0 0 24px;
  place-items: center; border-radius: 50%; color: #fff; background: #7b8fa8;
  object-fit: cover;
}
body.ui-a-theme .bug-create-assignee-options {
  position: absolute; z-index: 20; top: calc(100% + 4px); left: 0;
  width: 240px; max-height: 244px; overflow-y: auto; padding: 6px;
  border: 1px solid #d8e0ea; border-radius: 6px; background: #fff;
  box-shadow: 0 8px 24px rgba(35, 53, 75, .16);
}
body.ui-a-theme .bug-create-assignee-options[hidden] { display: none; }
```

Add the remaining create-scoped rules exactly:

```css
body.ui-a-theme .bug-create-assignee-trigger > svg {
  width: 10px; height: 6px; flex: 0 0 auto; fill: none;
  stroke: #8a98aa; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round;
}
body.ui-a-theme .bug-create-assignee-name {
  min-width: 0; overflow: hidden; color: #52657c;
  text-overflow: ellipsis; white-space: nowrap;
}
body.ui-a-theme .bug-create-assignee-option {
  display: flex; width: 100%; min-height: 36px; align-items: center;
  padding: 6px 8px; gap: 9px; border: 0; border-radius: 4px;
  color: #34455b; background: transparent; cursor: pointer;
}
body.ui-a-theme .bug-create-assignee-option:is(:hover, :focus-visible),
body.ui-a-theme .bug-create-assignee-option.is-selected {
  background: #eef1f4; outline: 0;
}
body.ui-a-theme .bug-create-assignee-empty {
  display: block; padding: 10px 8px; color: #7a899b; font-size: 13px;
}
```

- [ ] **Step 9: Run owner-focused and full tests**

Run:

```powershell
node --check frontend/app.js
node --test --test-name-pattern="defect create owner|avatar picker|assignee" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: syntax passes, owner-focused tests pass, full UI tests report zero failures, and no diff errors.

### Task 3: Colored value tags for five metadata fields

**Files:**
- Modify: `frontend/index.html:2515-2569`
- Modify: `frontend/app.js:3057-3078,5392-5421`
- Modify: `frontend/styles-ui-system.css:7325-7543`
- Test: `frontend/tests/ui-design-system.test.mjs` near platform/default/cascade tests

- [ ] **Step 1: Add failing DOM contract tests**

Require four single-select presentation wrappers and the platform summary tag:

```js
for (const name of ["type", "is_reproducible", "severity", "priority"]) {
  assert.match(form, new RegExp(`data-bug-create-value-picker="${name}"[\\s\\S]*name="${name}"[\\s\\S]*data-bug-create-value-tag`));
}
assert.match(form, /data-bug-platform-summary[^>]*data-bug-create-value-tag/);
```

Assert there is still exactly one successful form control per field and no duplicate hidden business values.

- [ ] **Step 2: Add failing executable tone/synchronization tests**

Extract and execute the production tone resolver and synchronization helper. Cover exact mappings:

```js
assert.equal(tone("type", "功能"), "blue");
assert.equal(tone("is_reproducible", "true"), "red");
assert.equal(tone("is_reproducible", "false"), "green");
assert.equal(tone("severity", "blocker"), "p0");
assert.equal(tone("severity", "major"), "orange");
assert.equal(tone("priority", "P0"), "p0");
assert.equal(tone("priority", "P1"), "p1");
assert.equal(tone("priority", "P2"), "p2");
assert.equal(tone("priority", "P3"), "p3");
```

Also prove that changing a select updates visible text and `data-bug-create-tone`, applying defaults refreshes every mirror, and platform selection renders `iOS、PC` or `请选择平台`.

- [ ] **Step 3: Run the metadata tests and confirm RED**

Run:

```powershell
node --test --test-name-pattern="colored value tags|metadata tone|platform.*summary" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the wrappers, mirror nodes, and tone helpers do not exist.

- [ ] **Step 4: Wrap the four native selects without duplicating values**

For each of `type`, `is_reproducible`, `severity`, and `priority`, use this pattern:

```html
<span class="bug-create-value-picker" data-bug-create-value-picker="type">
  <span class="bug-create-value-tag" data-bug-create-value-tag aria-hidden="true"></span>
  <select id="bugCreateType" name="type" data-bug-create-tone-select required>
    <option value="功能">功能</option>
    <option value="界面">界面</option>
    <option value="性能">性能</option>
    <option value="安全">安全</option>
    <option value="兼容">兼容</option>
    <option value="数据">数据</option>
    <option value="SDK">SDK</option>
  </select>
</span>
```

Keep the existing IDs, names, options, selected values, and requirements. Add `class="bug-create-value-tag" data-bug-create-value-tag` to the existing platform summary span; do not replace the `details` picker.

- [ ] **Step 5: Implement one tone resolver and one presentation sync path**

Add one explicit data table and two small helpers:

```js
const bugCreateMetadataTones = Object.freeze({
  type: { 功能: "blue", 界面: "purple", 性能: "orange", 安全: "red", 兼容: "teal", 数据: "cyan", SDK: "indigo" },
  is_reproducible: { true: "red", false: "green" },
  severity: { blocker: "p0", critical: "red", major: "orange", minor: "green", suggestion: "blue" },
  priority: { P0: "p0", P1: "p1", P2: "p2", P3: "p3" },
});

function bugCreateMetadataTone(name, value) {
  return bugCreateMetadataTones[name]?.[String(value)] || "neutral";
}

function syncBugCreateValueTags(form = elements.bugForm) {
  if (!form) return;
  form.querySelectorAll("[data-bug-create-value-picker]").forEach(root => {
    const name = root.dataset.bugCreateValuePicker;
    const select = form.elements[name];
    const tag = root.querySelector("[data-bug-create-value-tag]");
    if (!select || !tag) return;
    tag.textContent = select.selectedOptions?.[0]?.textContent || "";
    tag.dataset.bugCreateTone = bugCreateMetadataTone(name, select.value);
  });
}
```

Extend `syncBugCreatePlatformPicker()` to assign `data-bug-create-tone="platform"` to its existing summary. Call `syncBugCreateValueTags()` after defaults/reset and on changes to the four tone selects.

- [ ] **Step 6: Add the native-overlay and tag CSS**

The native select stays focusable and clickable, but the tag is the visible value:

```css
body.ui-a-theme .bug-create-value-picker {
  position: relative; display: inline-flex; width: max-content; max-width: 100%;
  min-height: 30px; align-items: center; grid-column: 3; border-radius: 4px;
}
body.ui-a-theme .bug-create-value-picker > select {
  position: absolute; inset: 0; width: 100%; height: 100%; margin: 0;
  opacity: 0; cursor: pointer;
}
body.ui-a-theme .bug-create-value-picker:focus-within {
  outline: 2px solid #8fb3ff; outline-offset: 1px;
}
body.ui-a-theme .bug-create-value-tag {
  display: inline-flex; min-height: 24px; max-width: 100%; align-items: center;
  padding: 0 9px; border-radius: 4px; color: #41546d;
  font-size: 13px; font-weight: 500; line-height: 24px; white-space: nowrap;
}
```

Add tone selectors with exact colors. Priority must match the task center:

```css
[data-bug-create-tone="p0"] { color: #fff; background: #f04444; }
[data-bug-create-tone="p1"] { color: #17233a; background: #ff9c3d; }
[data-bug-create-tone="p2"] { color: #17233a; background: #ffe27a; }
[data-bug-create-tone="p3"] { color: #17233a; background: #6fd99a; }
```

Add these exact create-scoped non-priority tones:

```css
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="neutral"] { color: #52657c; background: #eef2f6; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="blue"] { color: #2356a8; background: #e8f1ff; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="purple"] { color: #6842a7; background: #f0e8ff; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="orange"] { color: #9a5212; background: #fff0dc; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="red"] { color: #b83b32; background: #ffe8e6; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="green"] { color: #23774a; background: #e4f7eb; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="teal"] { color: #1f716b; background: #e3f6f4; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="cyan"] { color: #17677a; background: #e4f7fb; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="indigo"] { color: #4059ad; background: #e9edff; }
body.ui-a-theme .defect-create-modal-box [data-bug-create-tone="platform"] { color: #5549a8; background: #ecebff; }
```

- [ ] **Step 7: Run focused, UI, and submission regressions**

Run:

```powershell
node --check frontend/app.js
node --test --test-name-pattern="colored value tags|metadata tone|platform.*summary|defect create defaults|defect create validation|defect create form" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all focused and full UI tests pass; create validation and submission still read the original form controls.

### Task 4: Cache contract, complete regression, and visual verification

**Files:**
- Modify: `frontend/index.html:8-12,3025`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs` cache-contract expectations
- Verify: all frontend tests and live new-defect modal

- [ ] **Step 1: Add the new cache token to the test contract first**

Change all expected local frontend asset tokens to:

```text
20260820-bug-create-metadata-polish-v1
```

Keep the exact local stylesheet list, `/app.js` entry, and exact import pathname set:

```js
[
  "/global-date-panel.js",
  "/date-reminder-toasts.js",
  "/bug-rich-text.js",
]
```

Add negative assertions preventing the previous toolbar token from remaining in `index.html` or `app.js`.

- [ ] **Step 2: Run the cache test and confirm RED**

Run:

```powershell
node --test --test-name-pattern="cache contract" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because production references still use `20260820-bug-toolbar-final-polish-v1`.

- [ ] **Step 3: Update every local production asset reference**

Replace the previous token in all five local stylesheet links, the `/app.js` entry, and all three local ES module imports. Do not change the independent Task Center schema version constant.

- [ ] **Step 4: Run fresh syntax and complete automated verification**

Run:

```powershell
node --check frontend/app.js
node --check frontend/bug-rich-text.js
node --test frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/*.test.mjs
git diff --check
git diff --cached --exit-code
```

Expected: both syntax checks pass, every suite reports zero failures, diff check exits `0` except known line-ending warnings, and the staged diff is empty.

- [ ] **Step 5: Audit exact production contracts**

Run:

```powershell
rg -n "20260820-bug-toolbar-final-polish-v1" frontend/index.html frontend/app.js
rg -n "20260820-bug-create-metadata-polish-v1" frontend/index.html frontend/app.js
rg -n "指派给" frontend/index.html
rg -n "data-bug-create-assignee|data-bug-create-value-tag|data-bug-create-tone" frontend/index.html frontend/app.js frontend/styles-ui-system.css
```

Expected: old token has no production matches; new token covers six HTML resources and three imports; the create-modal label no longer says “指派给”; owner and tag contracts are present.

- [ ] **Step 6: Perform HTTP and browser verification**

Start the existing local stack only if port `8080` is not already listening. Verify these paths return `200` and contain the new token/current source:

```text
/
/app.js
/bug-rich-text.js
/styles-ui-system.css
```

In the new-defect modal verify:

1. Title and toolbar are separated by about `8px`, not stretched vertically.
2. Title has one underline and no surrounding box; focus only changes the underline.
3. The label reads “负责人”; the trigger and options show avatar plus name.
4. Owner keyboard navigation, selection, Escape, and outside close work.
5. Type, reproducibility, platform, severity, and priority show colored value tags only.
6. Project switching and form reset refresh every visible value.
7. Rich-text toolbar and create submission still work.

Capture one screenshot if the in-app browser is available. If the browser backend or authentication is unavailable, report the exact blocker without reading credentials or storage and retain the automated/HTTP evidence.

- [ ] **Step 7: Final read-only reviews**

Run a specification review against `docs/superpowers/specs/2026-08-20-bug-create-modal-metadata-polish-design.md`, then a quality review focused on owner-picker accessibility/lifecycle, single-source form data, CSS scope/cascade, and test authenticity. Resolve every Critical or Important finding with a fresh RED/GREEN cycle before completion.
