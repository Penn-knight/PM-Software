# Task Center Primary Navigation Order Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the complete “任务中心” primary-rail item immediately below “项目管理” while preserving every navigation item’s behavior and visual treatment.

**Architecture:** Keep navigation order declarative in `frontend/index.html`; the existing generic `[data-view]` click binding continues to control view changes. Add one source-level regression test that reads `.rail-nav` in DOM order so visual, keyboard-focus, and assistive-technology order cannot drift independently.

**Tech Stack:** Static HTML, vanilla JavaScript source tests, Node.js 22 built-in test runner, in-app browser verification.

---

## File Structure

- Modify `frontend/tests/ui-design-system.test.mjs`: add one regression test for the complete primary-rail order.
- Modify `frontend/index.html`: move the existing `data-view="tasks"` button block without changing its contents. This existing source file is currently untracked, so the implementation commit will begin tracking the complete file; preserve all unrelated content exactly.
- No CSS, application JavaScript, backend, API, or database files change.

### Task 1: Lock and update the primary navigation order

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs` near the existing primary-navigation tests around line 2680
- Modify: `frontend/index.html` inside `<nav class="rail-nav">` around lines 32-105
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing navigation-order test**

Insert this test immediately before `test("setView publishes body context and the six navigation hooks remain available", ...)`:

```js
test("primary rail keeps the approved navigation order", () => {
  const railNav = uncommentedHtml.match(
    /<nav\b[^>]*\bclass=["'][^"']*\brail-nav\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i,
  )?.[1] ?? "";
  const items = [...railNav.matchAll(
    /<button\b[^>]*\bclass=["'][^"']*\brail-item\b[^"']*["'][^>]*>[\s\S]*?<\/button>/gi,
  )].map((match) => {
    const button = match[0];
    return {
      view: attributeValue(button, "data-view") || attributeValue(button, "data-view-shortcut"),
      label: button.match(
        /<span\b[^>]*\bclass=["'][^"']*\brail-label\b[^"']*["'][^>]*>\s*([^<]+?)\s*<\/span>/i,
      )?.[1]?.trim() ?? "",
    };
  });

  assert.deepEqual(items, [
    { view: "dashboard", label: "\u5de5\u4f5c\u53f0" },
    { view: "projects", label: "\u9879\u76ee\u7ba1\u7406" },
    { view: "tasks", label: "\u4efb\u52a1\u4e2d\u5fc3" },
    { view: "ai", label: "\u7528\u4f8b\u751f\u6210" },
    { view: "testcases", label: "\u7528\u4f8b\u8bc4\u5ba1" },
    { view: "testcases", label: "\u6d4b\u8bd5\u7528\u4f8b" },
    { view: "bugs", label: "\u7f3a\u9677\u7ba1\u7406" },
    { view: "settings", label: "\u7cfb\u7edf\u7ba1\u7406" },
  ]);
});
```

- [ ] **Step 2: Run the targeted test file and verify RED**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL only in `primary rail keeps the approved navigation order`; the actual sequence places `{ view: "tasks", label: "任务中心" }` after `{ view: "bugs", label: "缺陷管理" }`.

- [ ] **Step 3: Move the existing task-center button block**

In `frontend/index.html`, remove the existing block from its current position after the `data-view="bugs"` button and insert that same complete block immediately after the closing tag of the `data-view="projects"` button:

```html
          <button class="rail-item" data-view="tasks" type="button" title="任务中心">
            <span class="rail-symbol" aria-hidden="true">
              <svg class="nav-icon nav-icon-tasks" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.2" class="nav-icon-accent"/><path d="M12 4V2.5M12 21.5V20M4 12H2.5M21.5 12H20"/>
              </svg>
            </span>
            <span class="rail-label">任务中心</span>
          </button>
```

The surrounding DOM order must now be:

```text
dashboard → projects → tasks → ai → testcase-review → testcases → bugs → settings
```

Do not change any attribute, SVG path, label, whitespace-sensitive text content, or event-binding code inside the moved button.

- [ ] **Step 4: Re-run the targeted test file and verify GREEN**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: PASS with zero failures, including `primary rail keeps the approved navigation order` and the existing navigation-hook test.

- [ ] **Step 5: Run the full frontend test suite**

Run:

```powershell
node --test frontend/tests/*.test.mjs
```

Expected: all tests PASS; no failures, uncaught exceptions, or warnings introduced by this change.

- [ ] **Step 6: Review the navigation order and test diff**

Run:

```powershell
$html = Get-Content -LiteralPath frontend/index.html -Raw
$railNav = [regex]::Match($html, '<nav class="rail-nav">([\s\S]*?)</nav>').Groups[1].Value
[regex]::Matches($railNav, 'data-(?:view|view-shortcut)="([^"]+)"') | ForEach-Object { $_.Groups[1].Value }
git diff --check -- frontend/tests/ui-design-system.test.mjs
git diff -- frontend/tests/ui-design-system.test.mjs
```

Expected: the printed values are `dashboard`, `projects`, `tasks`, `ai`, `testcases`, `testcases`, `bugs`, and `settings` in that order; the tracked test diff contains only the new order regression test and has no whitespace errors. `frontend/index.html` is untracked before this change, so a normal unstaged Git diff cannot isolate its moved block; inspect the surrounding project/task/AI excerpt directly and rely on the failing-then-passing order test for the behavioral delta.

- [ ] **Step 7: Commit the tested navigation reorder**

```powershell
git add frontend/index.html frontend/tests/ui-design-system.test.mjs
git diff --cached --check
git diff --cached --stat
git commit -m "fix: move task center below project management"
```

Expected: the cached diff has no whitespace errors. The staged stat shows `frontend/index.html` as a newly tracked existing source file and `frontend/tests/ui-design-system.test.mjs` as modified; the resulting commit contains the reordered HTML and its regression test.

### Task 2: Verify the navigation visually and interactively

**Files:**
- Verify only: `frontend/index.html`
- No file changes expected

- [ ] **Step 1: Confirm the local application is available**

Run:

```powershell
Invoke-RestMethod http://localhost:8080/api/v1/health
```

Expected: HTTP 200 health data. If the server is not running, start the existing local backend from `backend/` with `go run ./cmd/server`, wait for the listening message, then repeat the health request.

- [ ] **Step 2: Verify the expanded primary rail**

Open `http://localhost:8080` in the in-app browser, sign in with the existing local account if required, and inspect the primary rail.

Expected visible order:

```text
工作台 → 项目管理 → 任务中心 → 用例生成 → 用例评审 → 测试用例 → 缺陷管理 → 系统管理
```

Confirm “任务中心” is directly adjacent to and below “项目管理”; its icon, height, spacing, hover style, and label match the unchanged navigation-item contract.

- [ ] **Step 3: Verify task-center navigation behavior**

Click “任务中心”.

Expected: the task list workspace opens, the task-center item receives the active state, and its middle context tree remains unchanged.

- [ ] **Step 4: Verify the collapsed primary rail**

Use the existing rail-collapse control.

Expected: the task-center target remains the third navigation icon after 工作台 and 项目管理; clicking it still opens the task list, and no icon overlaps or vertical overflow appears.

- [ ] **Step 5: Confirm verification did not modify files**

Run:

```powershell
git status --short -- frontend/index.html frontend/tests/ui-design-system.test.mjs
```

Expected: no new changes after the implementation commit.
