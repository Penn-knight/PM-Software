# Field Color Popover Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this approved interaction inline. Preserve all unrelated work.

**Goal:** Replace the field editor's native color select with a two-row swatch popover above the editor; selecting a color updates the draft and closes only the palette.

**Architecture:** A small DOM controller owns one body-mounted, fixed-position palette. Editor buttons invoke it with a draft-only callback. Capture outside pointer/click and Escape while the palette is open so underlying editor autosave/close handlers do not run. Close on scroll/resize and before editor rerender/removal.

**Tech Stack:** Existing vanilla JavaScript/CSS, Node test runner, Go color-token validation.

### Task 1: Color controller and tests
- [x] Add `frontend/tests/field-color-picker.test.mjs` covering 12 choices, current check, choosing once, close-only outside/Escape, and viewport clamping.
- [x] Run `node --test frontend/tests/field-color-picker.test.mjs` and confirm the missing implementation fails.
- [x] Add `frontend/field-color-picker.js` with `createFieldColorPicker(document, colors)` returning `open(trigger, selected, onSelect)` and `close()`.

### Task 2: Integration and appearance
- [x] Replace the native color select in `frontend/app.js` with a button. Store selected token in the existing option metadata; do not save to the API at color selection time.
- [x] Scope CSS to `.field-color-popover` and its buttons: six columns, 20px swatches, selected check, white panel with border; higher layer than the field editor. Keep table renderer and list styles unchanged.
- [x] Add `lime`/`white` tokens to `frontend/field-option-config.js` and the backend whitelist; test acceptance. Preserve existing ten colors.
- [x] Update affected entry cache versions.

### Task 3: Verification
- [x] Run new tests, field option/linkage/editor tests, and badge restoration regression tests.
- [x] Run backend project-field tests with workspace-local GOCACHE.
- [x] Preview the palette in the browser. Verify switching a draft color, check mark, dismissal, and retained editor without saving project data; restore the original draft before leaving.
- [x] Do not commit existing mixed user changes or change the list appearance.

Verification: 27 focused frontend tests passed; backend ProjectField store/app tests passed. Browser confirmed green draft selection closes palette, reopening checks green, then original blue draft was restored. Outside click closes only the palette. No real field configuration was saved. Running backend has not been restarted; deploying the whitelist update is required before saving the new lime/white system colors.
