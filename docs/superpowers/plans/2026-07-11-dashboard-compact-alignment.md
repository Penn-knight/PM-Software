# Dashboard Compact Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce dashboard card height by about 20%, remove the inherited blank strip above widget headers, and align every header control vertically.

**Architecture:** Keep GridStack layout data and widget templates intact. Reduce the GridStack pixel row height in JavaScript, then add dashboard-scoped overrides in the final A-theme stylesheet so the shared panel system remains unchanged on every other page.

**Tech Stack:** Vanilla JavaScript, GridStack, HTML/CSS, Node.js `node:test` contract tests.

---

### Task 1: Add the dashboard compact-layout contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add one failing dashboard layout test**

Append this test after the contrast test and before the general token test:

```js
test("dashboard widgets use compact rows with flush aligned headers", () => {
  const issues = [];
  const initDashboardGridSource = stripJsNonCode(extractFunctionBody(
    appJs,
    /\bfunction\s+initDashboardGrid\s*\(\s*\)\s*\{/,
  ));

  if (!/\bcellHeight\s*:\s*96\b/.test(initDashboardGridSource)) {
    issues.push("dashboard GridStack cellHeight must be 96");
  }

  const widgetDeclarations = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme.is-dashboard .dashboard-widget",
  );
  if (!widgetDeclarations.some((block) =>
    /(?:^|;)\s*padding\s*:\s*0(?:px)?\s*(?:;|$)/i.test(block))) {
    issues.push("dashboard widgets must remove inherited panel padding");
  }

  const headerDeclarations = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme.is-dashboard .dashboard-widget .panel-head",
  );
  const hasAlignedHeader = headerDeclarations.some((block) =>
    /(?:^|;)\s*height\s*:\s*56px\s*(?:;|$)/i.test(block) &&
    /(?:^|;)\s*min-height\s*:\s*56px\s*(?:;|$)/i.test(block) &&
    /(?:^|;)\s*margin\s*:\s*0(?:px)?\s*(?:;|$)/i.test(block) &&
    /(?:^|;)\s*padding\s*:\s*0\s+16px\s*(?:;|$)/i.test(block) &&
    /(?:^|;)\s*align-items\s*:\s*center\s*(?:;|$)/i.test(block));
  if (!hasAlignedHeader) {
    issues.push("dashboard headers must be 56px, flush, padded 0 16px, and centered");
  }

  const bodyDeclarations = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme.is-dashboard .dashboard-widget > :not(.panel-head)",
  );
  const hasFlexibleBody = bodyDeclarations.some((block) =>
    /(?:^|;)\s*flex\s*:\s*1\s+1\s+auto\s*(?:;|$)/i.test(block) &&
    /(?:^|;)\s*min-height\s*:\s*0(?:px)?\s*(?:;|$)/i.test(block) &&
    /(?:^|;)\s*height\s*:\s*auto\s*!important\s*(?:;|$)/i.test(block));
  if (!hasFlexibleBody) {
    issues.push("dashboard widget bodies must flex without the legacy calculated height");
  }

  const handleDeclarations = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme.is-dashboard .dashboard-widget .widget-handle",
  );
  if (!handleDeclarations.some((block) =>
    /(?:^|;)\s*margin-top\s*:\s*0(?:px)?\s*!important\s*(?:;|$)/i.test(block))) {
    issues.push("dashboard drag handles must remove the inline top offset");
  }

  assert.deepEqual(issues, [], issues.join("; "));
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 9 tests total, 8 pass and the new dashboard test fails. The failure must report the missing `cellHeight: 96` and dashboard-scoped CSS declarations, not a syntax or file-read error.

### Task 2: Implement the compact GridStack row height

**Files:**
- Modify: `frontend/app.js:4528-4534`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Change the GridStack row height**

Change only this option in `initDashboardGrid()`:

```js
dashboardGrid = GridStack.init({
  column: 12,
  cellHeight: 96,
  margin: 6,
  handle: '.widget-handle',
  animate: false,
  resizable: { handles: 'e, se, s, sw, w' }
}, container);
```

Do not change the default `x/y/w/h` layout or clear `dashboardGridStackLayout`; saved layouts must remain valid.

- [ ] **Step 2: Run the focused test**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: the new test still fails only for missing CSS declarations; the row-height issue is absent from the failure message.

### Task 3: Remove inherited widget whitespace and align headers

**Files:**
- Modify: `frontend/styles-ui-system.css:717-725`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add dashboard-scoped widget overrides**

Append these rules after the existing dashboard widget rules and before login integration:

```css
body.ui-a-theme.is-dashboard .dashboard-widget {
  padding: 0;
}

body.ui-a-theme.is-dashboard .dashboard-widget .panel-head {
  flex: 0 0 56px;
  min-height: 56px;
  height: 56px;
  margin: 0;
  padding: 0 16px;
  align-items: center;
}

body.ui-a-theme.is-dashboard .dashboard-widget .panel-head > div:first-child {
  align-items: center !important;
}

body.ui-a-theme.is-dashboard .dashboard-widget .widget-handle {
  margin-top: 0 !important;
}

body.ui-a-theme.is-dashboard .dashboard-widget > :not(.panel-head) {
  flex: 1 1 auto;
  min-height: 0;
  height: auto !important;
  margin: 12px 16px 16px;
}
```

These rules remove the inherited `18px` panel padding, eliminate the `14px` header margin, override the templates' inline drag-handle offset, and replace inline `calc(100% - 68px)` heights with a flexible content region.

- [ ] **Step 2: Run the focused test and verify GREEN**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: 9/9 pass.

- [ ] **Step 3: Run all frontend tests and syntax validation**

Run:

```powershell
node --test frontend/tests/*.test.mjs
node --check frontend/app.js
```

Expected: 16/16 tests pass and `node --check` exits with code 0.

### Task 4: Verify the real dashboard layout

**Files:**
- Verify: `frontend/app.js`
- Verify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Reload the real dashboard**

Open `http://localhost:8080/`, switch to 工作台, and reload so GridStack reinitializes with `cellHeight: 96`.

- [ ] **Step 2: Check computed geometry**

Verify all four default widgets:

- `.dashboard-widget` and `.panel-head` have the same top coordinate; the former 18px blank strip is gone.
- Every `.panel-head` is 56px high.
- Drag handle and title centers differ by no more than 1px.
- Default GridStack height is 960px rather than 1200px when the saved/default layout spans 10 rows.
- Work card height is 384px and three-row cards are 288px before GridStack's 6px content inset.
- Widget bodies remain visible and scroll internally when content exceeds the available height.

- [ ] **Step 3: Capture a final screenshot and inspect console output**

Confirm the blank header strips are gone, the four headings align, no content is clipped, and the page console has no new warnings or errors.

## Repository handling

Do not run `git add`, `git commit`, create branches, or push. The user explicitly requires keeping this as a desktop folder outside the repository workflow.
