# Bug Rich Text Toolbar Final Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the defect rich-text font picker default to blackface without wrapping four-character labels, remove the duplicate color-icon underlines, and invalidate the stale asset cache that still exposes the removed line-height control.

**Architecture:** Keep the existing toolbar renderer, font allowlist, color menus, and historical line-height compatibility. Change one toolbar default, the final scoped toolbar CSS, and the shared frontend cache token. Lock each behavior with the existing Node fake-DOM and CSS cascade tests before changing production files.

**Tech Stack:** Vanilla JavaScript, scoped CSS, HTML module entry points, Node.js built-in test runner.

---

## Safety and file map

- `frontend/bug-rich-text.js`: toolbar defaults and SVG markup.
- `frontend/styles-ui-system.css`: final font-trigger geometry and removal of the obsolete color-trigger pseudo-element bars.
- `frontend/app.js`: cache-busted local module imports.
- `frontend/index.html`: cache-busted CSS and application entry assets.
- `frontend/tests/bug-rich-text.test.mjs`: real toolbar default/menu behavior.
- `frontend/tests/ui-design-system.test.mjs`: final CSS cascade and unified cache-token contracts.
- The workspace already contains user-owned modified/untracked files. Use `apply_patch`, do not reset or replace files, and do not stage or commit source changes.
- Preserve the `link`, `line-height`, and `fullscreen` dispatcher/sanitizer compatibility paths even though their toolbar controls are absent.

## Task 1: Default the font picker to blackface

**Files:**

- Modify: `frontend/tests/bug-rich-text.test.mjs`
- Modify: `frontend/bug-rich-text.js`

- [ ] **Step 1: Write the failing behavior assertions**

In the existing `replaces the font select with the reference Chinese and English font menu` test, replace the initial PingFang expectations with:

```js
assert.equal(font.tagName, "BUTTON");
assert.equal(font.textContent, "黑体");
assert.equal(font.value, "SimHei");
assert.equal(font.getAttribute("aria-haspopup"), "menu");
assert.equal(menu.hasAttribute("hidden"), true);
assert.equal(options.find((option) => option.value === "SimHei").getAttribute("aria-checked"), "true");
assert.equal(options.find((option) => option.value === "PingFang SC").getAttribute("aria-checked"), "false");
```

Keep the exact options-array assertion unchanged so no font option is removed.

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="replaces the font select" frontend/tests/bug-rich-text.test.mjs
```

Expected: failure showing the current initial label/value is `苹果苹方` / `PingFang SC`, not `黑体` / `SimHei`.

- [ ] **Step 3: Change only the toolbar default**

In the `font-picker` entry of `TOOLBAR_CONTROLS`, change:

```js
defaultValue: "PingFang SC",
```

to:

```js
defaultValue: "SimHei",
```

Do not reorder or remove `FONT_FAMILY_OPTIONS`, and do not change `FONT_FAMILIES` or sanitizer behavior.

- [ ] **Step 4: Run syntax and behavior tests for GREEN**

Run:

```powershell
node --check frontend/bug-rich-text.js
node --test --test-name-pattern="replaces the font select|simplified toolbar" frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/bug-rich-text.test.mjs
```

Expected: syntax exit code 0 and all rich-text tests pass.

- [ ] **Checkpoint: Verify the intended files only**

Run:

```powershell
git diff --check -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
git status --short -- frontend/bug-rich-text.js frontend/tests/bug-rich-text.test.mjs
```

Expected: no whitespace errors; files remain unstaged.

## Task 2: Keep one accent line per color icon and one line per font label

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Add failing final-cascade contracts**

In the balanced toolbar test, update the font-trigger width expectation and add no-wrap assertions:

```js
const fontTriggerSelector = "body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-font-trigger";
const fontTriggerFinal = declarationsForExactSelector(uncommentedSystemCss, fontTriggerSelector).at(-1);
assert.equal(declarationValue(fontTriggerFinal, "width"), "78px");
assert.equal(declarationValue(fontTriggerFinal, "min-width"), "78px");
assert.equal(declarationValue(fontTriggerFinal, "white-space"), "nowrap");
```

In the color-trigger test, require the SVG accent rules to remain and the two legacy pseudo-element selectors to be absent:

```js
assert.deepEqual(
  declarationsForExactSelector(
    uncommentedSystemCss,
    "body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-color-trigger::after",
  ),
  [],
);
assert.deepEqual(
  declarationsForExactSelector(
    uncommentedSystemCss,
    'body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-color-trigger[data-rich-text-action="highlight"]::after',
  ),
  [],
);
assert.match(systemCss, /data-rich-text-action="text-color"[^}]*\.bug-rich-text-icon-accent[^}]*stroke\s*:\s*#ef4444/s);
assert.match(systemCss, /data-rich-text-action="highlight"[^}]*\.bug-rich-text-icon-accent[^}]*stroke\s*:\s*#facc15/s);
```

- [ ] **Step 2: Run the focused UI tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="balanced defect toolbar|colors use borderless" frontend/tests/ui-design-system.test.mjs
```

Expected: failures showing the font trigger still resolves to 68px without a final no-wrap declaration and the two `::after` selectors still exist.

- [ ] **Step 3: Apply the minimal CSS change**

Change the final font-trigger rule to:

```css
body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-font-trigger {
  width: 78px;
  min-width: 78px;
  white-space: nowrap;
}
```

Delete these complete legacy blocks:

```css
body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-color-trigger::after {
  position: absolute;
  right: 18px;
  bottom: 3px;
  left: 6px;
  height: 2px;
  border-radius: 1px;
  background: var(--bug-rich-text-selected-color, #1f2937);
  content: "";
}

body.ui-a-theme .bug-rich-text-toolbar .bug-rich-text-color-trigger[data-rich-text-action="highlight"]::after {
  right: 18px;
  left: 6px;
  background: var(--bug-rich-text-selected-color, #fff3bf);
}
```

Keep the SVG `.bug-rich-text-icon-accent` rules and their red/yellow strokes unchanged. Do not add a replacement pseudo-element.

- [ ] **Step 4: Run focused and full UI tests for GREEN**

Run:

```powershell
node --test --test-name-pattern="balanced defect toolbar|colors use borderless" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: focused tests and the full UI suite pass.

- [ ] **Checkpoint: Audit duplicate underline selectors**

Run:

```powershell
rg -n "bug-rich-text-color-trigger.*::after|bug-rich-text-icon-accent|bug-rich-text-font-trigger" frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff --check -- frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: no color-trigger `::after` production selectors; two SVG accent color rules remain; no whitespace errors.

## Task 3: Publish a fresh unified asset version

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`

- [ ] **Step 1: Change the cache-contract expectations first**

In `frontend/tests/ui-design-system.test.mjs`, replace every cache-token expectation for:

```text
20260819-bug-action-width-key-v4
```

with:

```text
20260820-bug-toolbar-final-polish-v1
```

Add an explicit stale-token assertion to the unified asset-version test:

```js
assert.doesNotMatch(html, /20260819-bug-action-width-key-v4/);
assert.doesNotMatch(appJs, /20260819-bug-action-width-key-v4/);
```

Keep the existing checks that all local stylesheet links, the app entry, and all three local module imports share one token.

- [ ] **Step 2: Run cache tests and verify RED**

Run:

```powershell
node --test --test-name-pattern="cache contract|cache version|entry asset" frontend/tests/ui-design-system.test.mjs
```

Expected: failures because `frontend/index.html` and `frontend/app.js` still publish `20260819-bug-action-width-key-v4`.

- [ ] **Step 3: Update the two production entry files**

In `frontend/index.html`, replace every local asset query token:

```text
v=20260819-bug-action-width-key-v4
```

with:

```text
v=20260820-bug-toolbar-final-polish-v1
```

This includes `styles.css`, `styles-v2.css`, `styles-ui-system.css`, `styles-global-date-panel.css`, `styles-date-reminder-toasts.css`, and `app.js`.

In the three local imports at the top of `frontend/app.js`, apply the same replacement:

```js
import { createGlobalDatePanel } from "./global-date-panel.js?v=20260820-bug-toolbar-final-polish-v1";
import { mountDateReminderToasts } from "./date-reminder-toasts.js?v=20260820-bug-toolbar-final-polish-v1";
import { bugRichTextToPlainText, createBugRichTextEditor, normalizeBugRichText } from "./bug-rich-text.js?v=20260820-bug-toolbar-final-polish-v1";
```

- [ ] **Step 4: Run cache and full UI tests for GREEN**

Run:

```powershell
node --test --test-name-pattern="cache contract|cache version|entry asset" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: all cache-token and UI tests pass, with zero old-token matches in the two production entry files.

- [ ] **Checkpoint: Verify the published token**

Run:

```powershell
rg -n "20260819-bug-action-width-key-v4|20260820-bug-toolbar-final-polish-v1" frontend/index.html frontend/app.js
git diff --check -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: only the new token appears in `index.html` and `app.js`; no whitespace errors.

## Task 4: Full regression and visual acceptance

**Files:**

- Verify: `frontend/bug-rich-text.js`
- Verify: `frontend/styles-ui-system.css`
- Verify: `frontend/app.js`
- Verify: `frontend/index.html`
- Verify: `frontend/tests/bug-rich-text.test.mjs`
- Verify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Run the complete fresh verification gate**

Run:

```powershell
node --check frontend/bug-rich-text.js
node --check frontend/app.js
node --test frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/*.test.mjs
git diff --check
git diff --cached --name-only
```

Expected: both syntax checks succeed; all test suites pass; diff-check has no errors; no source file is staged.

- [ ] **Step 2: Verify the served assets use the fresh version**

With the existing local service running at `http://127.0.0.1:8080`, verify:

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/ | Select-Object StatusCode
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/app.js | Select-Object StatusCode
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/bug-rich-text.js | Select-Object StatusCode
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/styles-ui-system.css | Select-Object StatusCode
```

Expected: all return HTTP 200. Inspect the served HTML and app module to confirm the new token is present.

- [ ] **Step 3: Perform authenticated browser QA when available**

Open the defect creation modal and verify:

- initial font label is `黑体`;
- selecting `微软雅黑` or `苹果苹方` keeps all four characters on one line;
- the text-color A has exactly one red underline;
- the highlighter has exactly one yellow underline;
- no `1.1` line-height control, link control, or fullscreen control appears;
- the toolbar remains one line and the remaining menus still open, close, portal, and restore focus correctly.

Capture a fresh screenshot. If authentication is still unavailable, report that exact external blocker and do not claim visual verification.

- [ ] **Step 4: Final read-only review and workspace audit**

Review the four production files and two tests against `docs/superpowers/specs/2026-08-20-bug-rich-text-toolbar-final-polish-design.md`, then run:

```powershell
git status --short
git diff --check
```

Expected: no unrelated files were modified by this implementation and no source changes were staged or committed.
