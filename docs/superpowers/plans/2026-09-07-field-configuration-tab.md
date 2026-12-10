# Linked Field Configuration Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a fourth configuration tab sharing existing task/bug configuration, and keep the modal open after attachment.

**Architecture:** The existing outside configuration state and renderers remain authoritative. The modal mirrors the rendered rows; visibility actions reuse outside buttons, editing reuses the upper editor, and ordering uses existing order application functions. No new persistence or backend interface.

**Tech Stack:** Existing vanilla JavaScript, HTML, CSS and Node test runner.

---

### Task 1: Add the configuration view

**Files:** `frontend/index.html`, `frontend/app.js`, `frontend/styles-ui-system.css`, `frontend/tests/field-configuration-tab.test.mjs`.

- [x] Add failing tests for a fourth tab and for a configuration renderer which copies the correct outside list only when its tab is active.
- [x] Run `node --test frontend/tests/field-configuration-tab.test.mjs`; expect missing-tab and renderer failures.
- [x] Add the tab and associated panel:

```html
<button id="taskCustomFieldConfiguredTab" type="button" role="tab" aria-selected="false" aria-controls="taskCustomFieldConfiguredPanel">字段配置</button>
<section id="taskCustomFieldConfiguredPanel" class="task-custom-field-panel" role="tabpanel" aria-labelledby="taskCustomFieldConfiguredTab" hidden>
  <div id="taskCustomFieldConfiguredList" class="task-custom-field-created-list" role="list" aria-label="已配置字段"></div>
</section>
```

- [x] Map the three new IDs in `elements`. Extend modal rendering with `isConfiguredTab = !isEditing && taskCustomFieldActiveTab === "configured"`; update its selected state and panel visibility. Keep create and attach actions hidden on this tab.
- [x] Add `renderTaskCustomFieldConfiguredList()` to copy `bugColumnMenuList.innerHTML` or `taskFieldConfigList.innerHTML`, guarded by modal visibility and active tab. Call it after both authoritative outside renderers and from modal rendering. Mark cloned custom edit controls with `data-created-field-gear` for upper-editor focus restoration.
- [x] Extend existing viewport-limited flex and list-scroll selectors to include `#taskCustomFieldConfiguredPanel:not([hidden])`; keep tabs on one row and use a four-column grid.
- [x] Rerun the tests and inspect a four-tab modal in the browser.

### Task 2: Share configuration operations and attachment transitions

**Files:** `frontend/app.js`, `frontend/tests/field-configuration-tab.test.mjs`, `frontend/tests/custom-field-list-flow.test.mjs`.

- [x] Add failing tests for attachment from both library tabs staying open and selecting the configuration tab, repeated attachment without duplicate columns, and re-enabling an attached hidden field.
- [x] Add the completion helper:

```js
function finishTaskCustomFieldAttachment() {
  taskCustomFieldSelection.clear();
  taskCustomFieldActiveTab = "configured";
  elements.taskCustomFieldCreateStatus.hidden = false;
  elements.taskCustomFieldCreateStatus.textContent = "已添加到字段配置。";
  renderTaskCustomFieldModal();
  elements.taskCustomFieldConfiguredTab?.focus();
}
```

- [x] Replace only the three successful close calls in the attachment handler with this helper. Allow selected previously attached custom fields through its existing idempotent registration and visibility paths.
- [x] Delegate modal eye-button actions to the matching outside row's eye button; route its custom edit button to `openTaskCustomFieldEditModal`. Avoid synthetic writes, copied state, or configuration persistence duplication.
- [x] Implement modal drag/drop using the configured row keys, restricting moves to the same visibility group. Apply through `applyBugColumnOrder` plus `saveBugFieldConfiguration`, or `applyTaskFieldOrder`; both outside and inside lists refresh from these same state changes.
- [x] Add tests covering internal toggle calling the outside handler and internal ordering calling the existing order function; verify late renders for another target do not affect this modal.
- [x] Run `node --test frontend/tests/field-configuration-tab.test.mjs frontend/tests/custom-field-list-flow.test.mjs`.

### Task 3: Verification and delivery

**Files:** `frontend/index.html`, new and existing field-related tests.

- [x] Update app and stylesheet cache versions to `20260907-field-config-tab-v12`.
- [x] Run `node --check frontend/app.js` and all field creation, deletion, attachment, editing, palette, scroll, and badge-restoration tests.
- [ ] In browser check both targets: four tabs, configuration matches outside menu, adding a system field leaves modal open, toggling changes the matching outside menu, and only the field list scrolls. Do not create/delete live test fields. Restore any changed visibility preference after verification.
- [x] Review the diff against the approved specification; report unverifiable browser surfaces explicitly. Preserve unrelated dirty changes; do not commit mixed application changes or create a separate checkout missing this user's current work.

## Verification results

- 53 focused frontend tests pass, including both targets, both attachment tabs, re-enabling without duplicate columns, shared visibility/order handlers and upper-editor focus restoration. JavaScript syntax check passes.
- Browser: bug fourth tab matches outside list; hiding creator updates both controls and the table; adding creator from System keeps the modal open and selects Configuration. Original creator visibility restored. No test records created/deleted.
- Browser scroll: list scrollTop changes from 0 to 43 while header y=17, tabs y=96 and footer y=646 remain fixed. Modal stays within viewport.
- Task browser verification remains incomplete: task configuration's ancestor `.tab-panel` has computed `display:none` despite `hidden=false`, a pre-existing unrelated page issue. No layout change made for it.
- Actual pointer dragging and custom-field attachment/edit were not exercised on live data; their handlers are covered by focused tests. Browser console has no errors.
- Independent review found focus could return to a hidden duplicate editor button; regression reproduced red, visibility-filtered restoration fixed it and passes green.

## Self-review

All approved requirements map to the three tasks above. Both task and bug targets use their existing state, so no new scope or permissions are introduced. Implementation remains in the user's current branch and checkout to preserve the running preview and accumulated edits.
