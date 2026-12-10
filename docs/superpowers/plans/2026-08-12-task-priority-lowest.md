# Task Priority Lowest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add task-only priority `P4 / 最低` as the last option with a light-green background.

**Architecture:** Extend the shared frontend task-priority option registry so all Task Center and task-detail renderers inherit the new value. Add the domain constant and task-only OpenAPI enum entry while leaving bug and test-case enums unchanged. Use existing storage string fields; no schema migration is required.

**Tech Stack:** Vanilla JavaScript/CSS, Go, Node.js test runner, Go test, in-app browser verification.

---

### Task 1: Backend task priority contract

**Files:**
- Modify: `backend/internal/domain/models.go`
- Modify: `backend/internal/docs/openapi.go`
- Modify: `backend/internal/app/app_test.go`

- [ ] **Step 1: Write failing backend tests**

Add a task integration case that creates a task with `priority: "P4"`, patches it away and back through `/api/v1/tasks/{id}/fields`, and asserts the returned and listed task preserve `P4`. Add a schema assertion proving only the `Task.priority` enum contains `P4` while `Bug.priority` and `TestCase.priority` remain `P0`–`P3`.

- [ ] **Step 2: Run backend RED**

```powershell
go test ./internal/app ./internal/docs -count=1
```

Expected: fail because `TaskPriorityP4` and the task-only schema value do not exist.

- [ ] **Step 3: Add the minimal backend contract**

Add:

```go
TaskPriorityP4 = "P4"
```

Change only the OpenAPI `Task.priority` enum to:

```go
[]string{"P0", "P1", "P2", "P3", "P4"}
```

Do not change the bug or test-case priority enums. The memory and MySQL stores already preserve any non-empty task priority string, so no persistence rewrite or migration is needed.

- [ ] **Step 4: Run backend GREEN**

```powershell
go test ./internal/app ./internal/docs -count=1
```

Expected: pass.

### Task 2: Frontend option and visual treatment

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing executable frontend assertions**

Extend the task priority test to require this exact order:

```js
[
  { value: "P0", label: "紧急", tone: "p0" },
  { value: "P1", label: "高", tone: "p1" },
  { value: "P2", label: "中", tone: "p2" },
  { value: "P3", label: "低", tone: "p3" },
  { value: "P4", label: "最低", tone: "p4" },
]
```

Execute the production table and detail picker renderers and assert `P4` is last, selectable, and renders as `priority-p4`. Parse all three task priority badge rule families and require `background: #ddf7e7` with the existing dark text color.

- [ ] **Step 2: Run frontend RED**

```powershell
node --test --test-name-pattern="task center priority" frontend/tests/ui-design-system.test.mjs
```

Expected: fail because `P4 / 最低` and `.priority-p4` styles are absent.

- [ ] **Step 3: Add the shared task option**

Append to `taskPriorityOptions`:

```js
{ value: "P4", label: "最低", tone: "p4" },
```

Add `P4: "P4"` to the shared status text map so raw fallback labels remain stable. Keep the default fallback at `taskPriorityOptions[2]` (`P2 / 中`).

- [ ] **Step 4: Add scoped light-green styles**

Add `priority-p4` alongside each task-only priority rule family:

```css
.task-detail-priority-choice.priority-p4,
.task-detail-priority.priority-p4,
body.ui-a-theme #tasksView .task-priority-badge.priority-p4 {
  color: #17233A;
  background: #DDF7E7;
}
```

Keep existing sizing, padding, radius, and option check styles unchanged.

- [ ] **Step 5: Run frontend GREEN**

```powershell
node --test --test-name-pattern="task center priority" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: pass.

### Task 3: Task creation surfaces and cache publication

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add failing task-only form and asset assertions**

Require every task creation priority select to include `<option value="P4">P4</option>` after P3 while leaving bug and test-case selects unchanged. Update exact asset expectations to `20260812-task-priority-lowest-v1`, then run the focused asset/form test before changing `index.html`.

- [ ] **Step 2: Run asset/form RED**

```powershell
node --test --test-name-pattern="task priority|refreshed frontend assets" frontend/tests/ui-design-system.test.mjs
```

Expected: fail because task forms and entry URLs still expose the previous four-option/token state.

- [ ] **Step 3: Update task-only form options and resource URLs**

Add P4 only to task creation/editing selects identified by their task form/modal ownership. Do not add P4 to bug or test-case forms. Update both entry URLs:

```html
/styles-ui-system.css?v=20260812-task-priority-lowest-v1
/app.js?v=20260812-task-priority-lowest-v1
```

- [ ] **Step 4: Run focused GREEN**

```powershell
node --test --test-name-pattern="task priority|refreshed frontend assets" frontend/tests/ui-design-system.test.mjs
```

Expected: pass.

### Task 4: Full verification and real UI

**Files:**
- Verify only: all files above

- [ ] **Step 1: Run complete automated verification**

```powershell
go test ./... -count=1
node --test frontend/tests/login-tech-background.test.mjs frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
node --check frontend/tests/ui-design-system.test.mjs
git diff --check -- backend/internal/domain/models.go backend/internal/docs/openapi.go backend/internal/app/app_test.go frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs docs/superpowers/specs/2026-08-12-task-priority-lowest-design.md docs/superpowers/plans/2026-08-12-task-priority-lowest.md
```

Expected: all tests pass; diff check has no whitespace errors.

- [ ] **Step 2: Verify the real task UI**

Open the Task Center priority menu and confirm the order ends with `低`, `最低`; verify the `最低` badge computed background is `rgb(221, 247, 231)`. Select `最低`, reload/list/detail to prove persistence, then restore the original priority and verify it persists. Confirm console warnings/errors are empty.

- [ ] **Step 3: Review scope**

Confirm bug and test-case priority menus still expose only P0–P3, no database migration was introduced, and no unrelated dirty-worktree changes were staged, committed, or cleaned.
