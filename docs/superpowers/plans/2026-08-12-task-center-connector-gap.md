# Task Center Connector Gap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the parent-row connector segment, apply option A by extending the child branch 4px, and match the child's visible line-to-title gap to the parent's 13px arrow-to-title gap.

**Architecture:** Keep the existing Task Center DOM and row-state classes. Update only the scoped connector geometry, its executable CSS contract, and the shared CSS/JS asset token.

**Tech Stack:** Vanilla CSS, Node.js built-in test runner, in-app browser verification.

---

### Task 1: Lock the corrected connector geometry

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Write the failing contract assertions**

Require no expanded-parent pseudo selector, model `--task-tree-child-title-gap: 13px`, and require the elbow width to end 13px before `--task-tree-child-title-glyph-x`. Add zero-gap and former-4px-gap counterexamples.

- [ ] **Step 2: Run focused RED**

```powershell
node --test --test-name-pattern="task center continuous parent-child connector" frontend/tests/ui-design-system.test.mjs
```

Expected: fail because the current CSS still renders the expanded-parent segment and the elbow reaches the title glyph with zero gap.

- [ ] **Step 3: Apply the minimal CSS correction**

Remove the expanded-parent pseudo rules, add `--task-tree-child-title-gap: 13px`, increase the child connector slot from 36px to 40px, and set the elbow width to:

```css
calc(var(--task-tree-child-title-glyph-x) - var(--task-tree-child-title-gap) - var(--task-tree-trunk-left))
```

- [ ] **Step 4: Run focused GREEN**

Run the focused connector test and the related Task Center tree-style test.

### Task 2: Publish and verify

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Update the expected asset token and prove RED**

Use `20260812-task-center-connector-visual-gap-v1` in tests while `index.html` still contains the previous token; run the asset test and confirm failure.

- [ ] **Step 2: Update both entry URLs and prove GREEN**

Apply the same token to CSS and JavaScript URLs in `frontend/index.html`, then rerun the asset test.

- [ ] **Step 3: Verify the real UI and full suite**

Measure the absent parent segment and matching 13px parent/child visual gaps, recheck title editing and blank-space detail opening, inspect console warnings/errors, then run the full frontend suite, both Node syntax checks, and limited `git diff --check`.
