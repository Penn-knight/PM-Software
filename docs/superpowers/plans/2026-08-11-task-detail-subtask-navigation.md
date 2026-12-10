# Task Detail Subtask Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vertically center the subtask-row detail button and let it open the selected subtask as a complete task detail with a one-level-at-a-time parent breadcrumb.

**Architecture:** Keep one task-detail drawer and add a drawer-local navigation stack. Forward navigation commits the current edit, fetches the child detail with existing request-token/project guards, caches the parent detail and drawer scroll position, and renders the child with the current renderer. Back navigation commits the child edit, restores the cached parent synchronously, restores scroll and focus, and clears all navigation state on top-level open, close, or project reset.

**Tech Stack:** Vanilla JavaScript, HTML string rendering, CSS, Node.js `node:test`, existing Go HTTP API, in-app browser verification.

---

## File Structure

- Modify: `frontend/app.js` — button markup, breadcrumb rendering, navigation state and guarded transitions.
- Modify: `frontend/styles-ui-system.css` — centered chevron button, focus treatment, and breadcrumb style.
- Modify: `frontend/index.html` — synchronized CSS/JavaScript cache token.
- Modify: `frontend/tests/ui-design-system.test.mjs` — executable renderer, navigation, race, and lifecycle coverage.

The target frontend files already contain shared work, and `frontend/app.js` is untracked in this repository baseline. Implementation workers must not stage or commit them; use file-limited diffs and review checkpoints.

### Task 1: Semantic Button, Alignment, and Breadcrumb Markup

**Files:**
- Modify: `frontend/app.js:9735-9754`
- Modify: `frontend/app.js:9779-9813`
- Modify: `frontend/styles-ui-system.css:1794-1905`
- Modify: `frontend/styles-ui-system.css:920-950`
- Modify: `frontend/index.html:10,2803`
- Test: `frontend/tests/ui-design-system.test.mjs:10570-10620`
- Test: `frontend/tests/ui-design-system.test.mjs:14050-14110`

- [ ] **Step 1: Write failing renderer and CSS contracts**

Add production-source assertions:

```js
test("task detail renders a semantic subtask navigation button and parent breadcrumb", () => {
  const subtaskRenderer = extractFunctionBody(
    appJs,
    /function\s+renderTaskDetailSubtaskComposer\s*\([^)]*\)\s*\{/,
  );
  const drawerRenderer = extractFunctionBody(
    appJs,
    /function\s+renderTaskDetailDrawer\s*\([^)]*\)\s*\{/,
  );

  assert.match(
    subtaskRenderer,
    /<button[^>]*class="task-detail-subtask-chevron"[^>]*data-task-detail-subtask-open[^>]*data-task-id="\$\{subtask\.id\}"[^>]*aria-label="查看子任务详情：\$\{escapeAttribute\(subtask\.title\)\}"/,
  );
  assert.match(subtaskRenderer, /task-detail-subtask-chevron[\s\S]*?<svg[^>]*viewBox="0 0 16 16"/);
  assert.doesNotMatch(subtaskRenderer, /<span class="task-detail-subtask-chevron"/);
  assert.match(drawerRenderer, /renderTaskDetailParentBreadcrumb\(\)/);
});

test("task detail subtask navigation controls are centered and focus visible", () => {
  assert.match(systemCss, /\.task-detail-subtask-row\s*\{[\s\S]*?align-items:\s*center/);
  assert.match(systemCss, /\.task-detail-subtask-chevron\s*\{[\s\S]*?align-self:\s*center[\s\S]*?place-items:\s*center/);
  assert.match(systemCss, /body\.ui-a-theme\s+\.task-detail-subtask-chevron:focus-visible\s*\{[\s\S]*?outline:\s*2px\s+solid\s+var\(--ui-brand-active\)/);
  assert.match(systemCss, /\.task-detail-parent-breadcrumb-button\s*\{[\s\S]*?display:\s*inline-flex[\s\S]*?align-items:\s*center/);
});
```

- [ ] **Step 2: Run focused tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="semantic subtask navigation button|subtask navigation controls" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the chevron is still a decorative span and no breadcrumb helper/button focus rule exists.

- [ ] **Step 3: Implement minimal semantic markup**

Replace the decorative chevron with:

```js
<button type="button"
  class="task-detail-subtask-chevron"
  data-task-detail-subtask-open
  data-task-id="${subtask.id}"
  aria-label="查看子任务详情：${escapeAttribute(subtask.title)}"
><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg></button>
```

Add beside `renderTaskDetailDrawer`:

```js
function renderTaskDetailParentBreadcrumb() {
  const parent = taskDetailNavigationStack.at(-1);
  if (!parent) return "";
  return `<nav class="task-detail-parent-breadcrumb" aria-label="任务层级"><button type="button" class="task-detail-parent-breadcrumb-button" data-task-detail-parent-back data-task-id="${parent.taskID}" aria-label="返回父任务：${escapeAttribute(parent.title)}"><span>${escapeHTML(parent.title)}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg></button></nav>`;
}
```

Insert `${renderTaskDetailParentBreadcrumb()}` immediately before `.task-detail-summary` in the drawer body template.

- [ ] **Step 4: Add centered control and breadcrumb CSS**

```css
.task-detail-subtask-chevron {
  display: inline-grid;
  align-self: center;
  width: 22px;
  height: 22px;
  padding: 0;
  color: #7A899B;
  background: transparent;
  border: 0;
  border-radius: 4px;
  cursor: pointer;
  place-items: center;
}

.task-detail-subtask-chevron svg,
.task-detail-parent-breadcrumb-button svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.task-detail-subtask-row:focus-within .task-detail-subtask-chevron {
  opacity: 1;
}

body.ui-a-theme .task-detail-subtask-chevron:focus-visible {
  outline: 2px solid var(--ui-brand-active);
  outline-offset: 2px;
}

.task-detail-parent-breadcrumb {
  display: flex;
  padding: 0 2px 8px;
}

.task-detail-parent-breadcrumb-button {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  max-width: 100%;
  padding: 3px 6px;
  margin-left: -6px;
  color: #34455B;
  font: inherit;
  background: transparent;
  border: 0;
  border-radius: 5px;
  cursor: pointer;
}
```

Add ellipsis, hover, and focus-visible rules to the breadcrumb without changing other drawer controls.

- [ ] **Step 5: Synchronize the asset token and make Task 1 GREEN**

Change both index references and all matching test expectations to:

```text
20260811-task-detail-subtask-navigation-v1
```

Run:

```powershell
node --test --test-name-pattern="semantic subtask navigation button|subtask navigation controls|task detail subtask" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: selected tests PASS; syntax exits 0.

- [ ] **Step 6: Review without staging**

```powershell
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs
git diff -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Confirm only button/breadcrumb markup, styles, tests, and cache token changed.

### Task 2: Guarded Parent/Child Navigation

**Files:**
- Modify: `frontend/app.js:9101-9130`
- Modify: `frontend/app.js:9779-9831`
- Modify: `frontend/app.js:10820-10865`
- Modify: `frontend/app.js:11120-11370`
- Test: `frontend/tests/ui-design-system.test.mjs:9410-10390`

- [ ] **Step 1: Write executable RED tests**

Use the existing `extractFunctionBody` plus `new Function` harness pattern. Execute production navigation bodies and assert:

```js
test("task detail navigates to a subtask and restores its parent context", async () => {
  const parentDetail = { task: { id: 10, title: "父任务", project_id: 7 }, subtasks: [{ id: 11, title: "子任务" }] };
  const childDetail = { task: { id: 11, title: "子任务", project_id: 7 }, subtasks: [], comments: [], attachments: [] };
  const harness = makeTaskDetailNavigationHarness({ parentDetail, childDetail, scrollTop: 146 });

  assert.equal(await harness.openTaskDetailSubtask(11, harness.origin), true);
  assert.equal(harness.state.taskDetail, childDetail);
  assert.equal(harness.navigationStack.length, 1);
  assert.equal(harness.navigationStack[0].detail, parentDetail);
  assert.equal(harness.drawer.scrollTop, 0);

  harness.state.taskDetail.task = { ...childDetail.task, title: "已更新子任务", due_date: "2026-08-12" };
  assert.equal(await harness.returnTaskDetailToParent(), true);
  assert.equal(harness.state.taskDetail.task.id, 10);
  assert.equal(harness.state.taskDetail.subtasks[0].title, "已更新子任务");
  assert.equal(harness.state.taskDetail.subtasks[0].due_date, "2026-08-12");
  assert.equal(harness.navigationStack.length, 0);
  assert.equal(harness.drawer.scrollTop, 146);
  assert.equal(harness.replacement.focusCalls, 1);
});
```

Before returning in the same test, update the displayed child task title/due date and assert the restored parent's matching `subtasks` item contains those values. Add a nested case: task 10 → 11 → 12, then two breadcrumb activations restore 11 and 10 in order.

- [ ] **Step 2: Run the navigation harness and verify RED**

```powershell
node --test --test-name-pattern="navigates to a subtask|nested task detail navigation" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because stack and navigation functions are missing.

- [ ] **Step 3: Add drawer-local state**

Place beside the existing task-detail request variables:

```js
const taskDetailNavigationStack = [];

function resetTaskDetailNavigation() {
  taskDetailNavigationStack.length = 0;
}

function resetTaskDetailViewDrafts() {
  endTaskEditSession();
  invalidateTaskDetailEditorTransition();
  taskDetailEditingField = "";
  taskDetailDeadlineCalendarMonth = "";
  taskDetailCommentToolPanel = "";
  taskDetailCommentComposerExpanded = false;
  resetTaskDetailSubtaskDraft();
  resetTaskDetailSubtaskEditDraft();
}
```

- [ ] **Step 4: Implement guarded forward navigation**

```js
async function openTaskDetailSubtask(taskID, trigger) {
  const childID = Number(taskID);
  const parentDetail = state.taskDetail;
  const parentTaskID = Number(parentDetail?.task?.id);
  if (!Number.isInteger(childID) || childID <= 0 || !parentTaskID || !trigger) return false;

  let transitionAllowed = false;
  const committed = await openTaskDetailEditorAfterCommit(() => { transitionAllowed = true; });
  if (!committed || !transitionAllowed) return false;

  const requestToken = beginTaskDetailRequest();
  const context = createProjectRequestContext();
  const expectedStackDepth = taskDetailNavigationStack.length;
  const parentScrollTop = taskDetailDrawer?.scrollTop || 0;

  try {
    const detail = await api(`/api/v1/tasks/${childID}`);
    if (
      requestToken !== taskDetailCurrentRequest
      || !context.isCurrent()
      || !taskDetailDrawer?.classList.contains("is-open")
      || taskDetailNavigationStack.length !== expectedStackDepth
      || Number(state.taskDetail?.task?.id) !== parentTaskID
      || !detail?.task
      || Number(detail.task.id) !== childID
      || Number(detail.task.project_id) !== context.projectID
    ) return false;

    taskDetailNavigationStack.push({
      detail: parentDetail,
      taskID: parentTaskID,
      title: taskDetailValue(parentDetail.task.title),
      scrollTop: parentScrollTop,
      originTaskID: childID,
      origin: trigger,
    });
    state.taskDetail = detail;
    resetTaskDetailViewDrafts();
    renderTaskDetailDrawer(detail);
    taskDetailDrawer.scrollTop = 0;
    taskDetailDrawer.querySelector("[data-task-detail-parent-back]")?.focus();
    return true;
  } catch (error) {
    return false;
  }
}
```

Use `api` directly: `loadWorkItemDetail` mutates `state.taskDetail` before the drawer ownership guards can approve the response.

- [ ] **Step 5: Implement breadcrumb restoration**

```js
async function returnTaskDetailToParent() {
  const entry = taskDetailNavigationStack.at(-1);
  const childTask = state.taskDetail?.task;
  if (!entry || !childTask?.id) return false;

  let transitionAllowed = false;
  const committed = await openTaskDetailEditorAfterCommit(() => { transitionAllowed = true; });
  if (!committed || !transitionAllowed || taskDetailNavigationStack.at(-1) !== entry) return false;

  invalidateTaskDetailRequest();
  taskDetailNavigationStack.pop();
  const parentDetail = {
    ...entry.detail,
    subtasks: (entry.detail.subtasks || []).map((subtask) => (
      Number(subtask.id) === Number(childTask.id)
        ? mergeTaskCenterTask(subtask, childTask)
        : subtask
    )),
  };
  state.taskDetail = parentDetail;
  resetTaskDetailViewDrafts();
  renderTaskDetailDrawer(parentDetail);
  taskDetailDrawer.scrollTop = entry.scrollTop;
  const focusTarget = entry.origin?.isConnected
    ? entry.origin
    : taskDetailDrawer.querySelector(`[data-task-detail-subtask-open][data-task-id="${entry.originTaskID}"]`);
  focusTarget?.focus();
  return true;
}
```

- [ ] **Step 6: Wire click branches before inline subtask editors**

```js
const parentBreadcrumb = event.target.closest("[data-task-detail-parent-back]");
if (parentBreadcrumb) {
  void returnTaskDetailToParent();
  return;
}

const subtaskOpenButton = event.target.closest("[data-task-detail-subtask-open]");
if (subtaskOpenButton) {
  void openTaskDetailSubtask(Number(subtaskOpenButton.dataset.taskId), subtaskOpenButton);
  return;
}
```

Title, date, assignee, status, and drag controls retain their existing branches.

- [ ] **Step 7: Make Task 2 GREEN**

```powershell
node --test --test-name-pattern="navigates to a subtask|nested task detail navigation|task detail subtask" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: selected tests PASS; syntax exits 0.

### Task 3: Lifecycle, Failure, Race, and Visible Verification

**Files:**
- Modify: `frontend/app.js:4279-4315`
- Modify: `frontend/app.js:9815-9831`
- Modify: `frontend/app.js:10840-10863`
- Test: `frontend/tests/ui-design-system.test.mjs` beside the Task 2 harness

- [ ] **Step 1: Add RED failure/race cases**

Extend the executable harness:

```js
test("task detail navigation ignores failed and stale transitions", async () => {
  const commitFailure = makeTaskDetailNavigationHarness({ commitResult: false });
  assert.equal(await commitFailure.openTaskDetailSubtask(11, commitFailure.origin), false);
  assert.equal(commitFailure.apiCalls, 0);
  assert.equal(commitFailure.navigationStack.length, 0);

  const requestFailure = makeTaskDetailNavigationHarness({ apiError: new Error("failed") });
  assert.equal(await requestFailure.openTaskDetailSubtask(11, requestFailure.origin), false);
  assert.equal(requestFailure.state.taskDetail.task.id, 10);
  assert.equal(requestFailure.navigationStack.length, 0);

  const stale = makeTaskDetailNavigationHarness({ deferredDetail: true });
  const pending = stale.openTaskDetailSubtask(11, stale.origin);
  stale.invalidateTaskDetailRequest();
  stale.resolveDetail({ task: { id: 11, project_id: 7 } });
  assert.equal(await pending, false);
  assert.equal(stale.state.taskDetail.task.id, 10);
  assert.equal(stale.navigationStack.length, 0);
});
```

Add:
- breadcrumb commit failure keeps the child and stack;
- rapid clicks allow only the latest response to render/push;
- close, top-level open, and project reset each empty the stack.

- [ ] **Step 2: Run failure/race tests and verify RED**

```powershell
node --test --test-name-pattern="failed and stale transitions|rapid subtask navigation|navigation lifecycle" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL until lifecycle resets are present.

- [ ] **Step 3: Reset navigation at every lifecycle boundary**

Add `resetTaskDetailNavigation()` to:

```js
function clearProjectScopedData() {
  // existing resets
  resetTaskDetailNavigation();
  state.taskDetail = null;
  // existing renders
}

function openTaskDetailDrawer(task, trigger) {
  if (!task || !taskDetailDrawer || !taskDetailBackdrop || !taskDetailDrawerBody) return;
  resetTaskDetailNavigation();
  // existing top-level open
}

function closeTaskDetailDrawer() {
  invalidateTaskDetailCloseRequest();
  invalidateTaskDetailEditorTransition();
  invalidateTaskDetailRequest();
  resetTaskDetailNavigation();
  // existing close
}
```

- [ ] **Step 4: Make all navigation tests GREEN**

```powershell
node --test --test-name-pattern="task detail navigation|task detail subtask" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: selected tests PASS; syntax exits 0.

- [ ] **Step 5: Run complete automated verification**

```powershell
$testOutput = node --test frontend/tests/login-tech-background.test.mjs frontend/tests/ui-design-system.test.mjs 2>&1
$testExit = $LASTEXITCODE
$testOutput | Select-Object -Last 18
exit $testExit
```

Expected: all tests pass with 0 failures.

Then:

```powershell
node --check frontend/app.js
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Expected: exit 0. Existing LF-to-CRLF notices are non-failing warnings.

- [ ] **Step 6: Verify visible behavior in the in-app browser**

Use `browser:control-in-app-browser` at `http://localhost:8080/`:

1. Open a parent task with a subtask.
2. Confirm the 22 by 22 pixel right-side button is vertically centered.
3. Activate it with mouse, Enter, and Space.
4. Confirm the same drawer shows the child's full fields and a parent breadcrumb.
5. Open a child editor and press Escape; confirm no save.
6. Activate the breadcrumb; confirm parent scroll and origin-button focus are restored.
7. When nested data exists, confirm each breadcrumb returns one level.
8. Close/reopen a top-level detail; confirm no stale breadcrumb.
9. Confirm console warning/error output is empty.

Do not change business data during verification.

- [ ] **Step 7: Final review and handoff without staging**

```powershell
git status --short -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Report the exact passing test count, browser evidence, changed files, and that shared frontend files remain unstaged and uncommitted.
