# Navigation Icon Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Increase navigation-tab legibility and replace all eight navigation icons with a consistent, polished two-tone line-icon set.

**Architecture:** Keep every existing navigation button, data attribute, title, and click behavior intact. Replace only the SVG path content and add `nav-icon` classes, then apply the final visual treatment in the existing late `styles-v2.css` rail overrides so it takes precedence over older sizing rules.

**Tech Stack:** Static HTML inline SVG, CSS custom properties, Node.js built-in test runner.

---

### Task 1: Add a navigation icon regression test

**Files:**
- Modify: `frontend/tests/login-tech-background.test.mjs`
- Test: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: Write the failing test**

Append this test:

```js
test("navigation uses larger labels and the refined two-tone icon system", () => {
  const iconNames = [
    "dashboard", "projects", "ai", "review",
    "testcases", "bugs", "tasks", "settings",
  ];

  for (const iconName of iconNames) {
    assert.match(html, new RegExp(`class="nav-icon nav-icon-${iconName}"`));
  }

  assert.match(
    css,
    /\.rail-item\s*\{[^}]*height:\s*46px;[^}]*font-size:\s*15px;[^}]*font-weight:\s*600;/,
  );
  assert.match(
    css,
    /\.rail-symbol\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;/,
  );
  assert.match(
    css,
    /\.rail-symbol svg\.nav-icon\s*\{[^}]*width:\s*22px;[^}]*height:\s*22px;[^}]*stroke-width:\s*1\.9;/,
  );
  assert.match(css, /\.rail-symbol \.nav-icon-accent\s*\{[^}]*stroke:\s*var\(--nav-icon-accent\);/);
  assert.match(css, /\.rail-item\.active \.rail-symbol\s*\{[^}]*drop-shadow/);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: FAIL because the existing SVGs do not have `nav-icon` classes and the final rail styles are still 42px/13px.

### Task 2: Replace the eight navigation SVGs

**Files:**
- Modify: `frontend/index.html:30-76`

- [ ] **Step 1: Replace the existing navigation SVG elements**

Replace the eight SVGs, in their current button order, with these complete elements. Keep every surrounding button and label unchanged.

```html
<svg class="nav-icon nav-icon-dashboard" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/>
  <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" class="nav-icon-accent"/><path d="M14 17h6M17 14v6"/>
</svg>
<svg class="nav-icon nav-icon-projects" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <path d="M3.5 7.5h6l1.8 2H20.5v8.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5Z"/><path d="M3.5 9.5h17"/>
  <circle cx="17.3" cy="15.6" r="1.5" class="nav-icon-accent-fill"/>
</svg>
<svg class="nav-icon nav-icon-ai" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <path d="m5 19 8.8-8.8M8.1 6.1l.6-2.1.6 2.1L11.4 6.7l-2.1.6-.6 2.1-.6-2.1-2.1-.6 2.1-.6ZM17.2 15.2l.5-1.7.5 1.7 1.7.5-1.7.5-.5 1.7-.5-1.7-1.7-.5 1.7-.5Z"/>
  <path d="m13.5 8.2 2.3 2.3-5.6 5.6-2.3-2.3 5.6-5.6Z" class="nav-icon-accent"/>
</svg>
<svg class="nav-icon nav-icon-review" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <path d="M7 3.5h7l4 4v12a1.8 1.8 0 0 1-1.8 1.8H7a1.8 1.8 0 0 1-1.8-1.8V5.3A1.8 1.8 0 0 1 7 3.5Z"/><path d="M14 3.8v4h4"/>
  <path d="m8.7 15.1 2 2 4.5-4.8" class="nav-icon-accent"/>
</svg>
<svg class="nav-icon nav-icon-testcases" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M10.2 8h5.6M10.2 12h5.6M10.2 16h3.8"/>
  <path d="m6.5 8 .8.8 1.3-1.5M6.5 12l.8.8 1.3-1.5M6.5 16l.8.8 1.3-1.5" class="nav-icon-accent"/>
</svg>
<svg class="nav-icon nav-icon-bugs" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <path d="M8.2 9.2h7.6v7a3.8 3.8 0 0 1-7.6 0v-7Z"/><path d="M9.2 9.2a2.8 2.8 0 0 1 5.6 0M4 12h4.2m7.6 0H20m-15.2 4 3.4-1.7m8.1 0 3.4 1.7M4.8 7.5l3.4 1.7m8.1 0 3.4-1.7"/>
  <circle cx="12" cy="13.1" r="1.2" class="nav-icon-accent-fill"/>
</svg>
<svg class="nav-icon nav-icon-tasks" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.2" class="nav-icon-accent"/><path d="M12 4V2.5M12 21.5V20M4 12H2.5M21.5 12H20"/>
</svg>
<svg class="nav-icon nav-icon-settings" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <path d="M5 6.5h14M5 12h14M5 17.5h14"/><circle cx="9" cy="6.5" r="1.8" class="nav-icon-accent"/><circle cx="15" cy="12" r="1.8" class="nav-icon-accent"/><circle cx="11" cy="17.5" r="1.8" class="nav-icon-accent"/>
</svg>
```

### Task 3: Apply larger labels and the two-tone icon treatment

**Files:**
- Modify: `frontend/styles-v2.css:900-922`

- [ ] **Step 1: Add final rail overrides after the existing `.rail-item` block**

Add these rules after the final `.rail-item.active` rule:

```css
.rail-item {
  --nav-icon-accent: #36a9bf;
  height: 46px;
  gap: 12px;
  padding: 0 13px;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: .01em;
}

.rail-item:hover,
.rail-item.active {
  --nav-icon-accent: #2386df;
}

.rail-symbol {
  width: 24px;
  height: 24px;
}

.rail-symbol svg.nav-icon {
  width: 22px;
  height: 22px;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.rail-symbol .nav-icon-accent {
  stroke: var(--nav-icon-accent);
}

.rail-symbol .nav-icon-accent-fill {
  fill: var(--nav-icon-accent);
  stroke: none;
}

.rail-item.active .rail-symbol {
  filter: drop-shadow(0 2px 4px rgba(35, 134, 223, .2));
}
```

- [ ] **Step 2: Update the stylesheet cache version**

In `frontend/index.html`, change the `styles-v2.css` query string to `?v=20260710-navigation-icons`.

- [ ] **Step 3: Run the focused test to verify it passes**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: PASS with seven passing subtests.

### Task 4: Verify the delivered navigation assets

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/styles-v2.css`
- Modify: `frontend/tests/login-tech-background.test.mjs`

- [ ] **Step 1: Check JavaScript syntax**

Run: `node --check frontend/app.js`

Expected: exit code `0`.

- [ ] **Step 2: Re-run the complete focused suite**

Run: `node --test frontend/tests/login-tech-background.test.mjs`

Expected: PASS with no failures.

- [ ] **Step 3: Confirm the navigation selectors and cache version**

Run: `Select-String -Path frontend/index.html -Pattern 'nav-icon|styles-v2.css?v=20260710-navigation-icons'; Select-String -Path frontend/styles-v2.css -Pattern 'height: 46px|font-size: 15px|nav-icon-accent'`

Expected: eight `nav-icon` SVGs, the updated cache version, and all final label/icon rules are present.

**User workflow note:** This project remains a desktop folder. Do not stage, commit, create a branch, merge, push, or create a pull request.
