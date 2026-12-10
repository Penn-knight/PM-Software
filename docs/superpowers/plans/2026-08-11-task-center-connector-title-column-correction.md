# Task Center Connector Title Column Correction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Detach the child connector trunk from the disclosure arrow and align it beneath the parent title's first glyph.

**Architecture:** Keep the existing DOM and hierarchy classes. Correct only Task Center CSS geometry: the trunk moves from the 30px disclosure center to the 49px parent-title glyph column, the parent-row segment starts below that glyph and joins the first child, and the child connector slot grows so each branch reaches an indented child-title glyph at 65px.

**Tech Stack:** Vanilla CSS, Node.js built-in test runner, in-app browser verification.

---

### Task 1: Reproduce and correct connector geometry

**Files:**
- Modify: `frontend/styles-ui-system.css:2952-3127`
- Test: `frontend/tests/ui-design-system.test.mjs:15289-15470`

- [ ] **Step 1: Write the failing geometry assertions**

Require the CSS contract to prove:

```js
assert.equal(trunkCenter, parentTitleGlyphX);
assert.notEqual(trunkCenter, disclosureCenter);
assert.equal(childTitleGlyphX, parentTitleGlyphX + 16);
assert.equal(elbowRightEdge, childTitleGlyphX);
```

Require the expanded-parent segment to start below the title glyph at `calc(50% + 10px)`, continue to the row boundary, and include an old-geometry counterexample that moves it back to the disclosure button and must return `false`.

- [ ] **Step 2: Run focused RED**

Run:

```powershell
node --test --test-name-pattern="task center tree styles|task center continuous parent-child connector" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the production trunk center equals the disclosure center and the parent segment is attached to that control column.

- [ ] **Step 3: Apply the minimal CSS correction**

Use the existing dependency variables to define:

```css
--task-tree-parent-title-glyph-x: 49px;
--task-tree-child-indent: 16px;
--task-tree-child-title-glyph-x: 65px;
--task-tree-trunk-left: 48.2px;
```

Move the expanded-parent pseudo-element to `48.2px`, start it below the parent title glyph, set the child connector slot to 36px, and size the child elbow from `48.2px` through the 65px child-title glyph.

- [ ] **Step 4: Run focused GREEN and regressions**

Run the focused test, related title/tree tests, the full login+UI suite, both Node syntax checks, and limited `git diff --check`.

### Task 2: Publish and verify the correction

**Files:**
- Modify: `frontend/index.html:10,2803`
- Modify: `frontend/tests/ui-design-system.test.mjs` asset-token expectations

- [ ] **Step 1: Prove the asset token RED**

Change the expected token to:

```text
20260811-task-center-connector-title-column-v3
```

Run the asset test and verify it fails while `index.html` still contains the previous token.

- [ ] **Step 2: Update both browser entry URLs**

Update the CSS and JavaScript query strings in `frontend/index.html` to the same new token, then rerun the asset test.

- [ ] **Step 3: Verify the real UI**

Measure the disclosure center, parent title first glyph, trunk center, child title first glyph and elbow endpoint. Confirm the trunk matches the parent glyph rather than the disclosure, the branch reaches the child glyph, interactions remain unchanged, and the console is clean.

- [ ] **Step 4: Leave the shared workspace unstaged**

Do not commit, stage, clean or reset any existing user changes.
