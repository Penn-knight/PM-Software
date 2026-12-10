# Task Center Created-Field Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Task Center users search and multi-select saved custom fields, attach them to the Task Center list, and persist their resulting columns, order, visibility, and widths per account.

**Architecture:** Keep custom-field records in per-account `localStorage` and dynamically register attached records in the existing mutable `taskFieldDefinitions` object before loading field configuration. Reuse the existing custom-field modal for the created-field picker and the existing configuration/table renderers for attached columns.

**Tech Stack:** Static HTML, browser JavaScript, CSS, localStorage, Node built-in test runner.

---

### Task 1: Add the created-field picker regression contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add a failing test for the interactive entry and created-field picker controls**

Add this test after the current custom-field modal test:

```js
test("task center can attach saved custom fields through the created-field picker", () => {
  assert.match(
    html,
    /<button\b(?=[^>]*\bid="taskFieldLibraryCreatedButton")(?=[^>]*\bclass="[^"]*\btask-field-library-created\b[^"]*")[^>]*>[^]*?选择已创建的字段/,
    "the field library must expose an interactive created-field picker entry",
  );
  assert.match(
    html,
    /id="taskCustomFieldCreatedSearch"[^>]*placeholder="搜索已创建的字段"/,
    "the created-field tab must expose the requested search input",
  );
  assert.match(
    html,
    /id="taskCustomFieldAttachButton"[^>]*disabled[^>]*>添加到清单/,
    "the created-field tab must reserve its disabled attach action",
  );
  assert.match(
    appJs,
    /task-center-custom-fields:\$\{state\.user\.id\}[\s\S]*?loadTaskCustomFields\(\)[\s\S]*?registerAttachedTaskCustomFields\(\)/,
    "saved custom fields must load before attached fields are registered",
  );
});
```

- [ ] **Step 2: Run the focused test and confirm it fails**

Run:

```powershell
node --test --test-name-pattern="task center can attach saved custom fields" frontend/tests/ui-design-system.test.mjs
```

Expected: `FAIL` because `taskFieldLibraryCreatedButton`, the search input, attach action, and custom-field persistence helpers do not exist yet.

### Task 2: Add persistent custom-field state and dynamic field definitions

**Files:**
- Modify: `frontend/app.js:1448-1689`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Replace the transient created-field array with a per-account model**

Add a stable ID helper, storage key, normalization, saving and loading directly beside the existing `taskCustomFieldDraft` state:

```js
let taskCreatedFields = [];
const taskCustomFieldSelection = new Set();
let taskCustomFieldCreatedSearch = "";

function taskCustomFieldsStorageKey() {
  return state.user?.id ? `task-center-custom-fields:${state.user.id}` : "";
}

function taskCustomFieldKey(field) {
  return `custom:${field.id}`;
}

function normalizeTaskCustomField(field) {
  if (!field || typeof field.id !== "string" || !field.id || typeof field.title !== "string") return null;
  return {
    id: field.id,
    title: field.title.trim(),
    type: taskCustomFieldTypeLabels[field.type] ? field.type : "text",
    options: Array.isArray(field.options) ? field.options.filter((item) => typeof item === "string") : [],
    taskCenterAttached: Boolean(field.taskCenterAttached),
  };
}
```

Implement `saveTaskCustomFields()` with `localStorage.setItem`, `loadTaskCustomFields()` with malformed-data fallback to `[]`, and `createTaskCustomFieldId()` using `crypto.randomUUID?.()` with a timestamp fallback.

Define the icon helper used by the picker rows in the same state section. It must return the existing inline SVG treatment for each supported type and use text as the safe fallback:

```js
function taskCustomFieldTypeIconMarkup(type) {
  const icons = {
    "single-select": '<svg class="task-custom-field-created-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="m5.5 8 1.7 1.7L10.8 6"/></svg>',
    "multi-select": '<svg class="task-custom-field-created-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 4h8M5 8h8M5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01"/></svg>',
    person: '<svg class="task-custom-field-created-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5" r="2.5"/><path d="M3.5 14c.7-2.7 2.2-4 4.5-4s3.8 1.3 4.5 4"/></svg>',
    number: '<svg class="task-custom-field-created-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2 3.5 14M12.5 2 11 14M2 6h12M1.5 10h12"/></svg>',
    date: '<svg class="task-custom-field-created-icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1"/><path d="M5 2v3M11 2v3M2.5 7h11"/></svg>',
    text: '<svg class="task-custom-field-created-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13 7 3h2l4 10M5 9h6"/></svg>',
  };
  return icons[type] || icons.text;
}
```

- [ ] **Step 2: Register only attached custom fields before configuration is read**

Add these helpers after `taskFieldDefinitions`:

```js
function unregisterTaskCustomFieldDefinitions() {
  Object.keys(taskFieldDefinitions)
    .filter((key) => key.startsWith("custom:"))
    .forEach((key) => delete taskFieldDefinitions[key]);
}

function registerAttachedTaskCustomFields() {
  unregisterTaskCustomFieldDefinitions();
  taskCreatedFields
    .filter((field) => field.taskCenterAttached)
    .forEach((field) => {
      const key = taskCustomFieldKey(field);
      taskFieldDefinitions[key] = {
        label: field.title,
        value: (task) => task?.custom_fields?.[field.id] ?? "-",
      };
    });
}
```

Call `loadTaskCustomFields()` and `registerAttachedTaskCustomFields()` immediately before every existing `loadTaskFieldConfiguration()` call that follows a login/session restoration. This guarantees `normalizeTaskFieldOrder`, field visibility, and column-width loading can recognize saved custom keys.

- [ ] **Step 3: Persist a newly created field**

Replace the existing creation action with:

```js
taskCreatedFields.push({
  id: createTaskCustomFieldId(),
  title,
  type: taskCustomFieldDraft.type,
  options: [...taskCustomFieldDraft.options],
  taskCenterAttached: false,
});
saveTaskCustomFields();
taskCustomFieldActiveTab = "created";
taskCustomFieldSelection.clear();
renderTaskCustomFieldModal();
```

- [ ] **Step 4: Run the focused test and confirm it now reaches the missing markup assertion**

Run:

```powershell
node --test --test-name-pattern="task center can attach saved custom fields" frontend/tests/ui-design-system.test.mjs
```

Expected: the persistence helper assertion passes; the markup assertions still fail until Task 3.

### Task 3: Build the created-field picker modal interaction

**Files:**
- Modify: `frontend/index.html:1072-1079`
- Modify: `frontend/index.html:2463-2500`
- Modify: `frontend/app.js:351-370, 1490-1541, 2120-2191`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Make the library footer entry a real button**

Replace the footer `div` with an accessible button:

```html
<button id="taskFieldLibraryCreatedButton" class="task-field-library-created" type="button">
  <svg class="task-field-library-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="2.5" y="3" width="7.5" height="7.5" rx="1"/><path d="M6 6h7.5v7.5H6z"/></svg>
  <span>选择已创建的字段</span>
</button>
```

- [ ] **Step 2: Add the created-field search and separate modal actions**

Inside `taskCustomFieldCreatedPanel`, add:

```html
<label class="sr-only" for="taskCustomFieldCreatedSearch">搜索已创建的字段</label>
<input id="taskCustomFieldCreatedSearch" class="task-custom-field-created-search" type="search" placeholder="搜索已创建的字段" autocomplete="off" />
```

Keep the existing cancel and create buttons, then add this initially hidden control in the footer:

```html
<button id="taskCustomFieldAttachButton" class="modal-btn-save" type="button" disabled hidden>添加到清单</button>
```

Register all three new elements in the `elements` map.

- [ ] **Step 3: Render searchable, selectable created-field rows**

Replace the text-only `renderTaskCustomFieldCreatedList()` output with a filtered row button. Each row must show its type icon, title, `N 个清单` count, right arrow, selected state and `aria-pressed`:

```js
const visibleFields = taskCreatedFields.filter((field) =>
  field.title.toLocaleLowerCase().includes(taskCustomFieldCreatedSearch.toLocaleLowerCase()),
);
for (const field of visibleFields) {
  const fieldKey = taskCustomFieldKey(field);
  const attachedCount = field.taskCenterAttached ? 1 : 0;
  const item = document.createElement("li");
  item.innerHTML = `<button type="button" class="task-custom-field-created-item" data-task-custom-field-id="${escapeHTML(field.id)}" aria-pressed="${taskCustomFieldSelection.has(field.id)}">${taskCustomFieldTypeIconMarkup(field.type)}<span>${escapeHTML(field.title)}</span><span class="task-custom-field-created-count">${attachedCount} 个清单</span><span aria-hidden="true">›</span></button>`;
  elements.taskCustomFieldCreatedList.append(item);
}
```

On the created tab, hide `taskCustomFieldCreateButton`, show `taskCustomFieldAttachButton`, and disable it unless the selection contains at least one unattached field. On the new tab, do the inverse. Ensure the empty state distinguishes “暂无已创建字段” and “未找到已创建字段”.

- [ ] **Step 4: Add explicit open, search, selection, and attach handlers**

Change the open helper to accept the intended modal tab without treating it as a field type:

```js
function openTaskCustomFieldModal(fieldType, trigger, initialTab = "new") {
  const nextType = taskCustomFieldTypeLabels[fieldType] ? fieldType : "single-select";
  taskCustomFieldActiveTab = initialTab === "created" ? "created" : "new";
  taskCustomFieldSelection.clear();
  taskCustomFieldCreatedSearch = "";
  // retain the existing draft reset, menu close, render, modal show, and focus behavior
}
```

Implement the handlers with this behavior:

```js
on(elements.taskFieldLibraryCreatedButton, "click", (event) => {
  event.preventDefault();
  event.stopPropagation();
  openTaskCustomFieldModal(null, event.currentTarget, "created");
});

on(elements.taskCustomFieldCreatedSearch, "input", (event) => {
  taskCustomFieldCreatedSearch = event.currentTarget.value;
  renderTaskCustomFieldModal();
});

on(elements.taskCustomFieldCreatedList, "click", (event) => {
  const button = event.target.closest("button[data-task-custom-field-id]");
  if (!button) return;
  const id = button.dataset.taskCustomFieldId;
  if (taskCustomFieldSelection.has(id)) taskCustomFieldSelection.delete(id);
  else taskCustomFieldSelection.add(id);
  renderTaskCustomFieldModal();
});
```

The attach handler filters selected records to only those not already attached, marks them attached, registers definitions, appends missing keys to `taskFieldOrder`, adds their keys to `taskFieldVisibility`, saves both custom-field and field-configuration storage, rerenders configuration/tasks, and closes the modal.

- [ ] **Step 5: Run the focused test and confirm it passes**

Run:

```powershell
node --test --test-name-pattern="task center can attach saved custom fields" frontend/tests/ui-design-system.test.mjs
```

Expected: `PASS`.

### Task 4: Style the created-field picker to match the reference

**Files:**
- Modify: `frontend/styles-ui-system.css:3523-3600`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Preserve the field-library footer style when it becomes a button**

Extend `.task-field-library-created` with button-reset rules:

```css
body.ui-a-theme button.task-field-library-created {
  box-sizing: border-box;
  width: 100%;
  font: inherit;
  text-align: left;
  background: transparent;
  border-right: 0;
  border-bottom: 0;
  border-left: 0;
  cursor: pointer;
}
```

- [ ] **Step 2: Add compact search, list and selection visuals**

Add scoped selectors for `.task-custom-field-created-search`, `.task-custom-field-created-list`, `.task-custom-field-created-item`, `.task-custom-field-created-count`, and `.task-custom-field-created-item[aria-pressed="true"]`. Match the 600px modal, 32px input, 40px row rhythm, muted count/right arrow, and blue selected background from the confirmed preview. Keep styles limited to `.task-custom-field-*`.

- [ ] **Step 3: Run all design-system tests**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: all tests pass.

### Task 5: Verify persistence, table integration, and no regressions

**Files:**
- Modify if required by failed verification: `frontend/app.js`, `frontend/index.html`, `frontend/styles-ui-system.css`, `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/*.test.mjs`

- [ ] **Step 1: Manually verify the user flow in Task Center**

1. Open Task Center → 字段配置 → 添加自定义字段 → select a basic type.
2. Create a field, switch to 已创建字段, search its title, select it, and click 添加到清单.
3. Confirm it appears in the field configuration list and table header exactly once.
4. Drag it, hide it, resize it, refresh the browser, then log out and back in; confirm the custom field, order, visibility and width remain.

- [ ] **Step 2: Run the full static regression suite, syntax check, and diff check**

Run:

```powershell
node --test frontend/tests/*.test.mjs
node --check frontend/app.js
git diff --check
```

Expected: all tests pass, JavaScript syntax exits `0`, and `git diff --check` reports no whitespace errors.
