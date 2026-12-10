# Defect Create Attachment Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Figure-1-style paperclip, `附件`, and plus-button entry to the new-defect sidebar, show removable selected filenames, and reuse the existing create-mode attachment draft/upload pipeline.

**Architecture:** The create form gains one hidden `multiple` file input and one create-mode draft mount. A small delegated click handler connects the visible plus button to that input; the existing `handleBugDraftFileChange`, draft renderer, removal handler, ownership reset, submission lock, and upload state machine remain authoritative. All visual rules stay scoped to `.defect-create-modal-box`.

**Tech Stack:** Static HTML, vanilla JavaScript, CSS, Node `node:test` contracts in `frontend/tests/ui-design-system.test.mjs`.

**Workspace safety:** `frontend/app.js` and other business files contain accumulated user work. Do not stage or commit business-source changes. Use focused and full verification checkpoints instead of source commits.

---

## File Map

- Modify `frontend/index.html`: add the create-sidebar attachment row, hidden file input, and draft mount; update the cache token.
- Modify `frontend/app.js`: add the delegated plus-button handler and update local import cache tokens.
- Modify `frontend/styles-ui-system.css`: add create-scoped row, plus-button, draft-item, truncation, disabled, and narrow-screen rules.
- Modify `frontend/tests/ui-design-system.test.mjs`: replace obsolete create-form absence assertions and add DOM, behavior, CSS, lifecycle, and cache contracts.
- Reference only `docs/superpowers/specs/2026-08-20-bug-create-attachment-entry-design.md`.

### Task 1: Add the Create-Sidebar Attachment DOM Contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/index.html`

- [ ] **Step 1: Replace obsolete absence assertions with a failing create-only DOM contract**

Extract `#bugForm` and its `.bug-create-side-panel`, then assert:

```js
const createForm = extractElementById(html, "bugForm");
const sidebar = createForm.match(/<aside class="bug-create-side-panel">([\s\S]*?)<\/aside>/)?.[1] || "";
const attachmentSection = sidebar.match(/<section class="bug-create-attachment-section"[\s\S]*?<\/section>/)?.[0] || "";

assert.ok(attachmentSection, "create sidebar must expose the attachment section");
assert.match(attachmentSection, /data-bug-create-attachment-trigger/);
assert.match(attachmentSection, /aria-label="添加附件"/);
assert.match(attachmentSection, />\s*附件\s*</);
assert.match(attachmentSection, /<input\b(?=[^>]*type="file")(?=[^>]*name="attachments")(?=[^>]*multiple)(?=[^>]*hidden)(?=[^>]*data-bug-create-attachment-input)[^>]*>/);
assert.match(attachmentSection, /data-bug-attachment-draft="create"/);
assert.equal((createForm.match(/name="attachments"/g) || []).length, 1);
assert.ok(sidebar.indexOf('data-bug-create-field="found_version_id"') < sidebar.indexOf("bug-create-attachment-section"));
```

Keep the edit-form assertions unchanged. Remove only the old assertions that require the create form to have no `attachments` input and no create draft mount.

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```powershell
node --test --test-name-pattern="create sidebar attachment entry" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `.bug-create-attachment-section` is missing.

- [ ] **Step 3: Add the minimal semantic markup after the found-version row**

Add this inside `.bug-create-side-panel`, after the `found_version_id` field:

```html
<section class="bug-create-attachment-section" aria-labelledby="bugCreateAttachmentLabel">
  <div class="bug-create-attachment-row">
    <span class="bug-create-field-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="m8.2 12.7 6.1-6.1a3 3 0 0 1 4.2 4.2l-7.4 7.4a4.5 4.5 0 0 1-6.4-6.4l6.7-6.7"/></svg>
    </span>
    <span id="bugCreateAttachmentLabel" class="bug-create-field-label">附件</span>
    <input type="file" name="attachments" data-bug-create-attachment-input multiple hidden />
    <button type="button" class="bug-create-attachment-add" data-bug-create-attachment-trigger aria-label="添加附件" title="添加附件">+</button>
  </div>
  <div class="defect-attachment-draft bug-create-attachment-draft" data-bug-attachment-draft="create" aria-live="polite" hidden></div>
</section>
```

- [ ] **Step 4: Run focused DOM and adjacent modal tests**

Run:

```powershell
node --test --test-name-pattern="create sidebar attachment entry|defect create modal|defect forms" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS, with the create form exposing exactly one ordinary multiple attachment input while the edit form retains its existing inputs.

### Task 2: Connect the Plus Button to the Existing Draft Pipeline

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`

- [ ] **Step 1: Write a failing delegated-trigger test**

Extract a new pure boundary named `handleBugCreateAttachmentTrigger` and execute it with a fake form. Cover the happy path, unrelated clicks, and busy state:

```js
const body = extractFunctionBody(appJs, /function\s+handleBugCreateAttachmentTrigger\s*\(\s*event\s*,\s*form\s*=\s*elements\.bugForm\s*\)\s*\{/);
assert.notEqual(body, "");

let clicks = 0;
const input = { click() { clicks += 1; } };
const trigger = { disabled: false };
const form = {
  contains: node => node === trigger,
  getAttribute: name => name === "aria-busy" ? "false" : null,
  querySelector: selector => selector === "[data-bug-create-attachment-input]" ? input : null,
};
const event = { target: { closest: selector => selector === "[data-bug-create-attachment-trigger]" ? trigger : null }, preventDefault() {} };
const handle = new Function(
  "elements",
  `return function handleBugCreateAttachmentTrigger(event, form = elements.bugForm) {${body}}`,
)({ bugForm: form });

assert.equal(handle(event, form), true);
assert.equal(clicks, 1);
assert.equal(handle({ target: { closest: () => null } }, form), false);
```

Also assert that when `aria-busy="true"` or `trigger.disabled === true`, the handler returns `true` but does not click the input.

- [ ] **Step 2: Run the behavior test and verify RED**

Run:

```powershell
node --test --test-name-pattern="create attachment plus delegates" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `handleBugCreateAttachmentTrigger` does not exist.

- [ ] **Step 3: Implement the minimal delegated handler**

Add near `handleBugDraftFileChange`:

```js
function handleBugCreateAttachmentTrigger(event, form = elements.bugForm) {
  const trigger = event.target.closest?.("[data-bug-create-attachment-trigger]");
  if (!trigger || !form?.contains?.(trigger)) return false;
  event.preventDefault?.();
  if (trigger.disabled || form.getAttribute?.("aria-busy") === "true") return true;
  form.querySelector?.("[data-bug-create-attachment-input]")?.click?.();
  return true;
}
```

Wire it into the existing create-form click delegation before draft removal:

```js
on(elements.bugForm, "click", event => {
  if (handleBugCreateAssigneePickerClick(event)) return;
  if (handleBugCreateAttachmentTrigger(event)) return;
  handleBugDraftRemove("create", event);
});
```

Do not add a second `change` listener. The existing create-form `change` path already calls `handleBugDraftFileChange("create", event)`, which recognizes `name="attachments"`, adds all selected files, clears the native input value, and re-renders the draft.

- [ ] **Step 4: Prove selection, rendering, removal, and reset reuse the existing production path**

Extend the attachment tests to assert:

```js
assert.match(createChangeBody, /handleBugDraftFileChange\("create",\s*event\)/);
assert.match(createClickBody, /handleBugCreateAttachmentTrigger\(event\)/);
assert.match(createClickBody, /handleBugDraftRemove\("create",\s*event\)/);
assert.match(resetBody, /resetCurrentBugFormOwnership\("create"/);
```

Execute `addBugAttachmentDraftFiles` and `renderBugAttachmentDraft` with two fake `File` objects and assert both escaped filenames and two remove buttons are rendered; execute `removeBugAttachmentDraftFile` for one ID and assert only that item disappears.

- [ ] **Step 5: Run focused behavior and attachment state-machine tests**

Run:

```powershell
node --test --test-name-pattern="create attachment plus delegates|defect attachment" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS. Existing ownership-aware creation, partial failure, retry, busy locking, and edit-mode tests must remain green.

### Task 3: Match the Figure-1 Visual Treatment

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Write a failing final-cascade CSS contract**

Use the existing exact-selector/declaration helpers and assert the final create-scoped blocks provide:

```js
assertDeclarations(finalRule(css, ".defect-create-modal-box .bug-create-attachment-section"), {
  "border-top": "1px solid #e7ebf0",
  "margin": "8px -24px 0",
  "padding": "14px 24px 0",
});
assertDeclarations(finalRule(css, ".defect-create-modal-box .bug-create-attachment-row"), {
  "display": "grid",
  "grid-template-columns": "18px 74px minmax(0, 1fr)",
  "align-items": "center",
  "gap": "8px",
});
assertDeclarations(finalRule(css, ".defect-create-modal-box .bug-create-attachment-add"), {
  "justify-self": "start",
  "border": "0",
  "background": "transparent",
});
```

Also assert the draft uses flex wrapping, each item has a constrained max width, filenames use `overflow:hidden; text-overflow:ellipsis; white-space:nowrap`, remove buttons have a visible focus state, and all selectors are create-modal scoped.

- [ ] **Step 2: Run the CSS contract and verify RED**

Run:

```powershell
node --test --test-name-pattern="create attachment row matches figure one" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the create-scoped attachment rules are absent.

- [ ] **Step 3: Add minimal create-scoped CSS**

Implement these exact create-scoped rules:

```css
body.ui-a-theme .defect-create-modal-box .bug-create-attachment-section {
  min-width: 0;
  margin: 8px -24px 0;
  padding: 14px 24px 0;
  border-top: 1px solid #e7ebf0;
}

body.ui-a-theme .defect-create-modal-box .bug-create-attachment-row {
  display: grid;
  grid-template-columns: 18px 74px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: #53657a;
  font-size: 13px;
}

body.ui-a-theme .defect-create-modal-box .bug-create-attachment-add {
  justify-self: start;
  width: 28px;
  height: 28px;
  padding: 0;
  color: #102a56;
  background: transparent;
  border: 0;
  border-radius: 4px;
  font: 600 20px/28px system-ui, sans-serif;
  cursor: pointer;
}

body.ui-a-theme .defect-create-modal-box .bug-create-attachment-add:hover:not(:disabled),
body.ui-a-theme .defect-create-modal-box .bug-create-attachment-add:focus-visible {
  color: #246bfd;
  background: #eef4ff;
  outline: 0;
}

body.ui-a-theme .defect-create-modal-box .bug-create-attachment-draft {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  padding: 8px 0 0 108px;
}

body.ui-a-theme .defect-create-modal-box .bug-create-attachment-draft[hidden] {
  display: none;
}

body.ui-a-theme .defect-create-modal-box .bug-create-attachment-draft .defect-attachment-draft-item {
  max-width: 190px;
  padding-right: 24px;
}

body.ui-a-theme .defect-create-modal-box .bug-create-attachment-draft .defect-attachment-file-chip {
  display: block;
  min-width: 0;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

body.ui-a-theme .defect-create-modal-box .bug-create-attachment-add:disabled {
  color: #9aa8b8;
  cursor: not-allowed;
}

@media (max-width: 760px) {
  body.ui-a-theme .defect-create-modal-box .bug-create-attachment-section {
    margin: 8px 0 0;
    padding: 14px 0 0;
  }

  body.ui-a-theme .defect-create-modal-box .bug-create-attachment-row {
    grid-template-columns: 74px minmax(0, 1fr);
  }

  body.ui-a-theme .defect-create-modal-box .bug-create-attachment-row .bug-create-field-icon {
    display: none;
  }

  body.ui-a-theme .defect-create-modal-box .bug-create-attachment-draft {
    padding-left: 82px;
  }
}
```

Keep the existing shared remove-button focus rule (`outline: 2px solid var(--ui-brand)`) unchanged; the new create-scoped item rules above only constrain the available width. Do not change edit-mode selectors.

- [ ] **Step 4: Run focused CSS and full UI tests**

Run:

```powershell
node --test --test-name-pattern="create attachment row matches figure one|defect create modal|defect attachment" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: all pass.

### Task 4: Update Cache Tokens and Perform Final Verification

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Make the cache contract fail on the new version**

Change the expected token in the unified cache contract from `20260820-bug-create-metadata-polish-v1` to:

```text
20260820-bug-create-attachment-entry-v1
```

Keep exact path and order assertions for all local stylesheets, the unique app entry, and all three local dynamic imports. Add an absence assertion for the old token in production `index.html` and `app.js`.

- [ ] **Step 2: Run the cache test and verify RED**

Run:

```powershell
node --test --test-name-pattern="cache" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because production entries still use `20260820-bug-create-metadata-polish-v1`.

- [ ] **Step 3: Replace only the intended production cache tokens**

Update all local CSS and the unique app entry in `frontend/index.html`, plus the three local imports in `frontend/app.js`, to `20260820-bug-create-attachment-entry-v1`. Do not alter remote URLs.

- [ ] **Step 4: Run fresh syntax and test verification**

Run:

```powershell
node --check frontend/app.js
node --check frontend/bug-rich-text.js
node --test frontend/tests/bug-rich-text.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/*.test.mjs
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git diff --cached --check
```

Expected: syntax checks exit `0`; focused and full tests pass; diff checks report no errors. `git diff --cached --check` must remain empty because business-source changes are not staged.

- [ ] **Step 5: Verify HTTP and browser behavior**

Use the existing local startup instructions. Verify `200` for `/`, `/app.js`, `/styles-ui-system.css`, and `/bug-rich-text.js`, and verify HTTP content uses the new token. In the in-app browser, when an authenticated session is available, confirm:

1. The attachment row appears after the found-version row in the right sidebar.
2. Its paperclip, `附件`, and plus align like Figure 1.
3. Clicking plus opens the file chooser.
4. Selecting multiple files shows every filename with a removable `×`.
5. Removing one file leaves the others intact.
6. Closing and reopening clears the draft.
7. The row and file chips do not overflow at the narrow breakpoint.

If the browser is unavailable or unauthenticated, report that exact blocker and do not claim visual verification.
