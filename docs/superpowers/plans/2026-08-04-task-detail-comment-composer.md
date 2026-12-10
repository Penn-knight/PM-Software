# Task Detail Comment Composer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Keep the work in the current shared workspace; do not create a separate worktree or commit unrelated existing changes.

**Goal:** Move the task-detail comment area to the bottom of the drawer and replace its large textarea plus external button with the compact, inline comment composer shown in the approved reference.

**Architecture:** Keep the existing task-detail drawer renderer and its form submit handler. Extend the comment form’s markup with presentational formatting/action icons and style the drawer body as a vertical flex layout so the comments-and-followers group naturally rests at the viewport bottom when content is short, while still flowing and scrolling correctly for longer task details.

**Tech Stack:** Vanilla JavaScript template strings, CSS, Node.js built-in test runner.

---

## Task 1: Add focused regression coverage for the compact composer

**Files:**

- Modify: `frontend/tests/ui-design-system.test.mjs`

- [x] Add a static UI-system test that asserts the task detail body is a column flex container, retains its full drawer-height minimum, and the comments section uses automatic top margin to occupy the bottom region.
- [x] Add renderer assertions that the comment form keeps `data-task-detail-comment-form`, contains its content textarea, uses the compact composer class, exposes the presentational action area, and has an inline submit control.
- [x] Run the focused test and confirm it initially fails before implementation:

```powershell
node --test --test-name-pattern="compact comment composer" frontend/tests/ui-design-system.test.mjs
```

## Task 2: Implement the compact task-detail comment composer

**Files:**

- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`

- [x] Update the task-detail comment form template to preserve the existing textarea name, form data attribute, and submit behavior.
- [x] Add the reference-aligned inline visual controls (`Aa`, emoji, mention, image, attachment) as non-interactive presentation affordances, followed by a divider and a compact arrow submit button.
- [x] Use inline SVGs for iconography so the controls remain visually consistent with the rest of the drawer without adding a dependency.
- [x] Convert the drawer body to a vertical flex layout and push the comments/followers region to the bottom on short content while preserving normal document flow on tall content.
- [x] Replace the large textarea/external send-button styling with a single, bordered, focusable 48px-class inline composer. The real submit action remains functional through the existing form listener.
- [x] Ensure all controls inherit the global Microsoft YaHei typography rule, have vertically centered icon/text alignment, and do not expand the composer beyond the drawer’s content width.

## Task 3: Verify behavior and integration quality

**Files:**

- Verify: `frontend/app.js`
- Verify: `frontend/tests/ui-design-system.test.mjs`
- Verify: `frontend/styles-ui-system.css`

- [x] Run syntax validation:

```powershell
node --check frontend/app.js
```

- [x] Run the complete frontend test suite:

```powershell
node --test --test-reporter=dot frontend/tests/*.test.mjs
```

- [x] Check for patch formatting problems:

```powershell
git diff --check
```

- [x] Manually inspect the changed selector and renderer regions to confirm the original form data attribute and textarea name remain intact, the send control is inside the composer, and no unrelated task-detail controls changed.
