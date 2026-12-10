# Settings Sidebar Group Spacing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Increase the vertical separation before “通知设置” and “高级设置” so the system-management sidebar matches the task-center grouping rhythm without changing menu sizing or behavior.

**Architecture:** Keep the existing HTML and sidebar component structure. Guard the required spacing through the existing source-level UI design-system test, then make the smallest CSS-only change to the system-settings divider and advanced heading overrides.

**Tech Stack:** HTML/CSS, Node.js built-in test runner (`node:test`)

---

## File Structure

- Modify `frontend/tests/ui-design-system.test.mjs`: replace the regression contract that currently requires zero group spacing with assertions for the approved `12px` divider rhythm and `4px` heading top margin.
- Modify `frontend/styles-ui-system.css`: update only the system-settings divider margin and advanced-settings heading override.

### Task 1: Lock and implement the approved system-settings group spacing

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:1551-1581`
- Modify: `frontend/styles-ui-system.css:769-815`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Replace the old zero-gap test with the failing spacing contract**

Replace the test named `system settings dividers do not leave a trailing section gap` with:

```js
test("system settings group dividers match the task-center spacing rhythm", () => {
  const dividerBlocks = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme .settings-structure-divider",
  );
  assert.ok(
    dividerBlocks.some((block) => declarationValue(block, "margin") === "12px 8px"),
    "system-settings dividers must leave 12px above and below each group boundary",
  );

  const sectionSelectors = [
    "body.ui-a-theme:not(.is-login)[data-active-view=\"settings\"] .side-panel .settings-structure-section",
    "body.ui-a-theme:not(.is-login)[data-active-view=\"settings\"] .side-panel .notification-settings-section",
    "body.ui-a-theme:not(.is-login)[data-active-view=\"settings\"] .side-panel .advanced-settings-section",
  ];
  const blocksBySelector = sectionSelectors.map((selector) => declarationsForExactSelector(uncommentedSystemCss, selector));

  assert.ok(
    blocksBySelector[0].some((block) => declarationValue(block, "padding-bottom") === "0"),
    "the system configuration section must not stack default padding onto the divider spacing",
  );
  assert.ok(
    blocksBySelector[1].some((block) =>
      declarationValue(block, "padding-top") === "0" && declarationValue(block, "padding-bottom") === "0"),
    "the notification section must not stack default padding onto either divider",
  );
  assert.ok(
    blocksBySelector[2].some((block) => declarationValue(block, "padding-top") === "0"),
    "advanced settings must rely on the divider and heading margins for its group spacing",
  );

  const advancedHeadingBlocks = declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme:not(.is-login)[data-active-view=\"settings\"] .side-panel .advanced-settings-section .settings-section-heading",
  );
  assert.ok(
    advancedHeadingBlocks.some((block) => declarationValue(block, "margin-top") === "4px"),
    "the advanced-settings heading must restore the shared 4px top margin",
  );
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="system settings group dividers match" frontend\tests\ui-design-system.test.mjs
```

Expected: FAIL with `system-settings dividers must leave 12px above and below each group boundary` because the current divider margin is `12px 8px 0`.

- [ ] **Step 3: Make the minimal CSS change**

In `frontend/styles-ui-system.css`, keep the section padding overrides unchanged and update the following declarations:

```css
body.ui-a-theme:not(.is-login)[data-active-view="settings"] .side-panel .advanced-settings-section .settings-section-heading {
  margin-top: 4px;
}

body.ui-a-theme .settings-structure-divider {
  width: auto;
  height: 1px;
  margin: 12px 8px;
  background: var(--ui-border);
}
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="system settings group dividers match" frontend\tests\ui-design-system.test.mjs
```

Expected: PASS with `fail 0`.

- [ ] **Step 5: Run the complete frontend regression suite**

Run:

```powershell
node --test frontend\tests\ui-design-system.test.mjs frontend\tests\login-tech-background.test.mjs
```

Expected: all tests pass with `fail 0`.

- [ ] **Step 6: Review the final diff for scope compliance**

Run:

```powershell
git diff -- frontend/tests/ui-design-system.test.mjs frontend/styles-ui-system.css
```

Expected: only the spacing regression test, divider margin, and advanced-heading top margin changed; no HTML, width, menu-height, color, or interaction code changed.

- [ ] **Step 7: Commit the implementation**

```powershell
git add frontend/tests/ui-design-system.test.mjs frontend/styles-ui-system.css
git commit -m "fix: increase settings sidebar group spacing"
```
