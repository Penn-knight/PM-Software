# Global Compact Dropdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace every non-date single-select and multi-select popup with one compact 128–180px dropdown presentation while preserving native form values and existing business events.

**Architecture:** Add a standalone `compact-dropdown.js` progressive-enhancement module. It keeps each native `<select>` as the authoritative control, renders an accessible trigger plus body-level listbox, synchronizes selection through native `input` and `change` events, and observes dynamically inserted controls. Inventory every existing custom dropdown and attach the shared menu/option contract classes to its current business markup so appearance and interaction remain centralized without replacing working page logic.

**Tech Stack:** ES modules, DOM APIs, MutationObserver, HTML/CSS, Node.js built-in test runner, in-app browser verification.

---

### Task 1: Define eligibility and option-state contracts

**Files:**
- Create: `frontend/compact-dropdown.js`
- Create: `frontend/tests/compact-dropdown.test.mjs`

- [ ] **Step 1: Write failing tests for enhancement scope and date exclusions**

```js
import assert from "node:assert/strict";
import test from "node:test";
import { compactDropdownOptions, shouldEnhanceCompactDropdown } from "../compact-dropdown.js";

const selectStub = ({ hidden = false, ariaHidden = null, ignored = false, dateScope = false } = {}) => ({
  hidden,
  matches: selector => selector === "select" || (ignored && selector.includes("data-compact-dropdown-ignore")),
  getAttribute: name => name === "aria-hidden" ? ariaHidden : null,
  closest: selector => dateScope && selector.includes("data-global-date-panel") ? {} : null,
});

test("compact dropdown enhances ordinary selects and excludes dates or hidden sources", () => {
  assert.equal(shouldEnhanceCompactDropdown(selectStub()), true);
  assert.equal(shouldEnhanceCompactDropdown(selectStub({ hidden: true })), false);
  assert.equal(shouldEnhanceCompactDropdown(selectStub({ ariaHidden: "true" })), false);
  assert.equal(shouldEnhanceCompactDropdown(selectStub({ ignored: true })), false);
  assert.equal(shouldEnhanceCompactDropdown(selectStub({ dateScope: true })), false);
});

test("compact dropdown option records preserve disabled and selected state", () => {
  const records = compactDropdownOptions({ multiple: true, options: [
    { value: "a", textContent: "待处理", selected: true, disabled: false },
    { value: "b", textContent: "关闭", selected: false, disabled: true },
  ] });
  assert.deepEqual(records, [
    { value: "a", label: "待处理", selected: true, disabled: false },
    { value: "b", label: "关闭", selected: false, disabled: true },
  ]);
});
```

- [ ] **Step 2: Run the new test and verify RED**

Run: `node --test frontend/tests/compact-dropdown.test.mjs`

Expected: FAIL because `frontend/compact-dropdown.js` does not exist.

- [ ] **Step 3: Implement the pure eligibility and option helpers**

```js
const DATE_DROPDOWN_SCOPE = [
  "[data-global-date-panel]",
  "[data-date-panel]",
  ".global-date-panel",
  ".date-panel",
  ".calendar-popover",
].join(",");

export function shouldEnhanceCompactDropdown(select) {
  if (!select?.matches?.("select")) return false;
  if (select.hidden || select.getAttribute?.("aria-hidden") === "true") return false;
  if (select.matches("[data-compact-dropdown-ignore]")) return false;
  return !select.closest?.(DATE_DROPDOWN_SCOPE);
}

export function compactDropdownOptions(select) {
  return [...(select?.options || [])].map(option => ({
    value: String(option.value ?? ""),
    label: String(option.textContent ?? "").trim(),
    selected: Boolean(option.selected),
    disabled: Boolean(option.disabled),
  }));
}
```

- [ ] **Step 4: Run the helper tests and verify GREEN**

Run: `node --test frontend/tests/compact-dropdown.test.mjs`

Expected: PASS.

### Task 2: Implement progressive enhancement and native synchronization

**Files:**
- Modify: `frontend/compact-dropdown.js`
- Modify: `frontend/tests/compact-dropdown.test.mjs`

- [ ] **Step 1: Add failing source-contract tests for single, multiple, outside-click, keyboard, and observation behavior**

```js
import { readFileSync } from "node:fs";
const moduleSource = readFileSync(new URL("../compact-dropdown.js", import.meta.url), "utf8");

test("compact dropdown owns native event synchronization and lifecycle", () => {
  assert.match(moduleSource, /dispatchEvent\(new Event\("input", \{ bubbles: true \}\)\)/);
  assert.match(moduleSource, /dispatchEvent\(new Event\("change", \{ bubbles: true \}\)\)/);
  assert.match(moduleSource, /select\.multiple/);
  assert.match(moduleSource, /MutationObserver/);
  assert.match(moduleSource, /pointerdown/);
  assert.match(moduleSource, /Escape/);
  assert.match(moduleSource, /ArrowDown/);
  assert.match(moduleSource, /ArrowUp/);
});
```

- [ ] **Step 2: Run the lifecycle test and verify RED**

Run: `node --test --test-name-pattern="native event synchronization" frontend/tests/compact-dropdown.test.mjs`

Expected: FAIL because mounting and interaction logic is absent.

- [ ] **Step 3: Implement `mountCompactDropdowns`**

Implement these exported and internal contracts in `frontend/compact-dropdown.js`:

```js
export function mountCompactDropdowns(root = document) {
  const enhanced = new WeakMap();
  let openController = null;

  const scan = scope => {
    if (shouldEnhanceCompactDropdown(scope)) enhance(scope);
    scope.querySelectorAll?.("select").forEach(select => {
      if (shouldEnhanceCompactDropdown(select) && !enhanced.has(select)) enhance(select);
    });
  };

  const observer = new MutationObserver(records => records.forEach(record => {
    record.addedNodes.forEach(node => node.nodeType === 1 && scan(node));
  }));
  scan(root);
  observer.observe(root.documentElement || root, { childList: true, subtree: true });
  return () => { openController?.close(); observer.disconnect(); };
}
```

`enhance(select)` must:

- add `compact-dropdown__native` to the source select without changing its name, required, disabled, or multiple attributes;
- insert `.compact-dropdown`, `.compact-dropdown__trigger`, and a body-level `.compact-dropdown__menu[role=listbox]`;
- render `.compact-dropdown__option[role=option]` buttons from `compactDropdownOptions(select)`;
- use `.compact-dropdown__check` for a single-select checkmark and `.compact-dropdown__checkbox` for multi-select state;
- update native option selection, then dispatch bubbling `input` and `change` events;
- close a single-select after selection and keep a multi-select open;
- close on outside `pointerdown` or `Escape` and return focus to the trigger;
- support `ArrowDown`, `ArrowUp`, `Home`, `End`, `Enter`, and Space;
- refresh its label, options, disabled state, and required state on source `change`, form `reset`, and option mutations;
- position the menu with `position: fixed` below the trigger, flipping above only when the viewport has insufficient space.

- [ ] **Step 4: Run module tests and verify GREEN**

Run: `node --test frontend/tests/compact-dropdown.test.mjs`

Expected: PASS.

### Task 3: Integrate the module without touching date controls

**Files:**
- Modify: `frontend/app.js:1-4`
- Modify: `frontend/app.js` near `initDashboardGrid();`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add failing integration assertions**

```js
test("the app mounts one global compact dropdown enhancer", () => {
  assert.match(appJs, /import \{ mountCompactDropdowns \} from "\.\/compact-dropdown\.js\?v=/);
  assert.match(appJs, /mountCompactDropdowns\(document\)/);
  assert.doesNotMatch(appJs, /mountCompactDropdowns\([^)]*globalDatePanel/);
});
```

- [ ] **Step 2: Run the integration test and verify RED**

Run: `node --test --test-name-pattern="mounts one global compact dropdown" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the enhancer is not imported or mounted.

- [ ] **Step 3: Import and mount once**

At the top of `frontend/app.js` add:

```js
import { mountCompactDropdowns } from "./compact-dropdown.js?v=20260825-global-compact-dropdown-v1";
```

Before `initDashboardGrid();` add:

```js
mountCompactDropdowns(document);
```

- [ ] **Step 4: Run the integration and module tests**

Run: `node --test frontend/tests/compact-dropdown.test.mjs --test-name-pattern="mounts one global compact dropdown" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 4: Apply one narrow visual contract to native and existing custom dropdowns

**Files:**
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Add a failing style contract test**

```js
test("non-date dropdown menus use the shared narrow visual contract", () => {
  assert.match(systemCss, /Global compact dropdown contract/);
  assert.match(systemCss, /\.compact-dropdown__menu[\s\S]*?width:\s*max-content;[\s\S]*?min-width:\s*128px;[\s\S]*?max-width:\s*min\(180px,\s*calc\(100vw - 16px\)\)/);
  assert.match(systemCss, /\.compact-dropdown__option[\s\S]*?min-height:\s*32px;[\s\S]*?padding:\s*0 8px/);
  assert.doesNotMatch(systemCss, /\.global-date-panel[^{}]*compact-dropdown/);
});
```

- [ ] **Step 2: Run the style test and verify RED**

Run: `node --test --test-name-pattern="shared narrow visual contract" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the contract is absent.

- [ ] **Step 3: Inventory every non-date custom dropdown before styling**

Run:

```powershell
rg -n 'role="(listbox|menu)"|class(Name)?=.*(menu|dropdown|popover|picker)' frontend/app.js frontend/index.html
```

Build a checked list in the implementation notes of every popup selector found. Explicitly exclude date/time/calendar selectors and confirm each remaining selector either receives the shared structural classes (`compact-dropdown__menu`, `compact-dropdown__option`) in its renderer or is named in the compatibility selector block. Do not rely only on the examples listed below.

- [ ] **Step 4: Add final shared styles**

Append a `/* Global compact dropdown contract */` block to `frontend/styles-ui-system.css` with:

```css
body.ui-a-theme .compact-dropdown { position: relative; display: inline-flex; max-width: 100%; }
body.ui-a-theme .compact-dropdown__native { position: absolute !important; width: 1px !important; height: 1px !important; opacity: 0 !important; pointer-events: none !important; }
body.ui-a-theme .compact-dropdown__trigger { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 30px; padding: 0 8px; color: #111827; font: inherit; background: #fff; border: 1px solid #d6deea; border-radius: 4px; }
body.ui-a-theme .compact-dropdown__menu { position: fixed; z-index: 1200; display: grid; width: max-content; min-width: 128px; max-width: min(180px, calc(100vw - 16px)); padding: 4px 0; overflow: auto; background: #fff; border: 1px solid #d6deea; border-radius: 4px; box-shadow: 0 5px 14px rgb(24 45 76 / 16%); }
body.ui-a-theme .compact-dropdown__menu[hidden] { display: none; }
body.ui-a-theme .compact-dropdown__option { display: flex; align-items: center; justify-content: space-between; min-height: 32px; padding: 0 8px; gap: 10px; color: #111827; font-family: "Microsoft YaHei", "微软雅黑", sans-serif; background: transparent; border: 0; }
body.ui-a-theme .compact-dropdown__option:hover,
body.ui-a-theme .compact-dropdown__option:focus-visible { background: #f3f4f6; outline: 0; }
```

Update existing non-date custom renderers to emit the shared menu and option classes while retaining their feature-specific classes. At minimum, verify `.task-status-menu`, `.task-priority-menu`, `.task-sort-menu`, `.task-group-menu`, `.task-filter-dropdown`, `.task-detail-header-status-menu`, `.task-detail-priority-picker-menu`, `.task-detail-assignee-picker-popover`, `.task-detail-follower-picker`, `.bug-table-platform-menu`, and `.bug-create-assignee-popover`, plus every additional selector found by the inventory command. Date/time/calendar renderers must not receive these classes.

- [ ] **Step 5: Add source-contract coverage for the complete inventory**

Add a test that extracts the inventoried non-date popup selectors from their renderers and asserts each uses `compact-dropdown__menu` and `compact-dropdown__option`. Add negative assertions that `.global-date-panel`, date-range panels, time panels, and `data-global-date-trigger` renderers do not use either shared class.

- [ ] **Step 6: Run focused style and interaction tests**

Run: `node --test --test-name-pattern="compact dropdown|dropdown menus use|task center status|defect platform" frontend/tests/ui-design-system.test.mjs frontend/tests/compact-dropdown.test.mjs`

Expected: PASS.

### Task 5: Version assets and verify the running application

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Change the shared cache token**

Replace `20260825-shared-tag-style-v1` with `20260825-global-compact-dropdown-v1` in `frontend/index.html`, `frontend/app.js`, and `frontend/tests/ui-design-system.test.mjs`. Ensure the new `compact-dropdown.js` import uses the identical token.

- [ ] **Step 2: Run focused and complete frontend tests**

Run: `node --test frontend/tests/compact-dropdown.test.mjs frontend/tests/ui-design-system.test.mjs`

Expected: all new dropdown tests pass; report the existing global-date-panel width assertion separately if it remains the only unrelated failure.

- [ ] **Step 3: Verify representative controls in the browser**

On `http://localhost:8080/`, verify one static single-select, one dynamic table editor, one multi-select, and one existing custom status menu. For each, inspect computed menu width, option height, selected indicator, outside-click close behavior, and native value synchronization. Confirm the date panel markup and computed styles are unchanged.

- [ ] **Step 4: Check whitespace and changed-file scope**

Run: `git diff --check -- frontend/compact-dropdown.js frontend/tests/compact-dropdown.test.mjs frontend/styles-ui-system.css frontend/app.js frontend/index.html frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0.

- [ ] **Step 5: Commit only if the user explicitly requests it**

Do not stage or commit the existing dirty worktree automatically.
