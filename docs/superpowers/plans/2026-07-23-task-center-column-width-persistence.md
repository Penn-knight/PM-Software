# Task Center Column Width Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist each signed-in user's Task Center column widths across browser refresh and re-login on the same browser.

**Architecture:** Keep the existing in-memory task title width and field-width map as the source used by rendering. Add small account-scoped `localStorage` helpers that validate persisted values, hydrate the in-memory values immediately after authentication, and write only after a real resize drag ends. No API or database changes are required.

**Tech Stack:** Vanilla JavaScript, browser `localStorage`, Node.js built-in test runner.

---

### Task 1: Add a failing persistence contract test

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:760-930,838,1096,1101,3269,3362`

- [ ] **Step 1: Write the failing test**

  Add a focused test after the existing task-column resize test. It must extract and assert the future persistence helpers and resize finish handler:

  ```js
  assert.match(appJs, /function\s+taskColumnWidthsStorageKey\s*\(\)[\s\S]*?state\.user\?\.id[\s\S]*?task-center-column-widths/);
  assert.match(appJs, /function\s+loadTaskColumnWidths\s*\(\)[\s\S]*?taskFieldColumnWidths\.clear\(\)[\s\S]*?localStorage\.getItem\(taskColumnWidthsStorageKey\(\)\)/);
  assert.match(appJs, /function\s+saveTaskColumnWidths\s*\(\)[\s\S]*?localStorage\.setItem\(taskColumnWidthsStorageKey\(\),\s*JSON\.stringify/);
  ```

  Require loading to validate known field keys and clamp widths with `taskColumnResizeMinWidth`; require `finishTaskColumnResize` to save only when `activeTaskColumnResize.isDragging` is true. Assert both login success and token-refresh success call `loadTaskColumnWidths()` after setting `state.user` and before `refreshAll()`.

- [ ] **Step 2: Update cache-version test expectations**

  Replace each current `20260722-task-sort-menu` assertion in the test file with `20260723-task-column-width-persistence`.

- [ ] **Step 3: Run the test to verify RED**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: the new persistence test fails because the storage-key and persistence helpers do not exist; cache-version checks also remain RED until the HTML asset references are updated.

### Task 2: Implement account-scoped width hydration and saving

**Files:**
- Modify: `frontend/app.js:1382-1389,2098-2113,3048-3064,5548-5578,5706-5716`
- Modify: `frontend/index.html:10,2732`

- [ ] **Step 1: Add account-scoped storage helpers next to column-width state**

  Define `taskColumnWidthsStorageKey()` to return `task-center-column-widths:${state.user?.id}` for a valid signed-in user. Define `loadTaskColumnWidths()` to reset `taskTitleColumnWidth` to `taskDefaultColumnWidth`, clear `taskFieldColumnWidths`, parse the saved JSON safely, restore only keys present in `taskFieldDefinitions`, and apply `Math.max(taskColumnResizeMinWidth, Math.round(value))` to every accepted width. Define `saveTaskColumnWidths()` to write:

  ```js
  {
    title: taskTitleColumnWidth,
    fields: Object.fromEntries(taskFieldColumnWidths),
  }
  ```

  Save only when `state.user?.id` is present; serialize only fields currently defined by `taskFieldDefinitions`.

- [ ] **Step 2: Hydrate after identity is established**

  In both the login submit handler and `init()` token-refresh success path, call `loadTaskColumnWidths()` immediately after assigning `state.user` and storing it in `localStorage`, before `refreshAll()` renders task data.

- [ ] **Step 3: Save on a real completed drag only**

  In `finishTaskColumnResize`, read `activeTaskColumnResize.isDragging` before clearing the active object. Call `saveTaskColumnWidths()` only if that value is true, after releasing the pointer and before setting `activeTaskColumnResize = null`.

- [ ] **Step 4: Bump client asset versions**

  Change both cache references in `frontend/index.html` to:

  ```html
  <link rel="stylesheet" href="/styles-ui-system.css?v=20260723-task-column-width-persistence" />
  <script src="/app.js?v=20260723-task-column-width-persistence"></script>
  ```

### Task 3: Verify persistence behaviour and source hygiene

**Files:**
- Verify: `frontend/index.html`
- Verify: `frontend/app.js`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the full UI contract test**

  Run:

  ```powershell
  node --test frontend/tests/ui-design-system.test.mjs
  ```

  Expected: all tests pass, including the account-scoped persistence, validation, hydration and save-on-drag assertions.

- [ ] **Step 2: Check JavaScript syntax**

  Run:

  ```powershell
  node --check frontend/app.js
  ```

  Expected: exit code 0 with no syntax output.

- [ ] **Step 3: Check whitespace changes**

  Run:

  ```powershell
  git diff --check -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
  ```

  Expected: no new whitespace errors. Preserve all unrelated working-tree files and do not stage or commit them.
