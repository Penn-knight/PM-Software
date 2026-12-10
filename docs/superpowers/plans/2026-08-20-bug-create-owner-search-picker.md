# New-Defect Owner Search Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reproduce the approved single-owner search popup in the new-defect modal with a search field, avatar/name rows, selected background, and blue checkmark.

**Architecture:** Keep the hidden `assignee_id` select as the only submitted source and retain the existing delegated owner-picker lifecycle. Restructure only the create-side popup into a search input plus a nested listbox, add pure client-side filtering and visible-option keyboard navigation, then apply create-scoped reference styling and a unified cache token.

**Tech Stack:** HTML, CSS, vanilla JavaScript, Node.js built-in test runner, existing source-extraction and exact-selector UI test helpers.

---

### Task 1: Add the Search-Popup DOM Contract

**Files:**
- Modify: `frontend/index.html:2507-2517`
- Test: `frontend/tests/ui-design-system.test.mjs:24750-24810`

- [ ] **Step 1: Write the failing DOM contract test**

Extend `defect create assignee field keeps one hidden source control behind an accessible owner picker` to require:

```js
assert.match(field, /data-bug-create-assignee-trigger[^>]*aria-controls="bugCreateAssigneePopover"/);
assert.match(field, /<div\b(?=[^>]*id="bugCreateAssigneePopover")(?=[^>]*data-bug-create-assignee-options)[^>]*hidden>/);
assert.match(field, /<input\b(?=[^>]*id="bugCreateAssigneeSearch")(?=[^>]*type="search")(?=[^>]*data-bug-create-assignee-search)(?=[^>]*placeholder="添加负责人")(?=[^>]*aria-controls="bugCreateAssigneeList")[^>]*>/);
assert.match(field, /<div\b(?=[^>]*id="bugCreateAssigneeList")(?=[^>]*data-bug-create-assignee-list)(?=[^>]*role="listbox")(?=[^>]*aria-label="负责人列表")[^>]*>/);
assert.match(field, /data-bug-create-assignee-empty[^>]*hidden[^>]*>\s*未找到负责人\s*</);
assert.doesNotMatch(field, /任一负责人完成即可|data-bug-create-assignee-completion-rule/);
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="defect create assignee field keeps" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the trigger has no `aria-controls`, and the search/list/empty-state elements do not exist.

- [ ] **Step 3: Implement the minimal accessible structure**

Replace only the current empty options container with this nested popup and add `aria-controls` to the existing trigger:

```html
<button type="button" class="bug-create-assignee-trigger" data-bug-create-assignee-trigger aria-haspopup="listbox" aria-expanded="false" aria-controls="bugCreateAssigneePopover" aria-labelledby="bugCreateAssigneeLabel bugCreateAssigneeValue">
  <span id="bugCreateAssigneeValue" class="bug-create-assignee-value" data-bug-create-assignee-value>未分配</span>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
</button>
<div id="bugCreateAssigneePopover" class="bug-create-assignee-options" data-bug-create-assignee-options hidden>
  <label class="sr-only" for="bugCreateAssigneeSearch">添加负责人</label>
  <input id="bugCreateAssigneeSearch" class="bug-create-assignee-search" type="search" data-bug-create-assignee-search placeholder="添加负责人" autocomplete="off" aria-controls="bugCreateAssigneeList" />
  <div id="bugCreateAssigneeList" class="bug-create-assignee-list" data-bug-create-assignee-list role="listbox" aria-label="负责人列表"></div>
  <p class="bug-create-assignee-empty" data-bug-create-assignee-empty hidden>未找到负责人</p>
</div>
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run the Step 2 command. Expected: PASS.

- [ ] **Step 5: Review without staging shared files**

Run:

```powershell
git diff --check -- frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Expected: exit `0`; do not stage or commit the shared dirty business files.

---

### Task 2: Render, Filter, and Navigate Visible Owners

**Files:**
- Modify: `frontend/app.js:3059-3175`
- Modify: `frontend/app.js:5583-5595`
- Test: `frontend/tests/ui-design-system.test.mjs:24780-25080`

- [ ] **Step 1: Write failing rendering and filtering tests**

Update the owner renderer harness so `[data-bug-create-assignee-list]` receives option HTML while the popup structure remains intact. Require each option to contain escaped `data-search-text`, avatar/name markup, and a decorative check:

```js
assert.match(list.innerHTML, /data-user-id="8"[^>]*data-search-text="鲍勃 bob"[^>]*aria-selected="true"/);
assert.match(list.innerHTML, /bug-create-assignee-check[^>]*aria-hidden="true"/);
assert.equal(options.innerHTML, "preserved", "sync must not replace the search popup shell");
```

Add a direct test for the wished-for function:

```js
const filterBody = extractFunctionBody(appJs, /function\s+filterBugCreateAssigneeOptions\s*\(\s*form\s*,\s*query\s*\)\s*\{/);
assert.notEqual(filterBody, "");
// Build three option fakes: unassigned, Alice/alice, 鲍勃/bob.
// Assert trimmed case-insensitive display-name and username queries hide nonmatches,
// return the visible count, update the empty state, and leave source.value unchanged.
```

- [ ] **Step 2: Run the renderer/filter tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="owner renderer|owner search filters" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because list rendering, search metadata, check markup, and `filterBugCreateAssigneeOptions` are missing.

- [ ] **Step 3: Add search text, nested-list rendering, and filtering**

Add a pure normalized search helper:

```js
function bugCreateAssigneeSearchText(user) {
  if (!user) return "未分配";
  return [user.display_name, user.username]
    .map(value => String(value || "").trim().toLocaleLowerCase())
    .filter(Boolean)
    .join(" ");
}
```

In `syncBugCreateAssigneePicker`, query both the popup and `[data-bug-create-assignee-list]`, render options into the list, and include:

```js
data-search-text="${escapeAttribute(bugCreateAssigneeSearchText(user))}"
```

Append this decorative mark inside every option and let CSS reveal it only for the selected row:

```html
<svg class="bug-create-assignee-check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8 3 3 6-6"/></svg>
```

Add filtering that only mutates option visibility, roving tabindex, and the empty-state paragraph:

```js
function filterBugCreateAssigneeOptions(form, query) {
  const options = [...(form?.querySelectorAll?.("[data-bug-create-assignee-option]") || [])];
  const empty = form?.querySelector?.("[data-bug-create-assignee-empty]");
  const normalized = String(query || "").trim().toLocaleLowerCase();
  const visible = options.filter(option => {
    const matches = !normalized || String(option.dataset.searchText || "").includes(normalized);
    option.hidden = !matches;
    return matches;
  });
  const focusable = visible.find(option => option.getAttribute("aria-selected") === "true") || visible[0] || null;
  options.forEach(option => option.setAttribute("tabindex", option === focusable ? "0" : "-1"));
  if (empty) empty.hidden = visible.length > 0;
  return visible.length;
}
```

- [ ] **Step 4: Write failing open/input/keyboard lifecycle tests**

Extend the existing delegated keyboard test and add an input-handler test to require:

```js
// Opening clears the previous query, calls filter with "", and focuses search.
// Search ArrowDown focuses the first visible option; ArrowUp focuses the last.
// Option navigation excludes option.hidden === true.
// Search Escape closes and restores trigger focus.
// Input delegates once through handleBugCreateAssigneePickerInput(event, form).
// Choosing a visible option still dispatches exactly one bubbling change.
```

Run the focused tests and expect failure because open still focuses the selected option and no search input handler exists.

- [ ] **Step 5: Implement the minimal search lifecycle**

Update `setBugCreateAssigneePickerOpen` so opening clears the search, calls the filter, and focuses the search input. Update `moveBugCreateAssigneePickerFocus` to use only options where `!option.hidden`. Recognize the search target in `handleBugCreateAssigneePickerKeydown`; route `ArrowDown`/`ArrowUp` into visible options and preserve Escape behavior.

Add this delegated input path:

```js
function handleBugCreateAssigneePickerInput(event, form = elements.bugForm) {
  const search = event.target.closest?.("[data-bug-create-assignee-search]");
  if (!search || !form?.contains?.(search)) return false;
  filterBugCreateAssigneeOptions(form, search.value);
  return true;
}
```

Replace the current one-line form input listener with:

```js
on(elements.bugForm, "input", event => {
  clearBugFieldErrorForTarget(elements.bugForm, event.target);
  handleBugCreateAssigneePickerInput(event);
});
```

- [ ] **Step 6: Run owner behavior tests and verify GREEN**

Run:

```powershell
node --check frontend/app.js
node --test --test-name-pattern="defect create owner" frontend/tests/ui-design-system.test.mjs
```

Expected: syntax exit `0`; every owner test passes, including filtering, keyboard, selection, external close, reset, validation focus, and lifecycle tests.

- [ ] **Step 7: Review without staging shared files**

Run `git diff --check -- frontend/app.js frontend/tests/ui-design-system.test.mjs`. Expected: exit `0`; do not stage or commit.

---

### Task 3: Match the Reference Popup Styling

**Files:**
- Modify: `frontend/styles-ui-system.css:7463-7500`
- Test: `frontend/tests/ui-design-system.test.mjs:25050-25100`

- [ ] **Step 1: Replace the old CSS assertions with failing final-cascade contracts**

Require the exact create-scoped selectors to resolve to:

```js
// .bug-create-assignee-options: width 320px, max-width calc(100vw - 32px), padding 5px,
// overflow hidden, white background, 8px radius, border, shadow.
// .bug-create-assignee-search: box-sizing border-box, width 100%, height 38px,
// padding 0 12px, 1px border, 8px radius, 14px font.
// .bug-create-assignee-search:focus: #246bfd border and visible outline/box-shadow.
// .bug-create-assignee-list: max-height 208px, overflow-y auto, margin-top 6px.
// selected option: #eef1f5 background.
// .bug-create-assignee-check: margin-left auto, 16px square, #1677ff stroke;
// default visibility hidden and selected visibility visible.
// empty state: centered muted 13px text.
```

Also retain the existing create-only and mobile grid assertions and assert there is no completion-rule selector.

- [ ] **Step 2: Run the focused CSS test and verify RED**

Run:

```powershell
node --test --test-name-pattern="owner picker uses create-scoped" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the popup is still `240px` and the search/list/check rules are absent.

- [ ] **Step 3: Implement the create-scoped styles**

Update only `.defect-create-modal-box .bug-create-assignee-*` rules. Move scrolling from the popup to `.bug-create-assignee-list`, set popup width to `320px` with viewport maximum, style the search input and focus state, change selected background to `#eef1f5`, and add check/empty rules described in Step 1. Preserve the existing `24px` avatar and visible option focus treatment.

- [ ] **Step 4: Run focused and complete UI tests**

Run:

```powershell
node --test --test-name-pattern="defect create owner|defect create assignee field keeps" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all selected and all UI tests pass; diff-check exits `0`.

---

### Task 4: Version Every Local Frontend Entry and Verify the Complete Feature

**Files:**
- Modify: `frontend/index.html:8-12,3050`
- Modify: `frontend/app.js:1-3`
- Modify: `frontend/tests/ui-design-system.test.mjs` cache-token expectations

- [ ] **Step 1: Update the unified cache contract first and verify RED**

Change the final unified cache contract to:

```js
const token = "20260820-bug-create-owner-search-picker-v1";
const legacyToken = "20260820-bug-create-attachment-entry-v1";
```

Keep its exact resource-order and module-import assertions, then run:

```powershell
node --test --test-name-pattern="versions every local entry" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because production HTML and imports still use the attachment-entry token.

- [ ] **Step 2: Update production tokens and historical test expectations**

Using `apply_patch`, replace the active local resource tokens in the five CSS links, `/app.js`, and the three local `app.js` imports with `20260820-bug-create-owner-search-picker-v1`. Migrate existing positive cache expectations in the UI test to the new token; retain exactly one negative assertion that rejects `20260820-bug-create-attachment-entry-v1` from production HTML and app JS.

- [ ] **Step 3: Run fresh syntax and full regression verification**

Run:

```powershell
node --check frontend/app.js
node --check frontend/bug-rich-text.js
node --test frontend/tests/ui-design-system.test.mjs
$testFiles = Get-ChildItem -LiteralPath 'frontend/tests' -Filter '*.test.mjs' | Sort-Object Name | ForEach-Object { $_.FullName }
node --test $testFiles
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff --cached --check
```

Expected: syntax checks exit `0`; all UI and frontend tests pass; both diff checks exit `0` aside from informational LF-to-CRLF notices.

- [ ] **Step 4: Perform final source and scope audit**

Run:

```powershell
rg -n "bug-create-assignee-(search|list|check|empty)|20260820-bug-create-owner-search-picker-v1|任一负责人完成即可" frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git status --short
```

Confirm search/list/check/empty appear only in the new-defect owner component and its tests, the completion-rule phrase appears only in negative tests/spec documentation, all nine local production resource references use the new token, and no shared business file is staged or committed.
