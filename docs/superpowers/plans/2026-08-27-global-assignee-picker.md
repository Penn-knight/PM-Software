# Global Assignee Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the task and defect assignee controls in list, detail, create, and edit views with one searchable single-select global picker that saves existing records immediately, keeps the picker open after selection, and closes on outside click.

**Architecture:** Add a focused `global-assignee-picker.js` portal controller that owns rendering, filtering, keyboard behavior, positioning, busy state, and outside dismissal. `app.js` remains responsible for project-member lookup and task/defect persistence through callbacks, while static forms keep hidden native fields so current `FormData` submissions remain unchanged.

**Tech Stack:** Browser ES modules, plain JavaScript, HTML/CSS, Node.js built-in test runner, existing Go HTTP API.

---

## File map

- Create `frontend/global-assignee-picker.js`: generic picker state, normalization, filtering, rendering, positioning, keyboard navigation, selection lifecycle, and teardown.
- Create `frontend/tests/global-assignee-picker.test.mjs`: focused unit and source-contract tests for the generic module.
- Modify `frontend/app.js`: import and configure the controller, resolve project members, render assignee triggers, connect form drafts, and persist task/defect selections.
- Modify `frontend/index.html`: replace visible task/defect form selects with hidden fields plus global-picker triggers and update the asset cache token.
- Modify `frontend/styles-ui-system.css`: global picker and trigger presentation; remove superseded local task/defect picker rules.
- Modify `frontend/tests/ui-design-system.test.mjs`: integration contracts for all eight task/defect entry points and removal of legacy picker expectations.

No backend file should change: `/api/v1/tasks/{id}/assignee` and `/api/v1/bugs/{id}/assignee` already accept `{ assignee_id }`.

### Task 1: Pure assignee data model and filtering

**Files:**
- Create: `frontend/global-assignee-picker.js`
- Create: `frontend/tests/global-assignee-picker.test.mjs`

- [ ] **Step 1: Write failing normalization and search tests**

Create `frontend/tests/global-assignee-picker.test.mjs` with these initial tests:

```js
import assert from "node:assert/strict";
import test from "node:test";

import {
  filterGlobalAssigneeCandidates,
  normalizeGlobalAssigneeCandidates,
} from "../global-assignee-picker.js";

test("assignee candidates are active project members, unique, and mark guests external", () => {
  const users = [
    { id: 7, display_name: "惠光奇", username: "hui", status: "active", company_role: "member" },
    { id: 8, display_name: "唐硕林", username: "tang", status: "active", company_role: "guest" },
    { id: 9, display_name: "停用成员", username: "off", status: "disabled" },
  ];
  const members = [{ user_id: 7 }, { user_id: 8 }, { user_id: 8 }, { user_id: 9 }];

  assert.deepEqual(normalizeGlobalAssigneeCandidates(users, members), [
    { id: 7, name: "惠光奇", username: "hui", avatarURL: "", external: false },
    { id: 8, name: "唐硕林", username: "tang", avatarURL: "", external: true },
  ]);
});

test("assignee search matches display name and username case-insensitively", () => {
  const candidates = [
    { id: 7, name: "惠光奇", username: "HUI", avatarURL: "", external: false },
    { id: 8, name: "唐硕林", username: "tang", avatarURL: "", external: true },
  ];
  assert.deepEqual(filterGlobalAssigneeCandidates(candidates, "hui").map(item => item.id), [7]);
  assert.deepEqual(filterGlobalAssigneeCandidates(candidates, "唐硕").map(item => item.id), [8]);
  assert.deepEqual(filterGlobalAssigneeCandidates(candidates, "  ").map(item => item.id), [7, 8]);
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test frontend/tests/global-assignee-picker.test.mjs
```

Expected: FAIL because `frontend/global-assignee-picker.js` does not exist.

- [ ] **Step 3: Implement the pure helpers**

Create `frontend/global-assignee-picker.js` with these exported helpers before adding DOM behavior:

```js
export function normalizeGlobalAssigneeCandidates(users = [], members = []) {
  const memberIDs = new Set(members.map(member => Number(member?.user_id)).filter(id => id > 0));
  const seen = new Set();
  return users.flatMap(user => {
    const id = Number(user?.id);
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) return [];
    if (user?.status !== "active" || !memberIDs.has(id)) return [];
    seen.add(id);
    return [{
      id,
      name: String(user.display_name || user.username || "未命名用户"),
      username: String(user.username || ""),
      avatarURL: String(user.avatar_url || ""),
      external: user.company_role === "guest",
    }];
  });
}

export function filterGlobalAssigneeCandidates(candidates = [], query = "") {
  const keyword = String(query).trim().toLocaleLowerCase();
  if (!keyword) return [...candidates];
  return candidates.filter(candidate =>
    `${candidate.name} ${candidate.username}`.toLocaleLowerCase().includes(keyword));
}
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run `node --test frontend/tests/global-assignee-picker.test.mjs`.

Expected: 2 tests pass.

- [ ] **Step 5: Commit the pure model**

```powershell
git add frontend/global-assignee-picker.js frontend/tests/global-assignee-picker.test.mjs
git commit -m "feat: add global assignee candidate model"
```

### Task 2: Portal controller, accessibility, and presentation

**Files:**
- Modify: `frontend/global-assignee-picker.js`
- Modify: `frontend/tests/global-assignee-picker.test.mjs`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Add failing controller contract tests**

Append tests that read the module and stylesheet and lock the required lifecycle:

```js
import { readFileSync } from "node:fs";

const moduleSource = readFileSync(new URL("../global-assignee-picker.js", import.meta.url), "utf8");
const cssSource = readFileSync(new URL("../styles-ui-system.css", import.meta.url), "utf8");

test("global assignee controller owns one portal and asynchronous selection", () => {
  assert.match(moduleSource, /export function createGlobalAssigneePicker/);
  assert.match(moduleSource, /ownerDocument\.body\.append\(root\)/);
  assert.match(moduleSource, /await Promise\.resolve\(context\.onSelect\(nextID\)\)/);
  assert.match(moduleSource, /if \(saved === false\) return/);
  assert.match(moduleSource, /selectedID = nextID/);
  assert.doesNotMatch(moduleSource, /selectedID = nextID[\s\S]{0,120}close\(/);
});

test("global assignee controller supports outside close and keyboard navigation", () => {
  for (const token of ["pointerdown", "Escape", "ArrowDown", "ArrowUp", "Enter"]) {
    assert.match(moduleSource, new RegExp(token));
  }
  assert.match(moduleSource, /aria-selected/);
  assert.match(moduleSource, /aria-expanded/);
  assert.match(moduleSource, /restoreFocus/);
});

test("global assignee picker has the approved visual structure", () => {
  for (const selector of [
    ".global-assignee-picker", ".global-assignee-picker__search",
    ".global-assignee-picker__option", ".global-assignee-picker__external",
    ".global-assignee-picker__check", ".global-assignee-picker__footer",
  ]) assert.match(cssSource, new RegExp(selector.replaceAll(".", "\\.")));
});
```

- [ ] **Step 2: Run tests and verify RED**

Run `node --test frontend/tests/global-assignee-picker.test.mjs`.

Expected: the three new tests fail because the controller and styles are absent.

- [ ] **Step 3: Implement the controller API**

Add `createGlobalAssigneePicker` with this public contract and state transition. The implementation must create one body-level root, render “未分配” first, preserve the open state after a successful choice, and roll back automatically when `onSelect` returns `false` or rejects:

```js
export function createGlobalAssigneePicker({ ownerDocument = document, ownerWindow = window } = {}) {
  const root = ownerDocument.createElement("section");
  root.className = "global-assignee-picker";
  root.id = "globalAssigneePicker";
  root.hidden = true;
  root.innerHTML = `
    <input class="global-assignee-picker__search" type="search"
      placeholder="添加负责人" aria-label="搜索负责人" autocomplete="off" />
    <div class="global-assignee-picker__options" role="listbox" aria-label="负责人列表"></div>
    <p class="global-assignee-picker__empty" hidden>未找到负责人</p>
    <div class="global-assignee-picker__footer">任一负责人完成即可
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </div>`;
  ownerDocument.body.append(root);

  let context = null;
  let selectedID = 0;
  let busy = false;

  const open = next => {
    if (context?.trigger !== next.trigger) close();
    context = next;
    selectedID = Number(next.selectedID) || 0;
    root.hidden = false;
    next.trigger.setAttribute("aria-expanded", "true");
    next.trigger.setAttribute("aria-controls", root.id);
    render("");
    position();
    root.querySelector(".global-assignee-picker__search").focus();
  };

  const choose = async nextID => {
    if (!context || busy || nextID === selectedID) return true;
    busy = true;
    render(root.querySelector(".global-assignee-picker__search").value);
    try {
      const saved = await Promise.resolve(context.onSelect(nextID));
      if (saved === false) return false;
      selectedID = nextID;
      render(root.querySelector(".global-assignee-picker__search").value);
      return true;
    } catch (error) {
      context.onError?.(error);
      return false;
    } finally {
      busy = false;
      render(root.querySelector(".global-assignee-picker__search").value);
    }
  };

  const close = ({ restoreFocus = false } = {}) => {
    if (!context) return;
    const closing = context;
    root.hidden = true;
    root.querySelector(".global-assignee-picker__search").value = "";
    closing.trigger?.setAttribute("aria-expanded", "false");
    context = null;
    closing.onClose?.();
    if (restoreFocus) closing.trigger?.focus?.();
  };

  const optionRecords = query => filterGlobalAssigneeCandidates([
    ...(context?.allowUnassigned === false ? [] : [{ id: 0, name: "未分配", username: "", avatarURL: "", external: false }]),
    ...(context?.candidates || []),
  ], query);

  const render = query => {
    if (!context) return;
    const options = root.querySelector(".global-assignee-picker__options");
    const records = optionRecords(query);
    options.replaceChildren(...records.map(candidate => {
      const option = ownerDocument.createElement("button");
      option.type = "button";
      option.className = `global-assignee-picker__option${candidate.id === selectedID ? " is-selected" : ""}`;
      option.dataset.assigneeId = String(candidate.id);
      option.disabled = busy;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(candidate.id === selectedID));
      const avatar = ownerDocument.createElement(candidate.avatarURL ? "img" : "span");
      avatar.className = `global-assignee-picker__avatar${candidate.id ? "" : " is-unassigned"}`;
      if (candidate.avatarURL) avatar.src = candidate.avatarURL;
      else avatar.textContent = candidate.id ? candidate.name.slice(0, 1) : "—";
      const name = ownerDocument.createElement("span");
      name.className = "global-assignee-picker__name";
      name.textContent = candidate.name;
      option.append(avatar, name);
      if (candidate.external) {
        const badge = ownerDocument.createElement("span");
        badge.className = "global-assignee-picker__external";
        badge.textContent = "外部";
        option.append(badge);
      }
      const check = ownerDocument.createElement("span");
      check.className = "global-assignee-picker__check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = candidate.id === selectedID ? "✓" : "";
      option.append(check);
      return option;
    }));
    root.querySelector(".global-assignee-picker__empty").hidden = records.length > 0;
  };

  const position = () => {
    if (!context?.trigger?.isConnected) return close();
    const rect = context.trigger.getBoundingClientRect();
    const width = Math.min(330, ownerWindow.innerWidth - 16);
    root.style.width = `${width}px`;
    root.style.left = `${Math.max(8, Math.min(rect.left, ownerWindow.innerWidth - width - 8))}px`;
    const height = root.offsetHeight;
    root.style.top = `${rect.bottom + height + 8 <= ownerWindow.innerHeight
      ? rect.bottom + 4
      : Math.max(8, rect.top - height - 4)}px`;
  };

  const visibleOptions = () => [...root.querySelectorAll(".global-assignee-picker__option:not(:disabled)")];
  const moveFocus = direction => {
    const options = visibleOptions();
    const index = options.indexOf(ownerDocument.activeElement);
    options[(index + direction + options.length) % options.length]?.focus();
  };
  const onPointerDown = event => {
    if (!context || root.contains(event.target) || context.trigger?.contains(event.target)) return;
    close();
  };
  const onInput = event => {
    if (event.target.matches(".global-assignee-picker__search")) render(event.target.value);
  };
  const onClick = event => {
    const option = event.target.closest("[data-assignee-id]");
    if (option) void choose(Number(option.dataset.assigneeId) || 0);
  };
  const onKeyDown = event => {
    if (!context) return;
    if (event.key === "Escape") { event.preventDefault(); close({ restoreFocus: true }); }
    else if (event.key === "ArrowDown") { event.preventDefault(); moveFocus(1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); moveFocus(-1); }
    else if (event.key === "Enter" && event.target.matches("[data-assignee-id]")) {
      event.preventDefault();
      void choose(Number(event.target.dataset.assigneeId) || 0);
    }
  };
  const onViewportChange = () => { if (context) position(); };
  ownerDocument.addEventListener("pointerdown", onPointerDown, true);
  root.addEventListener("input", onInput);
  root.addEventListener("click", onClick);
  root.addEventListener("keydown", onKeyDown);
  ownerWindow.addEventListener("resize", onViewportChange);
  ownerWindow.addEventListener("scroll", onViewportChange, true);
  const destroy = () => {
    ownerDocument.removeEventListener("pointerdown", onPointerDown, true);
    ownerWindow.removeEventListener("resize", onViewportChange);
    ownerWindow.removeEventListener("scroll", onViewportChange, true);
    root.remove();
    context = null;
  };
  return { open, close, choose, destroy, isOpen: () => Boolean(context) };
}
```

- [ ] **Step 4: Add the shared CSS**

Add rules based on these exact dimensions and states:

```css
.global-assignee-picker {
  position: fixed;
  z-index: 1200;
  width: min(330px, calc(100vw - 16px));
  overflow: hidden;
  padding-top: 10px;
  background: #fff;
  border: 1px solid #d8e0e9;
  border-radius: 7px;
  box-shadow: 0 8px 24px rgba(35, 53, 75, .16);
}

.global-assignee-picker__search {
  width: calc(100% - 20px);
  min-height: 32px;
  margin: 0 10px 8px;
  padding: 4px 8px;
  border: 1px solid #246bfd;
  border-radius: 5px;
  outline: 0;
}

.global-assignee-picker__options { max-height: 244px; overflow-y: auto; padding: 0 6px 6px; }
.global-assignee-picker__option { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding: 6px 8px; border: 0; border-radius: 4px; background: transparent; }
.global-assignee-picker__option:hover,
.global-assignee-picker__option.is-selected { background: #eef1f4; }
.global-assignee-picker__external { color: #246bfd; background: #e8efff; border-radius: 3px; }
.global-assignee-picker__check { margin-left: auto; color: #246bfd; }
.global-assignee-picker__footer { min-height: 48px; padding: 0 16px; border-top: 1px solid #e2e7ed; }
```

- [ ] **Step 5: Run tests and commit**

Run `node --test frontend/tests/global-assignee-picker.test.mjs`; expect all tests to pass.

```powershell
git add frontend/global-assignee-picker.js frontend/styles-ui-system.css frontend/tests/global-assignee-picker.test.mjs
git commit -m "feat: build global assignee picker portal"
```

### Task 3: Shared app adapter and task/defect form fields

**Files:**
- Modify: `frontend/app.js:1-4, 3118-3270, 7661-7675, 7847-7905, 9175-9199`
- Modify: `frontend/index.html:1149-1154, 1395-1400, 2488-2524, 2626-2638`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add failing form-integration tests**

Add assertions that all four forms contain a hidden named source and a visible global trigger, and that the app imports/creates one controller:

```js
test("task and defect create/edit forms use the global assignee trigger", () => {
  for (const formID of ["taskForm", "taskEditForm", "bugForm", "bugEditForm"]) {
    const form = html.match(new RegExp(`<form[^>]*id="${formID}"[\\s\\S]*?<\\/form>`))?.[0] || "";
    assert.match(form, /name="assignee_id"[^>]*data-global-assignee-source[^>]*hidden/);
    assert.match(form, /data-global-assignee-trigger/);
  }
});

test("the app owns one global assignee picker and adapts project members", () => {
  assert.match(appJs, /import \{ createGlobalAssigneePicker, normalizeGlobalAssigneeCandidates \}/);
  assert.equal((appJs.match(/createGlobalAssigneePicker\(/g) || []).length, 1);
  assert.match(appJs, /function globalAssigneeCandidatesForProject/);
  assert.match(appJs, /function syncGlobalAssigneeFormTrigger/);
});
```

- [ ] **Step 2: Run the UI test and verify RED**

Run `node --test frontend/tests/ui-design-system.test.mjs`.

Expected: the new form and singleton assertions fail.

- [ ] **Step 3: Replace visible form selects with hidden sources and triggers**

Use this structure in each form, preserving the existing `name="assignee_id"` value used by `FormData`:

```html
<div class="global-assignee-field" data-global-assignee-field>
  <select name="assignee_id" data-global-assignee-source hidden aria-hidden="true" tabindex="-1"></select>
  <button type="button" class="global-assignee-trigger"
    data-global-assignee-trigger data-assignee-scope="task-create"
    aria-haspopup="listbox" aria-expanded="false">
    <span data-global-assignee-value>未分配</span>
  </button>
</div>
```

Use scopes `task-create`, `task-edit`, `bug-create`, and `bug-edit`. Remove the old bug-create-only popover markup while retaining its surrounding form row and field-error hooks.

- [ ] **Step 4: Add the app adapter and form callback behavior**

Import the module with the same cache token as other local modules, create exactly one controller, and add these responsibilities:

```js
import {
  createGlobalAssigneePicker,
  normalizeGlobalAssigneeCandidates,
} from "./global-assignee-picker.js?v=20260827-global-assignee-picker-v1";

const globalAssigneePicker = createGlobalAssigneePicker();

function globalAssigneeCandidatesForProject(projectID) {
  const id = Number(projectID || state.activeProjectId || 0);
  const members = (state.members || []).filter(member =>
    Number(member.project_id || id) === id);
  return normalizeGlobalAssigneeCandidates(state.users, members);
}

function globalAssigneeIdentityMarkup(user, emptyLabel = "未分配") {
  if (!user) return `<span class="global-assignee-trigger__avatar is-unassigned" aria-hidden="true">—</span><span class="global-assignee-trigger__name">${escapeHTML(emptyLabel)}</span>`;
  const avatar = user.avatarURL
    ? `<img class="global-assignee-trigger__avatar" src="${escapeAttribute(user.avatarURL)}" alt="" />`
    : `<span class="global-assignee-trigger__avatar" aria-hidden="true">${escapeHTML(memberInitial(user.name))}</span>`;
  return `${avatar}<span class="global-assignee-trigger__name">${escapeHTML(user.name)}</span>`;
}

function syncGlobalAssigneeFormTrigger(form) {
  const source = form?.querySelector("[data-global-assignee-source]");
  const trigger = form?.querySelector("[data-global-assignee-trigger]");
  const user = globalAssigneeCandidatesForProject(form.elements.project_id?.value)
    .find(item => item.id === (Number(source?.value) || 0));
  trigger.querySelector("[data-global-assignee-value]").innerHTML =
    globalAssigneeIdentityMarkup(user);
}

function globalAssigneeTriggerContext(trigger) {
  const scope = String(trigger.dataset.assigneeScope || "");
  const entityID = Number(trigger.dataset.assigneeEntityId) || 0;
  const projectID = Number(trigger.dataset.assigneeProjectId || state.activeProjectId) || 0;
  const form = trigger.closest("form");
  const source = form?.querySelector("[data-global-assignee-source]");
  const selectedID = source ? Number(source.value) || 0 : Number(trigger.dataset.assigneeId) || 0;
  const formScopes = new Set(["task-create", "task-edit", "bug-create", "bug-edit"]);
  return {
    trigger,
    selectedID,
    allowUnassigned: true,
    candidates: globalAssigneeCandidatesForProject(projectID),
    onSelect: formScopes.has(scope)
      ? nextID => {
          source.value = nextID ? String(nextID) : "";
          source.dispatchEvent(new Event("change", { bubbles: true }));
          syncGlobalAssigneeFormTrigger(form);
          return true;
        }
      : nextID => scope.startsWith("task-")
        ? saveGlobalTaskAssignee(entityID, nextID)
        : saveGlobalBugAssignee(entityID, nextID),
    onError: error => writeLog(error.message || "负责人保存失败", true),
  };
}

document.addEventListener("click", event => {
  const trigger = event.target.closest("[data-global-assignee-trigger]");
  if (!trigger) return;
  event.preventDefault();
  globalAssigneePicker.open(globalAssigneeTriggerContext(trigger));
});
```

Update task defaults, bug project changes, form resets, and edit-form initialization to call `syncGlobalAssigneeFormTrigger` after assigning the hidden value.

- [ ] **Step 5: Run tests and commit**

Run:

```powershell
node --test frontend/tests/global-assignee-picker.test.mjs frontend/tests/ui-design-system.test.mjs
```

Expected: both files pass, including existing defect-create project-change tests updated to target the global source/trigger contract.

```powershell
git add frontend/app.js frontend/index.html frontend/tests/ui-design-system.test.mjs
git commit -m "feat: connect assignee picker to task and defect forms"
```

### Task 4: Task list and task detail immediate persistence

**Files:**
- Modify: `frontend/app.js:2716-2725, 9615-9638, 10156-10315, 14939-14947, 15334-15470, 15942-16248, 17295-17556`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add failing task integration tests**

Add contracts for direct triggers and dedicated save behavior:

```js
test("task list and detail assignees open the global picker", () => {
  const rowBody = extractFunctionBody(appJs, /function\s+renderTaskRow\s*\(/);
  assert.match(rowBody, /data-assignee-scope="task-list"/);
  assert.match(rowBody, /data-assignee-entity-id=/);
  const detailBody = extractFunctionBody(appJs, /function\s+renderTaskDetailCompactRow\s*\(/);
  assert.match(appJs, /data-assignee-scope="task-detail"/);
  assert.doesNotMatch(appJs, /data-task-detail-assignee-option/);
});

test("task assignee save uses the dedicated endpoint and does not rerender while open", () => {
  const body = extractFunctionBody(appJs, /async\s+function\s+saveGlobalTaskAssignee\s*\(/);
  assert.match(body, /\/api\/v1\/tasks\/\$\{taskID\}\/assignee/);
  assert.match(body, /syncGlobalAssigneeEntityTriggers\("task", taskID, Number\(updated\.assignee_id\) \|\| 0\)/);
  assert.doesNotMatch(body, /renderTasks|renderTaskDetailDrawer|refreshTaskDetailDrawer/);
});
```

- [ ] **Step 2: Run the UI test and verify RED**

Run `node --test frontend/tests/ui-design-system.test.mjs`.

Expected: task trigger and dedicated-save assertions fail.

- [ ] **Step 3: Render task assignee values as global triggers**

Special-case the `assignee` table field before generic inline editors and render:

```js
<button type="button" class="global-assignee-trigger task-table-inline-editable"
  data-global-assignee-trigger data-assignee-scope="task-list"
  data-assignee-entity-type="task" data-assignee-entity-id="${task.id}"
  data-assignee-project-id="${task.project_id}"
  aria-haspopup="listbox" aria-expanded="false">
  <span data-global-assignee-value>${renderTaskTableAssignees(task)}</span>
</button>
```

Remove `assignee` from the native-select branch of `renderTaskTableInlineEditor`. In task detail, render the same trigger with scope `task-detail` and replace the local `renderTaskDetailCompactEditor(..., "assignee_id")` branch and its search/option handlers.

- [ ] **Step 4: Add immediate task save and in-place synchronization**

Implement:

```js
async function saveGlobalTaskAssignee(taskID, nextID) {
  const task = state.tasks.find(item => Number(item.id) === taskID)
    || (Number(state.taskDetail?.task?.id) === taskID ? state.taskDetail.task : null);
  if (!task) return false;
  const result = await api(`/api/v1/tasks/${taskID}/assignee`, {
    method: "PATCH",
    body: { assignee_id: Number(nextID) || 0 },
  });
  const updated = result?.task || { ...task, assignee_id: Number(nextID) || 0 };
  state.tasks = state.tasks.map(item => Number(item.id) === taskID ? { ...item, ...updated } : item);
  state.taskBoard = state.taskBoard.map(column => ({
    ...column,
    tasks: (column.tasks || []).map(item => Number(item.id) === taskID ? { ...item, ...updated } : item),
  }));
  if (Number(state.taskDetail?.task?.id) === taskID) state.taskDetail.task = { ...state.taskDetail.task, ...updated };
  saveTaskCenterBootstrapCache();
  syncGlobalAssigneeEntityTriggers("task", taskID, Number(updated.assignee_id) || 0);
  return true;
}
```

`syncGlobalAssigneeEntityTriggers` must update only matching trigger contents and data, never replace the trigger node. That preserves the body-level picker anchor and keeps it open after selection.

- [ ] **Step 5: Run tests and commit**

Run `node --test frontend/tests/global-assignee-picker.test.mjs frontend/tests/ui-design-system.test.mjs`; expect PASS.

```powershell
git add frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: edit task assignees with global picker"
```

### Task 5: Defect list and defect detail immediate persistence

**Files:**
- Modify: `frontend/app.js:11335-11433, 11612-11994, 13115-13325, 13961-14020`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add failing defect integration tests**

```js
test("defect list and detail assignees open the global picker", () => {
  const cellBody = extractFunctionBody(appJs, /function\s+renderBugFixedFieldCell\s*\(/);
  assert.match(cellBody, /data-assignee-scope="bug-list"/);
  assert.match(appJs, /data-assignee-scope="bug-detail"/);
  assert.doesNotMatch(appJs, /bug-detail-assignee-editor[\s\S]{0,200}<select/);
});

test("defect assignee save uses the dedicated endpoint and preserves the open anchor", () => {
  const body = extractFunctionBody(appJs, /async\s+function\s+saveGlobalBugAssignee\s*\(/);
  assert.match(body, /\/api\/v1\/bugs\/\$\{bugID\}\/assignee/);
  assert.match(body, /commitBugListWrite/);
  assert.match(body, /syncGlobalAssigneeEntityTriggers\("bug", bugID, Number\(updated\.assignee_id\) \|\| 0\)/);
  assert.doesNotMatch(body, /renderBugs|renderBugDetailDrawer/);
});
```

- [ ] **Step 2: Run the UI test and verify RED**

Run `node --test frontend/tests/ui-design-system.test.mjs`.

Expected: defect trigger and dedicated-save assertions fail.

- [ ] **Step 3: Render list/detail assignee triggers**

Keep creator read-only, but make the defect assignee branch return a global trigger:

```js
if (key === "creator") return cell(renderMember?.(row.creator) || "-", "bug-table-member-cell");
if (key === "assignee") {
  return cell(`<button type="button" class="global-assignee-trigger bug-table-assignee-trigger"
    data-global-assignee-trigger data-assignee-scope="bug-list"
    data-assignee-entity-type="bug" data-assignee-entity-id="${editableBugID}"
    data-assignee-project-id="${Number(bug.project_id) || 0}"
    aria-haspopup="listbox" aria-expanded="false">
    <span data-global-assignee-value>${renderMember?.(row.assignee) || "未分配"}</span>
  </button>`, "bug-table-member-cell");
}
```

For defect detail, render the same trigger with scope `bug-detail` directly in `renderBugDetailFieldValue`; do not enter `bugDetailEditingField` for `assignee_id`. Remove the local `<select>` assignee editor branch and its outside-close ownership special case.

- [ ] **Step 4: Add immediate defect save and in-place synchronization**

```js
async function saveGlobalBugAssignee(bugID, nextID) {
  const bug = state.bugs.find(item => Number(item.id) === bugID)
    || (Number(state.bugDetail?.bug?.id) === bugID ? state.bugDetail.bug : null);
  if (!bug) return false;
  const result = await api(`/api/v1/bugs/${bugID}/assignee`, {
    method: "PATCH",
    body: { assignee_id: Number(nextID) || 0 },
  });
  const updated = result?.bug || { ...bug, assignee_id: Number(nextID) || 0 };
  commitBugListWrite(state.bugs.map(item => Number(item.id) === bugID ? { ...item, ...updated } : item));
  if (Number(state.bugDetail?.bug?.id) === bugID) state.bugDetail.bug = { ...state.bugDetail.bug, ...updated };
  syncGlobalAssigneeEntityTriggers("bug", bugID, Number(updated.assignee_id) || 0);
  return true;
}
```

The shared delegated opener routes `task-list`/`task-detail` to `saveGlobalTaskAssignee`, `bug-list`/`bug-detail` to `saveGlobalBugAssignee`, and form scopes to hidden-field updates. `onError` calls `writeLog(error.message || "负责人保存失败", true)` so the controller retains the original selection.

- [ ] **Step 5: Run tests and commit**

Run `node --test frontend/tests/global-assignee-picker.test.mjs frontend/tests/ui-design-system.test.mjs`; expect PASS.

```powershell
git add frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: edit defect assignees with global picker"
```

### Task 6: Remove legacy picker code, update assets, and verify all entry points

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/index.html`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Verify: `frontend/tests/*.test.mjs`

- [ ] **Step 1: Add final negative contracts**

Update or add assertions that the old implementations are gone:

```js
test("legacy task and defect assignee pickers are removed", () => {
  for (const token of [
    "data-task-detail-assignee-search",
    "data-task-detail-assignee-option",
    "data-bug-create-assignee-options",
    "data-bug-create-assignee-search",
    "bug-detail-assignee-editor",
  ]) assert.doesNotMatch(appJs + html, new RegExp(token));
  assert.doesNotMatch(systemCss, /\.task-detail-assignee-picker-popover/);
  assert.doesNotMatch(systemCss, /\.bug-create-assignee-options/);
});
```

- [ ] **Step 2: Run focused tests and identify remaining legacy references**

Run:

```powershell
node --test frontend/tests/global-assignee-picker.test.mjs frontend/tests/ui-design-system.test.mjs
rg -n "task-detail-assignee-picker|bug-create-assignee-options|bug-detail-assignee-editor" frontend
```

Expected: tests fail and `rg` reports only legacy implementation/test references that still need deletion.

- [ ] **Step 3: Delete superseded functions, listeners, and styles**

Remove the create-defect-only picker open/filter/keyboard functions, task-detail assignee popover rendering/search handlers, defect-detail native assignee editor wrapper, and their CSS. Retain reusable candidate/identity logic only if it is still called by non-assignee features; otherwise use the new module helpers.

Update all local asset URLs in `frontend/index.html` and `frontend/app.js` from `20260826-defect-title-toolbar-more-v1` to one exact token:

```text
20260827-global-assignee-picker-v1
```

The import for `global-assignee-picker.js` must use the same token.

- [ ] **Step 4: Run the full automated verification**

Run:

```powershell
node --test frontend/tests/*.test.mjs
```

Expected: all frontend tests pass. If the pre-existing global-date-panel assertion still fails, record its exact failure and verify that no assignee-picker test failed; do not alter unrelated date behavior.

Run backend regression tests because existing assignment endpoints are exercised by the frontend:

```powershell
Set-Location backend
go test ./...
Set-Location ..
```

Expected: all Go packages pass.

- [ ] **Step 5: Perform browser acceptance checks**

Start the project using its documented local command, then verify these eight entry points:

1. Task list.
2. Task detail.
3. New task form.
4. Edit task form.
5. Defect list.
6. Defect detail.
7. New defect form.
8. Edit defect form.

For each entry: open the picker, search by display name and username, select an internal member, select an external member, select “未分配”, confirm the check changes while the picker remains open, and click outside to close. For existing records, reload the page and confirm persistence. Confirm the browser console has no new errors.

- [ ] **Step 6: Review the diff and commit the cleanup**

```powershell
git diff --check
git diff -- frontend/global-assignee-picker.js frontend/app.js frontend/index.html frontend/styles-ui-system.css frontend/tests/global-assignee-picker.test.mjs frontend/tests/ui-design-system.test.mjs
git status --short
git add frontend/global-assignee-picker.js frontend/app.js frontend/index.html frontend/styles-ui-system.css frontend/tests/global-assignee-picker.test.mjs frontend/tests/ui-design-system.test.mjs
git commit -m "test: verify global assignee picker integration"
```

Expected: only the planned files are included, whitespace checks pass, and the final commit succeeds.
