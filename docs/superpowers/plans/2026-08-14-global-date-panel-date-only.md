# Global Date Panel Date-Only Implementation Plan

> **For agentic workers:** Execute inline in the current session. Do not commit; the user explicitly requested saving changes only.

**Goal:** Remove the start/end time controls from the shared full date panel and center the two remaining date fields.

**Architecture:** Keep the date draft and serialization model unchanged for backward compatibility. Change only the full-mode renderer and the scoped panel stylesheet, then invalidate browser asset caches.

**Tech Stack:** Browser JavaScript modules, CSS Grid, Node.js built-in test runner.

---

### Task 1: Lock the date-only rendering contract

**Files:**
- Modify: `frontend/tests/global-date-panel.test.mjs`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Add a component assertion that full mode exposes `startDate`, `endDate`, and `reminderAt`, but no `startTime`, `endTime`, or `type="time"` input.
- [ ] Add CSS assertions for two equal columns, centered field labels/input text, and vertically centered 32px inputs.
- [ ] Run `node --test --test-name-pattern="date-only|compact screenshot" frontend/tests/global-date-panel.test.mjs frontend/tests/ui-design-system.test.mjs` and verify the new assertions fail for the existing four-control layout.

### Task 2: Implement the minimal renderer and CSS change

**Files:**
- Modify: `frontend/global-date-panel.js`
- Modify: `frontend/styles-global-date-panel.css`

- [ ] Remove only the `startTime` and `endTime` `inputControl` calls from the full-mode renderer.
- [ ] Keep the two-column grid and set field labels/input content to horizontal center; use flex/grid alignment and line-height so the input content is vertically centered.
- [ ] Re-run the focused tests and verify they pass.

### Task 3: Invalidate caches and verify

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Replace the shared frontend entry token with `20260814-global-date-panel-date-only-v1` in all entry links/imports and matching test contracts.
- [ ] Run `node --check frontend/app.js`.
- [ ] Run `node --test frontend/tests/global-date-panel.test.mjs`.
- [ ] Run `node --test frontend/tests/ui-design-system.test.mjs`.
- [ ] Run scoped `git diff --check` and report results without staging or committing.

