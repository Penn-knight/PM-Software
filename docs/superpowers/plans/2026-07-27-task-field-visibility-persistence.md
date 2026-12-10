# Task Center Field Visibility Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist each signed-in user's Task Center field visibility choices across browser refresh and re-login on the same browser.

**Architecture:** Keep the existing `taskFieldVisibility` set as the rendering source of truth. Add account-scoped `localStorage` helpers that reset to the approved default set before safely hydrating persisted field keys, then save after every eye-icon toggle. Restore state immediately after authentication and before task data renders; logging out resets in-memory state but preserves storage.

**Tech Stack:** Vanilla JavaScript, browser `localStorage`, Node.js built-in test runner.

---

### Task 1: Add a failing field-visibility persistence contract test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:1680-1730,1870-1890`

- [ ] **Step 1: Add a focused failing test after the existing field-visibility tests**

```js
test("task field visibility persists per account across refresh and login", () => {
  assert.match(
    appJs,
    /function\s+taskFieldVisibilityStorageKey\s*\(\s*\)[\s\S]*?state\.user\?\.id[\s\S]*?task-center-field-visibility/,
    "field visibility must use an account-scoped localStorage key",
  );
  assert.match(
    appJs,
    /function\s+loadTaskFieldVisibility\s*\(\s*\)[\s\S]*?taskFieldVisibility\.clear\(\)[\s\S]*?taskDefaultFieldVisibility[\s\S]*?localStorage\.getItem\(taskFieldVisibilityStorageKey\(\)\)/,
    "loading visibility must reset defaults before safely reading storage",
  );
  assert.match(
    appJs,
    /function\s+saveTaskFieldVisibility\s*\(\s*\)[\s\S]*?localStorage\.setItem\(taskFieldVisibilityStorageKey\(\),\s*JSON\.stringify/,
    "visibility changes must be stored for the current account",
  );
  assert.match(
    appJs,
    /data-task-field-visibility[\s\S]*?taskFieldVisibility\.(?:delete|add)[\s\S]*?saveTaskFieldVisibility\(\)[\s\S]*?renderTaskFieldConfiguration\(\)[\s\S]*?renderTasks\(state\.tasks\)/,
    "an eye toggle must save before rerendering the task table",
  );
});
```

- [ ] **Step 2: Require hydration after login and token refresh, and reset on logout**

```js
assert.match(
  appJs,
  /state\.user\s*=\s*result\.user\s*;[\s\S]*?localStorage\.setItem\(\s*["']user["'][\s\S]*?loadTaskFieldVisibility\(\)[\s\S]*?await\s+refreshAll\(\)/,
  "login must hydrate field visibility before rendering tasks",
);
assert.match(
  appJs,
  /state\.user\s*=\s*refreshed\.user\s*;[\s\S]*?localStorage\.setItem\(\s*["']user["'][\s\S]*?loadTaskFieldVisibility\(\)[\s\S]*?await\s+refreshAll\(\)/,
  "token refresh must hydrate field visibility before rendering tasks",
);
assert.match(
  appJs,
  /state\.user\s*=\s*null\s*;[\s\S]*?loadTaskFieldVisibility\(\)/,
  "logout must restore only in-memory defaults without deleting stored account settings",
);
```

- [ ] **Step 3: Run the focused test to verify RED**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "field visibility persists"`

Expected: FAIL because visibility storage helpers and hydration calls do not exist.

### Task 2: Implement account-scoped visibility hydration and saving

**Files:**
- Modify: `frontend/app.js:1540-1710,2108-2120,2430-2452,2454-2460,3390-3404`
- Modify: `frontend/index.html:8-10,2780-2782`

- [ ] **Step 1: Define default visibility separately from mutable state**

Replace the inline mutable default with the following near the task-field state declarations:

```js
const taskDefaultFieldVisibility = [
  "assignee",
  "start-at",
  "due-at",
  "subtask-progress",
  "task-list",
  "creator",
];
const taskFieldVisibility = new Set(taskDefaultFieldVisibility);
```

- [ ] **Step 2: Add storage helpers after `taskFieldDefinitions`**

```js
function taskFieldVisibilityStorageKey() {
  if (!state.user?.id) return "";
  return `task-center-field-visibility:${state.user.id}`;
}

function loadTaskFieldVisibility() {
  taskFieldVisibility.clear();
  taskDefaultFieldVisibility.forEach((key) => taskFieldVisibility.add(key));
  if (!state.user?.id) return;

  try {
    const stored = JSON.parse(localStorage.getItem(taskFieldVisibilityStorageKey()) || "null");
    if (!Array.isArray(stored)) return;
    const visibleKeys = [...new Set(stored)].filter(
      (key) => typeof key === "string" && Boolean(taskFieldDefinitions[key]),
    );
    if (stored.length && !visibleKeys.length) return;
    taskFieldVisibility.clear();
    visibleKeys.forEach((key) => taskFieldVisibility.add(key));
  } catch {
    // The defaults already loaded above are the safe fallback.
  }
}

function saveTaskFieldVisibility() {
  if (!state.user?.id) return;
  try {
    const visibleKeys = Object.keys(taskFieldDefinitions).filter((key) => taskFieldVisibility.has(key));
    localStorage.setItem(taskFieldVisibilityStorageKey(), JSON.stringify(visibleKeys));
  } catch {
    // Storage failure must not block the immediate UI update.
  }
}
```

- [ ] **Step 3: Save from the existing eye-icon handler**

Insert the save immediately after `taskFieldVisibility.add` / `taskFieldVisibility.delete` and before rerendering:

```js
  if (taskFieldVisibility.has(key)) {
    taskFieldVisibility.delete(key);
  } else {
    taskFieldVisibility.add(key);
  }
  saveTaskFieldVisibility();
  renderTaskFieldConfiguration();
  renderTasks(state.tasks);
```

- [ ] **Step 4: Restore at every authentication boundary**

After the existing `state.user` assignment and `localStorage.setItem("user", ...)`, add `loadTaskFieldVisibility()` in both the login handler and `init()` token-refresh handler, before `refreshAll()`. In the logout handler, call it after `state.user = null` so in-memory state returns to defaults without deleting any account entry.

```js
  state.user = result.user;
  localStorage.setItem("user", JSON.stringify(state.user));
  loadTaskFieldVisibility();
  loadTaskColumnWidths();
```

- [ ] **Step 5: Bump both frontend asset cache versions**

Update both references in `frontend/index.html` to the shared suffix `20260727-task-field-visibility-persistence`:

```html
<link rel="stylesheet" href="/styles-ui-system.css?v=20260727-task-field-visibility-persistence" />
<script src="/app.js?v=20260727-task-field-visibility-persistence"></script>
```

### Task 3: Verify persistence and regressions

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/index.html`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the focused persistence test**

Run: `node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "field visibility persists"`

Expected: PASS.

- [ ] **Step 2: Run the full frontend contract suite**

Run: `node --test frontend/tests/*.test.mjs`

Expected: all tests pass with zero failures.

- [ ] **Step 3: Check syntax and scoped whitespace**

Run:

```powershell
node --check frontend/app.js
git diff --check -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: JavaScript syntax check exits 0 and the scoped diff check reports no whitespace errors.

- [ ] **Step 4: Perform the browser acceptance check when the local service is running**

1. Sign in as one account and hide `负责人`.
2. Refresh the browser and verify that `负责人` remains hidden in the table and the eye icon remains closed.
3. Log out and log in with the same account; verify the same hidden state remains.
4. Log in as another account; verify it uses its own saved visibility state.
