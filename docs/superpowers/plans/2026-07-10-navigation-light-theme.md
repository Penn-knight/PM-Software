# Navigation Light Theme Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the navigation rail use exactly the same bright, low-saturation cloud-blue surface as the login page, while preserving readable menu states.

**Architecture:** Define the cloud-blue background once as a root design token and consume it from both `.login-shell` and `.rail`. Keep the existing navigation markup and interaction model; only the theme tokens and the rail's text, hover, active, divider, and brand-mark presentation change.

**Tech Stack:** Static HTML, CSS custom properties, Node.js built-in test runner.

---

### Task 1: Add a navigation theme regression test

**Files:**
- Modify: `frontend/tests/login-tech-background.test.mjs`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: Write the failing test**

Append this test to `frontend/tests/login-tech-background.test.mjs`:

```js
test("navigation reuses the cloud-blue surface with readable blue controls", () => {
  assert.match(
    css,
    /--login-cloud-surface:\s*radial-gradient\(circle at 50% 38%, rgba\(124, 194, 239, \.28\), transparent 35%\),\s*linear-gradient\(145deg, #edf8ff 0%, #dcefff 52%, #edf9f7 100%\);/,
  );
  assert.match(css, /--sidebar-bg:\s*var\(--login-cloud-surface\);/);
  assert.match(css, /--sidebar-text:\s*#45637f;/);
  assert.match(css, /--sidebar-active:\s*rgba\(91, 157, 230, \.22\);/);
  assert.match(
    css,
    /\.rail-item\.active\s*\{[\s\S]*?color:\s*#294863;/,
  );
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: FAIL because `--login-cloud-surface` and the light navigation tokens do not yet exist.

### Task 2: Reuse the login surface and update rail states

**Files:**
- Modify: `frontend/styles-v2.css:51-57, 205-270, 890-920`

- [ ] **Step 1: Add the shared surface and light navigation tokens**

Replace the current dark sidebar token values with:

```css
--login-cloud-surface:
  radial-gradient(circle at 50% 38%, rgba(124, 194, 239, .28), transparent 35%),
  linear-gradient(145deg, #edf8ff 0%, #dcefff 52%, #edf9f7 100%);
--sidebar-bg: var(--login-cloud-surface);
--sidebar-hover: rgba(91, 157, 230, .12);
--sidebar-active: rgba(91, 157, 230, .22);
--sidebar-text: #45637f;
--sidebar-text-hover: #294863;
--sidebar-icon: #52738e;
```

- [ ] **Step 2: Consume the shared surface on the login page**

Set `.login-shell` to `background: var(--login-cloud-surface);` so the login page and rail always use the identical background definition.

- [ ] **Step 3: Update rail overrides for the light palette**

Set `.rail-logo` and its divider to dark readable blue values, keep `.rail-item` on `var(--sidebar-text)`, make hover use `var(--sidebar-hover)` and `var(--sidebar-text-hover)`, and make active items use `var(--sidebar-active)`, `#294863`, and a subtle blue inset outline. Update the footer divider and collapse-button hover to the same blue-gray palette. Preserve all existing sizing, layout, and navigation behavior.

- [ ] **Step 4: Bust the stylesheet cache for open browser tabs**

Update `frontend/index.html` so the stylesheet reference uses `styles-v2.css?v=20260710-navigation-light`.

- [ ] **Step 5: Run the focused test to verify it passes**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: PASS with five passing subtests.

### Task 3: Verify the delivered page assets

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/styles-v2.css`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: Check JavaScript syntax**

Run: `node --check frontend/app.js`

Expected: exit code `0`.

- [ ] **Step 2: Run the complete focused visual-regression suite**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: PASS with no failures.

- [ ] **Step 3: Review the changed page references**

Run: `Select-String -Path frontend/index.html -Pattern 'styles-v2.css?v=20260710-navigation-light'; Select-String -Path frontend/styles-v2.css -Pattern '--login-cloud-surface|--sidebar-bg|\.rail-item.active'`

Expected: the login and navigation CSS share the same surface token, and the stylesheet cache version is updated.

**User workflow note:** This project remains a desktop folder. Do not stage, commit, create a branch, merge, push, or create a pull request.
