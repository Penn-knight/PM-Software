# Global Microsoft YaHei Font Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Microsoft YaHei the single global text font preference in both active and legacy frontend stylesheets.

**Architecture:** Retain the existing `--font` custom-property pattern in `styles-v2.css`, but reduce its font stack to `"Microsoft YaHei", sans-serif`. Synchronize the legacy stylesheet's `body` declaration to the same stack, without adding broad selector overrides or changing layout tokens.

**Tech Stack:** Static CSS, Node.js built-in test runner.

---

### Task 1: Add a global-font regression test

**Files:**
- Modify: `frontend/tests/login-tech-background.test.mjs`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: Read the legacy stylesheet in the test fixture**

Add this fixture beside the existing `css` fixture:

```js
const legacyCss = await readFile(
  new URL("frontend/styles.css", projectRoot),
  "utf8",
);
```

- [ ] **Step 2: Write the failing global-font test**

Append this test:

```js
test("global styles prefer Microsoft YaHei for all page text", () => {
  assert.match(css, /--font:\s*"Microsoft YaHei",\s*sans-serif;/);
  assert.match(
    css,
    /body\s*\{[\s\S]*?font-family:\s*var\(--font\);/,
  );
  assert.match(
    legacyCss,
    /body\s*\{[\s\S]*?font-family:\s*"Microsoft YaHei",\s*sans-serif;/,
  );
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: FAIL because both stylesheets currently retain extra font-family fallbacks.

### Task 2: Apply the Microsoft YaHei font stack

**Files:**
- Modify: `frontend/styles-v2.css:120`
- Modify: `frontend/styles.css:69`

- [ ] **Step 1: Update the active global font token**

Replace the `--font` declaration in `frontend/styles-v2.css` with:

```css
--font: "Microsoft YaHei", sans-serif;
```

- [ ] **Step 2: Update the legacy global body font**

Replace the `font-family` value in the `body` rule in `frontend/styles.css` with:

```css
font-family: "Microsoft YaHei", sans-serif;
```

- [ ] **Step 3: Run the focused test to verify it passes**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: PASS with six passing subtests.

### Task 3: Perform final verification

**Files:**
- Modify: `frontend/styles-v2.css`
- Modify: `frontend/styles.css`
- Modify: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: Verify JavaScript syntax**

Run: `node --check frontend/app.js`

Expected: exit code `0`.

- [ ] **Step 2: Re-run the full focused test suite**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: PASS with no failures.

- [ ] **Step 3: Confirm both stylesheet declarations**

Run: `Select-String -Path frontend/styles-v2.css,frontend/styles.css -Pattern 'Microsoft YaHei'`

Expected: each global stylesheet has a `"Microsoft YaHei", sans-serif` declaration, and `styles-v2.css` retains `body { font-family: var(--font); }`.

**User workflow note:** This project remains a desktop folder. Do not stage, commit, create a branch, merge, push, or create a pull request.
