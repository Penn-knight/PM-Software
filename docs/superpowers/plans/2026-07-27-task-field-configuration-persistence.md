# Task Field Configuration Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist task-center field visibility and drag order per account so refresh and re-login restore the last valid configuration.

**Architecture:** Replace the visibility-only record with one account-scoped localStorage object containing `visibleKeys` and `order`. Restore safe defaults first, validate persisted keys against the known field definitions, and render the field menu and table from this single in-memory configuration. Keep a read-only migration path for existing visibility-only records.

**Tech Stack:** Browser JavaScript, `localStorage`, Node.js built-in test runner, source-contract tests.

---

## File structure

- Modify: `frontend/app.js` — task field state, safe storage hydration, immediate saves, and authentication lifecycle calls.
- Modify: `frontend/tests/ui-design-system.test.mjs` — combined storage, migration, ordering, and cache-version contracts.
- Modify: `frontend/index.html` — fresh cache versions for changed front-end resources.

### Task 1: Add a failing combined-configuration contract

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs:1777-1879`

- [ ] **Step 1: Replace the visibility-only test with a combined configuration test**

Extract `taskFieldConfigurationStorageKey`, `loadTaskFieldConfiguration`, `saveTaskFieldConfiguration`, and `applyTaskFieldOrder` from `appJs`. Require one account-scoped storage record with both visible keys and full order.

```js
assert.match(
  taskFieldConfigurationSaver,
  /JSON\.stringify\(\{\s*visibleKeys:[\s\S]*?order:/,
  "field configuration saves visibility and order together",
);
assert.match(
  taskFieldConfigurationLoader,
  /taskFieldOrder\s*=\s*taskDefaultFieldOrder\(\)[\s\S]*?taskFieldVisibility\.clear\(\)[\s\S]*?localStorage\.getItem\(taskFieldConfigurationStorageKey\(\)\)/,
  "loading begins from a safe default field configuration",
);
```

- [ ] **Step 2: Add entry-point assertions**

Verify the loader falls back to `taskFieldVisibilityStorageKey()` only when the combined record is absent. Verify the eye-toggle and `applyTaskFieldOrder` save before rendering. Verify login, refresh-token initialization, and logout load the combined configuration without deleting account records.

```js
assert.match(taskFieldConfigurationLoader, /taskFieldVisibilityStorageKey\(\)[\s\S]*?visibleKeys/);
assert.match(taskFieldOrderApplier, /taskFieldOrder\s*=\s*\[\.\.\.knownKeys\];[\s\S]*?saveTaskFieldConfiguration\(\)[\s\S]*?renderTaskFieldConfiguration\(\)[\s\S]*?renderTasks\(state\.tasks\)/);
```

- [ ] **Step 3: Run the focused test and confirm it fails**

Run:

```powershell
node --test --test-name-pattern "task field configuration persists" frontend/tests/ui-design-system.test.mjs
```

Expected: fail because application code has visibility-only storage and does not persist `taskFieldOrder`.

### Task 2: Implement the account-scoped field configuration record

**Files:**

- Modify: `frontend/app.js:1544-1752`

- [ ] **Step 1: Define defaults and normalization helpers**

After `taskFieldDefinitions`, define a default order, an account-scoped key, a normalizer, and a reset function. Keep `taskFieldVisibilityStorageKey` solely for legacy migration.

```js
function taskDefaultFieldOrder() {
  return Object.keys(taskFieldDefinitions);
}

function taskFieldConfigurationStorageKey() {
  if (!state.user?.id) return "";
  return `task-center-field-configuration:${state.user.id}`;
}

function normalizeTaskFieldOrder(keys) {
  const known = [...new Set(Array.isArray(keys) ? keys : [])]
    .filter((key) => typeof key === "string" && Boolean(taskFieldDefinitions[key]));
  return [...known, ...taskDefaultFieldOrder().filter((key) => !known.includes(key))];
}
```

- [ ] **Step 2: Implement load and save**

`loadTaskFieldConfiguration()` must reset defaults, parse only object records, preserve `visibleKeys: []`, normalize the saved order, migrate a legacy visibility array only if the new record is absent, and finish by rendering the configuration menu. `saveTaskFieldConfiguration()` must write the complete visible/order record and leave the UI usable if storage fails.

```js
function saveTaskFieldConfiguration() {
  if (!state.user?.id) return;
  try {
    localStorage.setItem(
      taskFieldConfigurationStorageKey(),
      JSON.stringify({
        visibleKeys: taskFieldOrder.filter((key) => taskFieldVisibility.has(key)),
        order: [...taskFieldOrder],
      }),
    );
  } catch {
    // Keep the current in-memory configuration when storage is unavailable.
  }
}
```

- [ ] **Step 3: Wire the existing UI mutations and authentication lifecycle**

Use `saveTaskFieldConfiguration()` in the eye-toggle handler and immediately after `taskFieldOrder = [...knownKeys]` in `applyTaskFieldOrder`. Use `loadTaskFieldConfiguration()` after login and token refresh, and use it after setting `state.user = null` during logout. Do not delete either legacy or combined localStorage key.

```js
taskFieldOrder = [...knownKeys];
saveTaskFieldConfiguration();
renderTaskFieldConfiguration();
renderTasks(state.tasks);
```

- [ ] **Step 4: Update the cache version assertions**

Set both references in `frontend/index.html` to `20260727-task-field-configuration-persistence`. Update all matching cache-version contracts in `frontend/tests/ui-design-system.test.mjs`.

- [ ] **Step 5: Run focused verification**

Run:

```powershell
node --test --test-name-pattern "task field configuration persists" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: the focused test passes and syntax check exits with code 0.

### Task 3: Run complete verification

**Files:**

- Verify: `frontend/app.js`
- Verify: `frontend/index.html`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run all frontend tests**

Run:

```powershell
node --test frontend/tests/*.test.mjs
```

Expected: zero failed tests.

- [ ] **Step 2: Check syntax and whitespace**

Run:

```powershell
node --check frontend/app.js
git diff --check -- frontend/app.js frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Expected: both commands exit with code 0. Do not stage or commit shared-worktree changes.
