# Defect Center Task Controls Copy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an independent defect-center sidebar, activity mode, status/filter/sort/group toolbar, and task-style field configuration entry without changing backend contracts.

**Architecture:** Keep the existing bug API and bug-column ordering implementation. Add defect-only state and pure transformation helpers in `frontend/app.js`; add defect-only navigation and toolbar markup in `frontend/index.html`; reuse the established task-center visual system through scoped CSS aliases in `frontend/styles-ui-system.css`. All behavior remains project-context safe and independent from mutable task-center state.

**Tech Stack:** Vanilla JavaScript, HTML, CSS, Node.js built-in test runner.

**Execution constraint:** Do not stage or commit files. Preserve all existing workspace changes.

---

## File Map

- Modify `frontend/index.html`: defect sidebar structure, defect toolbar menus, defect activity timeline container.
- Modify `frontend/app.js`: defect state, DOM bindings, navigation, menu interactions, filtering, sorting, grouping, activity rendering, request-context integration.
- Modify `frontend/styles-ui-system.css`: defect sidebar/toolbar/activity aliases and grouped-row styling.
- Modify `frontend/tests/ui-design-system.test.mjs`: executable helper tests, static wiring contracts, isolation and regression coverage.

### Task 1: Lock the defect-center structural and state contract

**Files:**
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing static structure test**

Add a test that reads `frontend/index.html` and requires these independent controls:

```js
test("defect center copies task navigation and toolbar with independent identifiers", () => {
  for (const filter of ["responsible", "following", "activity", "all", "created", "assigned", "completed"]) {
    assert.match(html, new RegExp(`data-bug-center-filter=["']${filter}["']`));
  }
  for (const id of [
    "bugStatusMenuButton",
    "bugFilterButton",
    "bugSortMenuButton",
    "bugGroupMenuButton",
    "bugColumnMenuButton",
    "bugActivityTimeline",
  ]) assert.match(html, new RegExp(`id=["']${id}["']`));
});
```

- [ ] **Step 2: Write the failing state-isolation test**

Require defect-only state keys and reject task-state assignment in bug handlers:

```js
for (const key of [
  "bugCenterFilter",
  "bugStatusScope",
  "bugFilterConditions",
  "bugSortMode",
  "bugGroupMode",
]) assert.match(appSource, new RegExp(`${key}:`));
assert.doesNotMatch(extractFunction("renderBugs"), /state\.task(?:CenterFilter|StatusScope|FilterConditions|SortMode|GroupMode)/);
```

- [ ] **Step 3: Run focused tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="defect center copies|defect center state" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because defect navigation, toolbar identifiers, and independent state do not exist.

### Task 2: Add the independent defect navigation shell

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add defect-only navigation markup**

Add `#bugStructureSection` beside `#taskStructureSection`, using `data-bug-center-filter` values and defect wording:

```html
<section id="bugStructureSection" class="side-section task-structure-section bug-structure-section" aria-label="缺陷管理结构树">
  <div class="task-tree-group">
    <div class="task-tree-heading"><span>工作</span></div>
    <button class="menu-item task-tree-item active" type="button" data-bug-center-filter="responsible"><span class="menu-icon blue"></span>我负责的</button>
    <button class="menu-item task-tree-item" type="button" data-bug-center-filter="following"><span class="menu-icon cyan"></span>我关注的</button>
    <button class="menu-item task-tree-item" type="button" data-bug-center-filter="activity"><span class="menu-icon purple"></span>动态</button>
  </div>
  <div class="context-tree-divider task-tree-divider" aria-hidden="true"></div>
  <div class="task-tree-group task-tree-shortcuts">
    <div class="task-tree-heading"><span>快速访问</span></div>
    <button class="menu-item task-tree-item" type="button" data-bug-center-filter="all"><span class="menu-icon blue"></span>全部缺陷</button>
    <button class="menu-item task-tree-item" type="button" data-bug-center-filter="created"><span class="menu-icon cyan"></span>我创建的</button>
    <button class="menu-item task-tree-item" type="button" data-bug-center-filter="assigned"><span class="menu-icon purple"></span>我分配的</button>
    <button class="menu-item task-tree-item" type="button" data-bug-center-filter="completed"><span class="menu-icon neutral"></span>已完成</button>
  </div>
</section>
```

- [ ] **Step 2: Add defect navigation state and visibility**

Initialize:

```js
bugCenterFilter: "responsible",
bugStatusScope: "open",
bugFilterConditions: [],
bugSortMode: "manual",
bugGroupMode: "none",
```

Bind `bugCenterFilterButtons`, render active state in `renderBugCenterNavigation()`, and make `setView()` show the task structure only for `tasks` and the defect structure only for `bugs`.

- [ ] **Step 3: Add navigation click behavior**

Use defect-only scope mapping:

```js
function bugStatusScopeForCenterFilter(filter) {
  if (filter === "completed") return "completed";
  if (filter === "all") return "all";
  return "open";
}
```

On click, update `bugCenterFilter` and `bugStatusScope`, switch to the bug view, render immediately from `state.bugs`, and load activity only for the activity entry.

- [ ] **Step 4: Add scoped navigation CSS**

Reuse task-tree spacing and selected styles through `.bug-structure-section` without changing task selectors. Ensure only the structure for `body[data-active-view="bugs"]` is visible.

- [ ] **Step 5: Run focused tests and verify GREEN**

Run the Task 1 command. Expected: PASS.

### Task 3: Implement defect range filtering and empty placeholder entries

**Files:**
- Modify: `frontend/app.js`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write executable RED tests for navigation filtering**

Extract and execute a pure helper with this fixture:

```js
const bugs = [
  { id: 1, assignee_id: 7, created_by: 8, status: "new" },
  { id: 2, assignee_id: 8, created_by: 7, status: "verified" },
  { id: 3, assignee_id: 7, created_by: 7, status: "closed" },
];
assert.deepEqual(ids(filter(bugs, "responsible", 7)), [1]);
assert.deepEqual(ids(filter(bugs, "created", 7)), [1]);
assert.deepEqual(ids(filter(bugs, "all", 7)), [1, 2, 3]);
assert.deepEqual(ids(filter(bugs, "completed", 7)), [2, 3]);
assert.deepEqual(filter(bugs, "following", 7), []);
assert.deepEqual(filter(bugs, "assigned", 7), []);
```

- [ ] **Step 2: Run the executable test and verify RED**

Expected: FAIL because `filterBugsByCenterFilter` is absent.

- [ ] **Step 3: Implement the pure navigation and status helpers**

Add:

```js
const bugCompletedStatuses = new Set(["verified", "closed"]);

function filterBugsByCenterFilter(bugs, filter, currentUserID) {
  const items = Array.isArray(bugs) ? bugs : [];
  if (filter === "following" || filter === "assigned") return [];
  if (filter === "responsible") return items.filter((bug) => Number(bug.assignee_id) === Number(currentUserID));
  if (filter === "created") return items.filter((bug) => Number(bug.created_by) === Number(currentUserID));
  return items;
}

function filterBugsByStatusScope(bugs, scope) {
  if (scope === "all") return bugs;
  return scope === "completed"
    ? bugs.filter((bug) => bugCompletedStatuses.has(bug.status))
    : bugs.filter((bug) => !bugCompletedStatuses.has(bug.status));
}
```

Apply center filtering before status filtering inside `renderBugs()`.

- [ ] **Step 4: Verify GREEN**

Run the focused defect-center tests. Expected: PASS.

### Task 4: Add the independent defect toolbar and condition filter

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add toolbar markup matching the task toolbar**

Inside `.defect-list-actions`, add defect-prefixed controls with these options:

```text
状态范围: open / completed / all
筛选字段: assignee / creator / status / severity / priority
排序: manual / created-at / updated-at / fixed-at / verified-at / closed-at
分组: none / assignee / creator / status / severity / priority / module
```

Keep `#bugColumnMenuButton`, `#bugCreateButton`, `#bugCreateMenuButton`, and their menus.

- [ ] **Step 2: Write RED tests for filter conditions**

Execute `filterBugsByCenterConditions()` against assignee, creator, status, severity, and priority conditions. Cover `contains`, `does-not-contain`, `is-empty`, `is-not-empty`, empty selected values, and multiple conditions joined with AND.

- [ ] **Step 3: Implement defect condition definitions and rendering**

Use independent definitions:

```js
const bugCenterFilterFieldDefinitions = Object.freeze({
  assignee: { label: "负责人", kind: "member" },
  creator: { label: "创建人", kind: "member" },
  status: { label: "状态", kind: "bug-status" },
  severity: { label: "严重级别", kind: "bug-severity" },
  priority: { label: "优先级", kind: "priority" },
});
```

Create defect-prefixed condition IDs, dropdown keys, render functions, click handlers, clear behavior, and panel positioning. Do not call task filter mutators.

- [ ] **Step 4: Implement status menu behavior**

Selecting a status range updates `bugStatusScope`, closes the menu, updates `aria-checked`, changes the label, and rerenders from `state.bugs` without another network request.

- [ ] **Step 5: Add toolbar CSS aliases**

Make `.bug-list-toolbar` and its defect-prefixed menus match the task toolbar for size, spacing, hover, focus, selected checks, and popup shadows.

- [ ] **Step 6: Run focused tests**

Expected: all defect filter and toolbar tests PASS.

### Task 5: Implement stable defect sorting and grouping

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write RED sorting tests**

Require stable descending date sorting with empty values last for mappings:

```js
const bugSortKeys = {
  "created-at": "created_at",
  "updated-at": "updated_at",
  "fixed-at": "fixed_at",
  "verified-at": "verified_at",
  "closed-at": "closed_at",
};
```

Verify `manual` returns the original order.

- [ ] **Step 2: Write RED grouping tests**

Require group labels from assignee display name, creator display name, translated status, translated severity, priority, and module name. Empty values must use one consistent “未设置” label.

- [ ] **Step 3: Implement sorting and grouping pure helpers**

Add `sortBugsByCenterMode()`, `bugGroupValue()`, and `groupBugsByCenterMode()`. Return new arrays for non-manual sorting and never mutate `state.bugs`.

- [ ] **Step 4: Render grouped rows**

Render a group heading row with `colspan` equal to the current bug column count, followed by existing bug rows. Keep edit-button wiring and call `applyBugColumnOrder()` after rendering.

- [ ] **Step 5: Bind sort and group menus**

Each selection updates only its defect state key, updates menu labels and radio checks, closes the menu, and rerenders immediately.

- [ ] **Step 6: Run focused tests**

Expected: sorting, grouping, and grouped rendering tests PASS.

### Task 6: Add defect activity mode from existing project logs

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write RED activity filtering tests**

Use mixed logs and require only bug targets:

```js
const logs = [
  { id: 1, target_type: "task", target_id: 10 },
  { id: 2, target_type: "bug", target_id: 20 },
  { id: 3, target_type: "bug", target_id: 21 },
];
assert.deepEqual(filterBugActivityLogs(logs).map((log) => log.id), [2, 3]);
```

- [ ] **Step 2: Add the activity timeline container**

Place `<section id="bugActivityTimeline" ... hidden></section>` beside the bug table wrapper.

- [ ] **Step 3: Implement activity rendering**

Add `bugCenterIsActivity()`, `setBugActivityTimelineMode()`, `filterBugActivityLogs()`, and `renderBugActivityTimeline()`. Resolve bug title from `state.bugs`, actor from `state.users`, format time consistently with task activity, and show “暂无缺陷动态” when empty.

- [ ] **Step 4: Integrate project-context loading**

When activity is selected, call `loadActivity(createProjectRequestContext())`; after `loadActivity()` updates `state.activityLogs`, rerender the bug timeline only if the active view and center filter still own the result.

- [ ] **Step 5: Run focused tests**

Expected: bug activity tests PASS and task activity tests remain PASS.

### Task 7: Integrate field configuration and popup lifecycle

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Move the field configuration trigger into the new toolbar**

Keep the same `#bugColumnMenuButton` and `#bugColumnMenu` IDs so existing column-order storage and drag handlers remain valid. Add visible text “字段配置” beside the existing icon.

- [ ] **Step 2: Close defect popups consistently**

Create one `closeBugCenterMenus()` coordinator that closes status, filter, filter dropdown, sort, group, column, and create menus. Call it on view changes, project changes, outside pointer interaction, and Escape while preserving each trigger's `aria-expanded` state.

- [ ] **Step 3: Add isolation regression assertions**

Verify using the defect column menu changes only bug columns, and changing bug filter/sort/group state does not modify task state or task toolbar labels.

- [ ] **Step 4: Run focused tests**

Expected: field configuration, popup lifecycle, and isolation tests PASS.

### Task 8: Cache-bust entry points and complete verification

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add one cache-version contract test**

Require all local CSS links, the app module entry, and local app imports to share one new feature token. Do not change `taskCenterBootstrapCacheVersion`.

- [ ] **Step 2: Update the frontend cache token consistently**

Use one token such as `20260815-defect-center-controls-v1` for every local stylesheet/script/import URL covered by the existing cache contract.

- [ ] **Step 3: Run syntax verification**

Run:

```powershell
node --check frontend/app.js
```

Expected: exit code 0 with no syntax errors.

- [ ] **Step 4: Run the focused feature suite**

Run:

```powershell
node --test --test-name-pattern="defect center|bug activity|bug filter|bug sort|bug group|bug column" frontend/tests/ui-design-system.test.mjs
```

Expected: all matching tests PASS.

- [ ] **Step 5: Run the complete UI suite**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: all tests PASS with zero failures.

- [ ] **Step 6: Check formatting and workspace scope**

Run:

```powershell
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs docs/superpowers/specs/2026-08-15-defect-center-task-controls-copy-design.md docs/superpowers/plans/2026-08-15-defect-center-task-controls-copy.md
git status --short
```

Expected: no whitespace errors; only intended shared-workspace files are reported as changed. Do not stage or commit.

