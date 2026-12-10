# Defect Detail Drawer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open an editable, auto-saving defect detail drawer from the defect-name cell while preserving table inline editing and the existing right-click context menu.

**Architecture:** Add a defect-specific drawer shell that reuses the task-detail drawer interaction contract but owns independent state, rendering, request tokens, and edit sessions. Detail saves patch the existing bug API, merge the returned bug into `state.bugs` and `state.bugDetail`, then rerender both the drawer and table.

**Tech Stack:** HTML, CSS, vanilla JavaScript, existing compact dropdown/date/rich-text utilities, Node.js built-in test runner.

---

## File structure

- `frontend/index.html`: accessible defect drawer backdrop and shell.
- `frontend/styles-ui-system.css`: task-style shell plus approved dual-column defect layout.
- `frontend/app.js`: defect-detail state, loading, rendering, auto-save, cleanup, and click routing.
- `frontend/tests/ui-design-system.test.mjs`: markup, style, event, race, save, rollback, and accessibility regressions.

### Task 1: Add the drawer shell and dual-column visual contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/index.html:3015`
- Modify: `frontend/styles-ui-system.css:450`

- [ ] **Step 1: Write the failing shell test**

```js
test("defect detail uses the task drawer shell with a dual-column body", () => {
  assert.match(uncommentedHtml, /id="bugDetailBackdrop"[^>]*class="task-detail-backdrop bug-detail-backdrop"[^>]*hidden/);
  assert.match(uncommentedHtml, /id="bugDetailDrawer"[^>]*class="task-detail-drawer bug-detail-drawer"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*hidden/);
  assert.match(uncommentedHtml, /id="bugDetailDrawerBody"[^>]*class="task-detail-drawer-body bug-detail-drawer-body"/);
  assert.match(systemCss, /\.bug-detail-drawer-body\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+360px/);
  assert.match(systemCss, /\.bug-detail-side\s*\{[^}]*border-left:\s*1px solid/);
});
```

- [ ] **Step 2: Run the test and verify failure**

Run: `node --test --test-name-pattern="defect detail uses the task drawer shell" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the shell does not exist.

- [ ] **Step 3: Add the shell beside the task drawer**

```html
<div id="bugDetailBackdrop" class="task-detail-backdrop bug-detail-backdrop" hidden aria-hidden="true"></div>
<aside id="bugDetailDrawer" class="task-detail-drawer bug-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="bugDetailDrawerTitle" hidden>
  <header class="task-detail-drawer-head bug-detail-drawer-head">
    <div class="bug-detail-heading-copy">
      <h2 id="bugDetailDrawerTitle" class="task-detail-drawer-heading">缺陷详情</h2>
      <span id="bugDetailDrawerNumber" class="bug-detail-number"></span>
    </div>
    <button class="task-detail-drawer-close" type="button" data-bug-detail-close aria-label="关闭缺陷详情">×</button>
  </header>
  <div id="bugDetailDrawerBody" class="task-detail-drawer-body bug-detail-drawer-body" role="region" aria-label="缺陷详情内容">
    <p class="task-detail-empty">正在加载...</p>
  </div>
</aside>
```

- [ ] **Step 4: Add the layout CSS**

```css
body.ui-a-theme.is-bug-detail-drawer-open { overflow: hidden; }
body.ui-a-theme .bug-detail-drawer { width: min(980px, calc(100vw - 48px)); max-width: 100%; }
body.ui-a-theme .bug-detail-drawer-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  align-items: stretch;
  padding: 0;
  overflow: hidden;
}
body.ui-a-theme .bug-detail-main,
body.ui-a-theme .bug-detail-side { min-width: 0; overflow-y: auto; }
body.ui-a-theme .bug-detail-main { padding: 22px 28px 32px; }
body.ui-a-theme .bug-detail-side { padding: 18px 22px 32px; border-left: 1px solid #dfe7f1; }
@media (max-width: 760px) {
  body.ui-a-theme .bug-detail-drawer { width: 100vw; }
  body.ui-a-theme .bug-detail-drawer-body { grid-template-columns: 1fr; overflow-y: auto; }
  body.ui-a-theme .bug-detail-main,
  body.ui-a-theme .bug-detail-side { overflow: visible; }
  body.ui-a-theme .bug-detail-side { border-top: 1px solid #dfe7f1; border-left: 0; }
}
```

- [ ] **Step 5: Run the focused test**

Run: `node --test --test-name-pattern="defect detail uses the task drawer shell" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 2: Add isolated load, open, close, and request-race state

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js:177-240`
- Modify: `frontend/app.js:295-535`
- Modify: `frontend/app.js:7960-8045`

- [ ] **Step 1: Write failing request and cleanup tests**

```js
test("defect detail loading accepts only the latest request", () => {
  assert.match(appJs, /let\s+bugDetailRequestToken\s*=\s*0/);
  assert.match(appJs, /function\s+beginBugDetailRequest\(\)[\s\S]*?bugDetailRequestToken\s*\+=\s*1/);
  assert.match(appJs, /async\s+function\s+openBugDetailByID[\s\S]*?requestToken\s*!==\s*bugDetailRequestToken[\s\S]*?return/);
});
test("closing defect detail invalidates loading and clears editors", () => {
  const body = extractFunctionBody(appJs, /function\s+closeBugDetailDrawer\s*\([^)]*\)\s*\{/);
  assert.match(body, /bugDetailRequestToken\s*\+=\s*1/);
  assert.match(body, /bugDetailEditingField\s*=\s*""/);
  assert.match(body, /bugDetailDrawer\.hidden\s*=\s*true/);
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `node --test --test-name-pattern="defect detail loading|closing defect detail" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the controller is absent.

- [ ] **Step 3: Register elements and independent state**

```js
bugDetailBackdrop: $("#bugDetailBackdrop"),
bugDetailDrawer: $("#bugDetailDrawer"),
bugDetailDrawerTitle: $("#bugDetailDrawerTitle"),
bugDetailDrawerNumber: $("#bugDetailDrawerNumber"),
bugDetailDrawerBody: $("#bugDetailDrawerBody"),
```

```js
let bugDetailRequestToken = 0;
let bugDetailReturnFocus = null;
let bugDetailReturnFocusID = "";
let bugDetailEditingField = "";
let bugDetailSavingField = "";
let bugDetailFieldSnapshot = null;
```

- [ ] **Step 4: Implement validated loading**

```js
function beginBugDetailRequest() {
  bugDetailRequestToken += 1;
  return bugDetailRequestToken;
}

async function openBugDetailByID(bugID, trigger, dependencies = {}) {
  const request = dependencies.request || api;
  const id = Number(bugID);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  const requestToken = beginBugDetailRequest();
  bugDetailReturnFocus = trigger || null;
  bugDetailReturnFocusID = String(id);
  showBugDetailLoading();
  try {
    const result = await request(`/api/v1/bugs/${id}`);
    if (requestToken !== bugDetailRequestToken) return false;
    const bug = result?.bug;
    if (!bug || Number(bug.id) !== id || Number(bug.project_id) !== Number(state.activeProjectId)) return false;
    state.bugDetail = result;
    openBugDetailDrawer(result, trigger);
    return true;
  } catch (error) {
    if (requestToken !== bugDetailRequestToken) return false;
    closeBugDetailDrawer({ restoreFocus: false });
    writeLog(error.message || "缺陷详情加载失败", true);
    void loadBugs();
    return false;
  }
}
```

- [ ] **Step 5: Implement open and close cleanup**

```js
function showBugDetailLoading() {
  if (!elements.bugDetailDrawer || !elements.bugDetailBackdrop) return;
  elements.bugDetailDrawerBody.innerHTML = '<p class="task-detail-empty">正在加载...</p>';
  showBugDetailShell();
}
function showBugDetailShell() {
  if (!elements.bugDetailDrawer || !elements.bugDetailBackdrop) return;
  elements.bugDetailBackdrop.hidden = false;
  elements.bugDetailDrawer.hidden = false;
  elements.bugDetailBackdrop.classList.add("is-open");
  elements.bugDetailDrawer.classList.add("is-open");
  document.body.classList.add("is-bug-detail-drawer-open");
}
function openBugDetailDrawer(detail, trigger) {
  bugDetailReturnFocus = trigger || bugDetailReturnFocus;
  bugDetailReturnFocusID = String(detail?.bug?.id || bugDetailReturnFocusID);
  renderBugDetailDrawer(detail);
  showBugDetailShell();
  elements.bugDetailDrawer.querySelector("[data-bug-detail-close]")?.focus();
}
function closeBugDetailDrawer({ restoreFocus = true } = {}) {
  bugDetailRequestToken += 1;
  bugDetailEditingField = "";
  bugDetailSavingField = "";
  bugDetailFieldSnapshot = null;
  elements.bugDetailDrawer?.classList.remove("is-open");
  elements.bugDetailBackdrop?.classList.remove("is-open");
  document.body.classList.remove("is-bug-detail-drawer-open");
  if (elements.bugDetailDrawer) elements.bugDetailDrawer.hidden = true;
  if (elements.bugDetailBackdrop) elements.bugDetailBackdrop.hidden = true;
  const target = bugDetailReturnFocus;
  const id = bugDetailReturnFocusID;
  bugDetailReturnFocus = null;
  bugDetailReturnFocusID = "";
  if (!restoreFocus) return;
  if (target?.isConnected) target.focus();
  else elements.bugRows?.querySelector(`[data-bug-detail-trigger][data-bug-id="${id}"]`)?.focus();
}
```

- [ ] **Step 6: Run the focused tests**

Run: `node --test --test-name-pattern="defect detail loading|closing defect detail" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 3: Render the approved A-layout and complete field set

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`

- [ ] **Step 1: Write the failing renderer test**

```js
test("defect detail renders approved content and metadata", () => {
  for (const field of ["project_id", "assignee_id", "type", "status", "is_reproducible", "platforms", "severity", "priority", "found_version_id", "start_date", "due_date", "created_by"]) {
    assert.match(appJs, new RegExp(`["']${field}["']\\s*,`));
  }
  const body = extractFunctionBody(appJs, /function\s+renderBugDetailDrawer\s*\([^)]*\)\s*\{/);
  assert.match(body, /bug-detail-description/);
  assert.match(body, /bug-detail-reproduce-steps/);
  assert.match(body, /bug-detail-attachments/);
});
```

- [ ] **Step 2: Run the test and verify failure**

Run: `node --test --test-name-pattern="defect detail renders approved" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the renderer is absent.

- [ ] **Step 3: Define the exact metadata order and read-only rule**

```js
const bugDetailFields = [
  ["project_id", "项目", "project"], ["assignee_id", "负责人", "person"],
  ["type", "类型", "type"], ["status", "状态", "status"],
  ["is_reproducible", "是否必现", "reproducible"], ["platforms", "平台", "platform"],
  ["severity", "严重程度", "severity"], ["priority", "优先级", "priority"],
  ["found_version_id", "发现版本", "version"], ["start_date", "开始时间", "calendar"],
  ["due_date", "截止时间", "calendar"], ["created_by", "创建人", "person"],
];
function bugDetailFieldIsReadOnly(field) { return field === "created_by"; }
```

- [ ] **Step 4: Implement the complete renderer**

```js
function renderBugDetailDrawer(detail = state.bugDetail) {
  const bug = detail?.bug;
  if (!bug || !elements.bugDetailDrawerBody) return;
  elements.bugDetailDrawerTitle.textContent = bug.title || "缺陷详情";
  elements.bugDetailDrawerNumber.textContent = `#${bug.bug_code || 99999 + Number(bug.id)}`;
  const metadata = bugDetailFields.map(([field, labelText, icon]) => `
    <div class="bug-detail-meta-row" data-bug-detail-field="${field}">
      <span class="bug-create-field-icon" data-bug-create-icon="${icon}" aria-hidden="true">${bugDetailIcon(icon)}</span>
      <span class="bug-detail-row-label">${labelText}</span>
      ${renderBugDetailFieldValue(bug, field, { readOnly: bugDetailFieldIsReadOnly(field) })}
    </div>`).join("");
  elements.bugDetailDrawerBody.innerHTML = `
    <main class="bug-detail-main">
      <button type="button" class="bug-detail-title" data-bug-detail-edit="title">${escapeHTML(bug.title || "未命名缺陷")}</button>
      <section class="bug-detail-rich-section bug-detail-description"><h3>描述</h3><button type="button" data-bug-detail-edit="description">${renderBugRichText(bug.description) || "添加描述"}</button></section>
      <section class="bug-detail-rich-section bug-detail-reproduce-steps"><h3>复现步骤</h3><button type="button" data-bug-detail-edit="reproduce_steps">${renderBugRichText(bug.reproduce_steps) || "添加复现步骤"}</button></section>
      <section class="bug-detail-attachment-section"><h3>附件</h3><input type="file" data-bug-detail-attachment-input hidden /><button type="button" data-bug-detail-add-attachment>＋ 添加附件</button><div class="bug-detail-attachments">${(detail.attachments || []).map(renderBugDetailAttachment).join("")}</div></section>
    </main>
    <aside class="bug-detail-side"><h3>基本信息</h3>${metadata}</aside>`;
}
```

- [ ] **Step 5: Add the field rhythm CSS**

```css
body.ui-a-theme .bug-detail-meta-row {
  display: grid;
  grid-template-columns: 18px 74px minmax(0, 1fr);
  align-items: center;
  min-height: 40px;
  gap: 8px;
  color: #65778b;
  font: 14px/22px "Microsoft YaHei", "微软雅黑", sans-serif;
}
body.ui-a-theme .bug-detail-field-value { justify-self: start; border: 0; background: transparent; color: #111827; font: inherit; }
body.ui-a-theme .bug-detail-title {
  width: 100%; padding: 0 0 10px; border: 0; border-bottom: 1px solid #dfe7f1;
  background: transparent; color: #111827; font: 600 20px/30px "Microsoft YaHei", "微软雅黑", sans-serif; text-align: left;
}
```

- [ ] **Step 6: Run renderer and semantic-style tests**

Run: `node --test --test-name-pattern="defect detail renders approved|semantic tag|defect semantic" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 4: Implement direct editors and atomic auto-save

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`

- [ ] **Step 1: Write failing save and rollback tests**

```js
test("defect detail save patches, merges, and rerenders both surfaces", () => {
  const body = extractFunctionBody(appJs, /async\s+function\s+saveBugDetailField\s*\([^)]*\)\s*\{/);
  assert.match(body, /\/api\/v1\/bugs\/\$\{bugID\}/);
  assert.match(body, /method:\s*"PATCH"/);
  assert.match(body, /state\.bugs\s*=\s*state\.bugs\.map/);
  assert.match(body, /state\.bugDetail\s*=/);
  assert.match(body, /renderBugDetailDrawer/);
  assert.match(body, /renderBugs/);
});
test("defect detail save failure restores the snapshot and keeps the drawer open", () => {
  const body = extractFunctionBody(appJs, /async\s+function\s+saveBugDetailField\s*\([^)]*\)\s*\{/);
  assert.match(body, /bugDetailFieldSnapshot/);
  assert.match(body, /catch\s*\([^)]*\)[\s\S]*?state\.bugDetail\s*=\s*snapshot/);
  assert.doesNotMatch(body, /closeBugDetailDrawer/);
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `node --test --test-name-pattern="defect detail save" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because save logic is absent.

- [ ] **Step 3: Normalize all editor values**

```js
function bugDetailUpdateBody(field, value) {
  if (field === "platforms") return { platforms: Array.isArray(value) ? value : [] };
  if (field === "is_reproducible") return { is_reproducible: value === true || value === "true" };
  if (["project_id", "assignee_id", "found_version_id"].includes(field)) return { [field]: Number(value || 0) };
  if (["description", "reproduce_steps"].includes(field)) return { [field]: normalizeBugRichText(value) };
  return { [field]: typeof value === "string" ? value.trim() : value };
}
```

- [ ] **Step 4: Implement optimistic save with rollback**

```js
async function saveBugDetailField(field, value, dependencies = {}) {
  const request = dependencies.request || api;
  const current = state.bugDetail?.bug;
  const bugID = Number(current?.id);
  if (!bugID || bugDetailSavingField) return false;
  const body = bugDetailUpdateBody(field, value);
  if (field === "title" && !body.title) return false;
  const snapshot = structuredClone(state.bugDetail);
  bugDetailFieldSnapshot = snapshot;
  bugDetailSavingField = field;
  state.bugDetail = { ...state.bugDetail, bug: { ...current, ...body } };
  renderBugDetailDrawer(state.bugDetail);
  try {
    const result = field === "status"
      ? await request(`/api/v1/bugs/${bugID}/status`, { method: "PATCH", body: { status: body.status } })
      : await request(`/api/v1/bugs/${bugID}`, { method: "PATCH", body });
    const updated = result?.bug || { ...current, ...body };
    state.bugDetail = { ...state.bugDetail, ...result, bug: updated };
    state.bugs = state.bugs.map(item => Number(item.id) === bugID ? { ...item, ...updated } : item);
    bugDetailEditingField = "";
    bugDetailFieldSnapshot = null;
    renderBugDetailDrawer(state.bugDetail);
    renderBugs(state.bugs);
    return true;
  } catch (error) {
    state.bugDetail = snapshot;
    bugDetailFieldSnapshot = null;
    renderBugDetailDrawer(state.bugDetail);
    writeLog(error.message || "缺陷字段保存失败", true);
    return false;
  } finally {
    bugDetailSavingField = "";
  }
}
```

- [ ] **Step 5: Route each field to an existing editor contract**

```js
function renderBugDetailEditor(bug, field) {
  if (field === "platforms") return renderBugDetailPlatformPicker(bug.platforms || []);
  if (field === "assignee_id") return renderBugDetailAssigneePicker(bug);
  if (field === "start_date" || field === "due_date") return renderBugDetailDateTrigger(bug, field);
  if (field === "description" || field === "reproduce_steps") return renderBugDetailRichEditor(bug, field);
  return renderBugDetailCompactSelectOrInput(bug, field);
}
```

The concrete renderers must reuse the current compact dropdown options, assignee candidate helpers, global date panel, and bug rich-text toolbar. They copy the saved value on open and call `saveBugDetailField` only on selection or text commit.

- [ ] **Step 6: Run focused tests**

Run: `node --test --test-name-pattern="defect detail save" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 5: Wire exact left-click, right-click, outside-click, and close behavior

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js:11769-11845`
- Modify: `frontend/app.js:15833-15861`

- [ ] **Step 1: Write failing event-boundary tests**

```js
test("only a left click on the defect-name cell opens defect detail", () => {
  const body = extractFunctionBody(appJs, /function\s+handleBugRowsClick\s*\([^)]*\)\s*\{/);
  assert.match(body, /event\.button\s*!==\s*0/);
  assert.match(body, /closest\(\s*['"]\[data-bug-detail-trigger\]['"]\s*\)/);
  assert.match(body, /openBugDetailByID/);
});
test("defect-name right click remains context-menu only", () => {
  const body = extractFunctionBody(appJs, /function\s+handleBugRowsContextMenu\s*\([^)]*\)\s*\{/);
  assert.match(body, /openBugContextMenu/);
  assert.doesNotMatch(body, /openBugDetail/);
});
test("outside click closes an unchanged editor without saving", () => {
  assert.match(appJs, /function\s+closeBugDetailEditorWithoutCommit\s*\([^)]*\)\s*\{/);
  assert.match(appJs, /bugDetailEditingField\s*=\s*""[\s\S]*?renderBugDetailDrawer/);
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `node --test --test-name-pattern="only a left click|right click remains|outside click closes" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the title still enters table inline editing.

- [ ] **Step 3: Make the name cell the only drawer trigger**

```js
return cell(
  `<button class="bug-table-inline-editable bug-list-detail-entry" type="button" data-bug-detail-trigger data-bug-id="${escapeValue(editableBugID)}" data-bug-context-id="${escapeValue(editableBugID)}" aria-label="查看缺陷 ${escapeValue(row.number)} 详情">${escapeText(row.name)}</button>`,
  "bug-table-inline-cell",
  ` data-bug-context-id="${escapeValue(editableBugID)}"`,
);
```

Do not put `data-bug-detail-trigger` or `data-bug-inline-field="name"` on any other cell. Other fields retain their current inline-editor attributes.

- [ ] **Step 4: Route the list click**

```js
function handleBugRowsClick(event) {
  if (event.button !== 0) return;
  const inlineTrigger = event.target.closest("[data-bug-inline-field]");
  if (inlineTrigger) {
    event.stopPropagation();
    startBugTableInlineEdit(inlineTrigger);
    return;
  }
  const detailTrigger = event.target.closest("[data-bug-detail-trigger]");
  if (!detailTrigger || !elements.bugRows?.contains(detailTrigger)) return;
  event.preventDefault();
  event.stopPropagation();
  void openBugDetailByID(Number(detailTrigger.dataset.bugId), detailTrigger);
}
on(elements.bugRows, "click", handleBugRowsClick);
```

- [ ] **Step 5: Wire editor and drawer closing**

```js
function closeBugDetailEditorWithoutCommit() {
  bugDetailEditingField = "";
  bugDetailFieldSnapshot = null;
  renderBugDetailDrawer(state.bugDetail);
}
function readBugDetailEditorValue(editor) {
  if (bugDetailEditingField === "platforms") {
    return Array.from(editor.querySelectorAll('[name="platforms"]:checked'), input => input.value);
  }
  const control = editor.matches("input, select, textarea, [contenteditable=true]")
    ? editor
    : editor.querySelector("input, select, textarea, [contenteditable=true]");
  return control?.isContentEditable ? control.innerHTML : control?.value;
}
async function commitBugDetailEditor() {
  const field = bugDetailEditingField;
  const editor = elements.bugDetailDrawer?.querySelector("[data-bug-detail-editor]");
  if (!field || !editor) return true;
  return saveBugDetailField(field, readBugDetailEditorValue(editor));
}
async function closeBugDetailDrawerAfterCommit() {
  if (bugDetailEditingField && !await commitBugDetailEditor()) return false;
  closeBugDetailDrawer();
  return true;
}
on(elements.bugDetailBackdrop, "click", () => { void closeBugDetailDrawerAfterCommit(); });
on(elements.bugDetailDrawer, "click", event => {
  if (event.target.closest("[data-bug-detail-close]")) void closeBugDetailDrawerAfterCommit();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && elements.bugDetailDrawer?.classList.contains("is-open")) {
    event.preventDefault();
    void closeBugDetailDrawerAfterCommit();
  }
});
```

The existing `handleBugRowsContextMenu` continues to target `[data-bug-context-id]`, prevent the browser menu, and call only `openBugContextMenu`.

- [ ] **Step 6: Run focused tests**

Run: `node --test --test-name-pattern="only a left click|right click remains|outside click closes" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

### Task 6: Add attachment refresh and complete verification

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`
- Modify: `frontend/app.js`
- Modify: `frontend/index.html`

- [ ] **Step 1: Write failing attachment and accessibility tests**

```js
test("defect detail attachment upload refreshes the open drawer", () => {
  assert.match(appJs, /data-bug-detail-attachment-input/);
  assert.match(appJs, /\/api\/v1\/bugs\/\$\{bugID\}\/attachments/);
  assert.match(appJs, /await\s+openBugDetailByID\(bugID/);
});
test("defect detail supports backdrop, close button, Escape, and focus restoration", () => {
  assert.match(appJs, /on\(elements\.bugDetailBackdrop,\s*"click"/);
  assert.match(appJs, /data-bug-detail-close/);
  assert.match(appJs, /event\.key\s*===\s*"Escape"[\s\S]*?closeBugDetailDrawer/);
  assert.match(appJs, /bugDetailReturnFocus[\s\S]*?\.focus\(\)/);
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `node --test --test-name-pattern="defect detail attachment|defect detail supports" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL until upload and close paths are complete.

- [ ] **Step 3: Implement attachment upload through the existing API**

```js
async function uploadBugDetailAttachment(input) {
  const file = input?.files?.[0];
  const bugID = Number(state.bugDetail?.bug?.id);
  if (!file || !bugID) return false;
  const formData = new FormData();
  formData.append("file", file);
  input.disabled = true;
  try {
    await uploadForm(`/api/v1/bugs/${bugID}/attachments`, formData);
    await openBugDetailByID(bugID, bugDetailReturnFocus);
    return true;
  } catch (error) {
    writeLog(error.message || "附件上传失败", true);
    return false;
  } finally {
    input.disabled = false;
    input.value = "";
  }
}
```

Wire `[data-bug-detail-add-attachment]` to the hidden input and its `change` event to `uploadBugDetailAttachment`.

- [ ] **Step 4: Run all new focused tests**

Run: `node --test --test-name-pattern="defect detail|left click on the defect-name|right click remains|outside click closes" frontend/tests/ui-design-system.test.mjs`

Expected: PASS.

- [ ] **Step 5: Update the browser cache token consistently**

Replace `20260825-global-compact-dropdown-v6` with `20260825-bug-detail-drawer-v1` in `frontend/index.html` asset URLs and the matching assertion in `frontend/tests/ui-design-system.test.mjs`.

- [ ] **Step 6: Run the complete frontend suite**

Run: `node --test frontend/tests/*.test.mjs`

Expected: all defect-detail tests pass. The known unrelated test `global date panel stylesheet preserves the compact screenshot contract` may remain the sole failure (`280px` expected versus `calc(100vw - 16px)` actual); report it separately and do not change the time/date picker in this feature.

- [ ] **Step 7: Check whitespace**

Run: `git diff --check -- frontend/index.html frontend/styles-ui-system.css frontend/app.js frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0.

- [ ] **Step 8: Manually verify at `http://localhost:58427/`**

Verify left-click on the defect-name cell opens the correct drawer; right-click opens only share/edit/delete; other cells still edit inline; each drawer field auto-saves and updates the row; an unchanged dropdown closes on blank click without changing its value; backdrop, close button, and Esc close; rapid clicks on two defects show only the second.

- [ ] **Step 9: Commit only if the user requests a commit**

```powershell
git add -- frontend/index.html frontend/styles-ui-system.css frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: add editable defect detail drawer"
```
