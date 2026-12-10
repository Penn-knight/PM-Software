# Global Date Panel and Task Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the screenshot-matching global date panel and replace task and subtask date entry points while preserving existing task edit-session and stale-response protections.

**Architecture:** A standalone `GlobalDatePanel` owns pure calendar state, draft validation, focus, outside-save, and Escape-cancel. `app.js` provides small adapters that load/save a `DateSetting` through the Plan 01 API; task-specific renderers only open the shared component.

**Tech Stack:** Plain browser JavaScript, HTML, CSS, Node `node:test`, existing frontend API/session helpers.

---

### Task 1: Implement pure calendar state and range validation

**Files:**
- Create: `frontend/global-date-panel.js`
- Create: `frontend/tests/global-date-panel.test.mjs`

- [ ] **Step 1: Write failing pure-state tests**

Import the module as ESM in Node and test: 42-cell month grid, Sunday-first weekdays, outside-month flags, selected date, leap year, optional endpoints, independent reminder, end-before-start, past reminder, and Shanghai-local serialization.

```js
test("global date draft rejects an end before its start", () => {
  const result = validateGlobalDateDraft({
    startDate: "2026-08-13", startTime: "09:00",
    endDate: "2026-08-12", endTime: "18:00", reminderAt: "",
  }, "2026-08-12T10:00:00+08:00");
  assert.equal(result.code, "date_range_invalid");
});
```

- [ ] **Step 2: Run RED**

Run: `node --test frontend/tests/global-date-panel.test.mjs`

Expected: module-not-found failure.

- [ ] **Step 3: Implement exports**

Export `buildCalendarGrid`, `createGlobalDateDraft`, `validateGlobalDateDraft`, `serializeGlobalDateDraft`, and `reduceGlobalDateDraft`. Keep them DOM-free. Treat time without its paired date as invalid; allow reminder without either endpoint.

- [ ] **Step 4: Run GREEN**

Run: `node --test frontend/tests/global-date-panel.test.mjs`

Expected: all pure-state tests pass.

### Task 2: Render the shared panel and exact global styles

**Files:**
- Modify: `frontend/global-date-panel.js`
- Create: `frontend/styles-global-date-panel.css`
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing DOM/CSS contract tests**

Assert one global root, month header, two navigation buttons, 7 weekday labels, 42 date buttons, start/end date and time controls, reminder control, inline error, and `全部清除`. Assert no `确定` button. Parse CSS for a 280px white panel, 7-column grid, blue selected circle, muted outside dates, separated reminder/footer rows, visible focus, and a fixed z-index above drawers.

- [ ] **Step 2: Run RED**

Run: `node --test --test-name-pattern='global date panel' frontend/tests/global-date-panel.test.mjs frontend/tests/ui-design-system.test.mjs`

Expected: missing renderer and stylesheet failures.

- [ ] **Step 3: Implement `GlobalDatePanel`**

Expose one browser singleton:

```js
export function createGlobalDatePanel({ root = document.body, now = () => new Date() } = {}) {
  return { open, close, isOpen, updateDraft };
}
```

`open({ anchor, value, mode, onSave })` creates one portal under `body`, positions it relative to the trigger, snapshots the initial value, and focuses selected date/today. `mode: "full"` renders all fields; `mode: "filter"` renders only the calendar range and clear action.

- [ ] **Step 4: Implement outside-save and Escape-cancel**

Use a capture-phase `pointerdown` listener. If the target is outside both panel and anchor, validate and await `onSave(serialized)`; only close after success. On failure retain draft and show error. Escape restores focus and closes without `onSave`. Guard async save ownership with an incrementing open token.

- [ ] **Step 5: Load assets in exact order**

Load `styles-global-date-panel.css` after the shared design-system stylesheet. Load `global-date-panel.js` before `app.js` as modules, or import it from `app.js`; choose one mechanism and assert exactly one load. Update both asset query tokens to `20260812-global-date-panel-task-v1`.

- [ ] **Step 6: Run GREEN**

Run: `node --test --test-name-pattern='global date panel' frontend/tests/global-date-panel.test.mjs frontend/tests/ui-design-system.test.mjs`

Expected: state, markup, CSS, outside-save, Escape, and asset tests pass.

### Task 3: Add the frontend date-settings API adapter

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing adapter tests**

Execute production function bodies with API stubs. Verify entity/field URL escaping, GET absent fallback, PUT payload, conflict/error propagation, and no local mutation before a successful response.

- [ ] **Step 2: Run RED**

Run: `node --test --test-name-pattern='date settings API adapter' frontend/tests/ui-design-system.test.mjs`

Expected: missing helper failure.

- [ ] **Step 3: Implement small helpers**

Add `loadDateSetting(entityType, entityID, fieldKey, legacyValue)` and `saveDateSetting(draft, expectedContext)`. Use existing `api()` and merge the response only when project, entity, and request token are still current.

- [ ] **Step 4: Run GREEN**

Run the focused adapter test and `node --check frontend/app.js`.

### Task 4: Integrate task table, quick-create, forms, and task detail

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing entry-point inventory tests**

Assert the following no longer render user-facing `input[type=date]`: task quick-create start/due, task table inline start/due/custom date, task create/edit forms, task detail due row. Assert every trigger carries `data-global-date-trigger`, entity identity, field key, and a readable label.

- [ ] **Step 2: Run RED**

Run: `node --test --test-name-pattern='task global date entry points' frontend/tests/ui-design-system.test.mjs`

Expected: current native date inputs are found.

- [ ] **Step 3: Replace task entry points**

Render compact native buttons with their current legacy date text. Centralize delegated click in `openTaskDatePanel(trigger)`. For unsaved quick-create/form rows use an in-memory temporary draft and include serialized date settings in the create/update request. For saved tasks call Plan 01 API.

- [ ] **Step 4: Preserve task edit lifecycles**

Before opening, commit any foreign task editor through `openTaskDetailEditorAfterCommit`. Once the panel is open, capture task ID, project revision, date request token, and anchor ownership. Outside-save must not close or render over a newer editor/project; failure keeps the panel open.

- [ ] **Step 5: Run GREEN**

Run focused task entry tests plus all task table/detail session tests.

### Task 5: Integrate existing and newly created subtasks

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing subtask tests**

Execute the real renderer and click handler. Verify clicking the saved due-time button opens `GlobalDatePanel` directly, never renders the old intermediate picker, and sends `task/<subtaskID>/due_date`. Verify new-subtask draft uses the same component but remains local until create.

- [ ] **Step 2: Run RED**

Run: `node --test --test-name-pattern='subtask global date panel' frontend/tests/ui-design-system.test.mjs`

Expected: old `task-detail-subtask-date-picker` behavior fails the test.

- [ ] **Step 3: Replace both subtask picker branches**

Remove the due-date intermediate panel and its native input/change handlers. Keep assignee panels unchanged. Route saved subtask selection to `saveTaskDetailSubtaskFieldSelection` through the API response and new-subtask selection to `taskDetailSubtaskDraft`.

- [ ] **Step 4: Test stale and failure paths**

Use deferred saves to prove an old panel cannot end a new field/title session, cannot update another subtask, and leaves its draft visible after server rejection.

- [ ] **Step 5: Run GREEN**

Run all subtask/date/session focused tests.

### Task 6: Frontend regression and browser acceptance

**Files:**
- Test only unless verification exposes a scoped defect.

- [ ] Run: `node --test frontend/tests/global-date-panel.test.mjs frontend/tests/login-tech-background.test.mjs frontend/tests/ui-design-system.test.mjs`
- [ ] Run: `node --check frontend/global-date-panel.js && node --check frontend/app.js && node --check frontend/tests/global-date-panel.test.mjs && node --check frontend/tests/ui-design-system.test.mjs`
- [ ] Run: `git diff --check -- frontend`
- [ ] In the in-app browser, verify screenshot parity, outside-save, Escape-cancel, failure retention, focus return, and task/subtask persistence; restore edited business values.
- [ ] Confirm no user-facing task date `input[type=date]` remains and console warning/error is empty.
- [ ] Request independent spec and code-quality reviews before Plan 03.

