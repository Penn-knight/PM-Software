# Quick-Create Status Dot Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the non-interactive empty circle before the title input in both task and defect inline quick-create rows without changing status fields or creation behavior.

**Architecture:** Delete the two decorative spans at their render sources and remove their now-unused shared CSS rule. Keep the existing title-cell flex layout, task status selector, defect defaults, keyboard behavior, and column behavior intact. Finish by advancing the unified frontend cache token so browsers load the changed JavaScript and CSS.

**Tech Stack:** Vanilla JavaScript ES modules, HTML, CSS, Node.js built-in test runner.

---

## File map

- `frontend/app.js`: owns the task quick-create row and defect quick-create name-cell markup.
- `frontend/styles-ui-system.css`: owns the shared 14px circular decoration rule; no other quick-create layout rule should change.
- `frontend/tests/ui-design-system.test.mjs`: executes the production renderers and enforces markup, CSS, status-field, and cache contracts.
- `frontend/index.html`: owns the five local stylesheet URLs and the `app.js` entry URL.

The working tree already contains unrelated changes, and `frontend/app.js` is untracked. Do not stage or commit frontend files; preserve all surrounding edits.

### Task 1: Remove the two decorative circles

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:6231-6290`
- Modify: `frontend/tests/ui-design-system.test.mjs:7983-8010`
- Modify: `frontend/tests/ui-design-system.test.mjs:21590-21625`
- Modify: `frontend/app.js:6876-6894`
- Modify: `frontend/app.js:10784-10795`
- Modify: `frontend/styles-ui-system.css:7428-7436`

- [ ] **Step 1: Add an executable failing task-renderer assertion**

In `task inline quick-create validates, submits, and can be cancelled`, execute the extracted production `renderTaskQuickCreateRow` body with a fake target body:

```js
  const taskQuickCreateRows = { hidden: true, innerHTML: "" };
  const renderQuickCreateRow = new Function(
    "elements",
    "taskQuickCreateOpen",
    "taskQuickCreateDraft",
    "createTaskQuickCreateDraft",
    "escapeHTML",
    "renderTaskQuickCreateField",
    `return function renderTaskQuickCreateRow(visibleFieldKeys) {${quickCreateRenderer}}`,
  )(
    { taskQuickCreateRows },
    true,
    { title: "待创建任务" },
    () => ({ title: "" }),
    (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    (fieldKey) => `<td data-task-field-key="${fieldKey}"></td>`,
  );
  renderQuickCreateRow(["status"]);
  assert.match(taskQuickCreateRows.innerHTML, /id="taskQuickCreateTitle"/);
  assert.doesNotMatch(
    taskQuickCreateRows.innerHTML,
    /class="task-quick-create-status"/,
    "the task draft title must not render the decorative empty circle",
  );
```

This runs the real production function body rather than only matching source text.

- [ ] **Step 2: Change the executable defect-renderer assertion to require no circle**

The existing defect test already executes `renderBugQuickCreateField`. Replace its positive circle assertion with:

```js
  assert.doesNotMatch(
    nameField,
    /class="bug-quick-create-status-dot"/,
    "the defect draft name must not render the decorative empty circle",
  );
  assert.match(nameField, /id="bugQuickCreateTitle" class="bug-quick-create-title"/);
```

Keep all assertions for the title input and fixed defaults.

- [ ] **Step 3: Change the CSS contract to reject the obsolete selectors while protecting real status controls**

Replace the old positive `.bug-quick-create-status-dot` assertion in `defect and task quick-create rows share dimensions, colors, and focus treatment` with:

```js
  assert.doesNotMatch(
    uncommentedSystemCss,
    /body\.ui-a-theme \.task-quick-create-status\s*,[\s\S]*?body\.ui-a-theme \.bug-quick-create-status-dot\s*\{/,
    "quick-create drafts must not keep the obsolete empty-circle style",
  );
  assert.match(
    appJs,
    /fieldKey === "status"[\s\S]*?task-quick-create-status-select[\s\S]*?data-task-quick-create-field="status"/,
    "removing the decoration must retain the editable task status field",
  );
```

Keep the title-cell dimensions, flex alignment, input border, and focus-treatment assertions.

- [ ] **Step 4: Run the focused tests and verify RED**

Run:

```powershell
node --test --test-name-pattern "task inline quick-create validates|defect and task quick-create rows share|defect inline quick-create exposes" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because both renderers still emit the old classes and the CSS rule still exists. Confirm the failures are assertion failures about the decorative circles, not harness errors.

- [ ] **Step 5: Remove only the task decoration markup**

Change the task title cell in `renderTaskQuickCreateRow` to:

```js
      <td class="task-quick-create-title-cell">
        <input id="taskQuickCreateTitle" class="task-quick-create-title" type="text" maxlength="255" autocomplete="off" placeholder="输入标题，回车确认" aria-label="任务标题" value="${escapeHTML(taskQuickCreateDraft.title)}" />
      </td>
```

Do not change `renderTaskQuickCreateField("status")` or `.task-quick-create-status-select`.

- [ ] **Step 6: Remove only the defect decoration markup**

Change the `name` branch of `renderBugQuickCreateField` to return the existing title input without the empty span:

```js
    return `<td class="bug-quick-create-cell bug-quick-create-name-cell" data-bug-column-key="name"><input id="bugQuickCreateTitle" class="bug-quick-create-title" type="text" autocomplete="off" maxlength="255" placeholder="输入标题，回车确认" aria-label="缺陷名称" value="${escapeAttribute(bugQuickCreateDraft?.title || "")}"${submitting ? " readonly" : ""} /></td>`;
```

Do not change defect defaults, title synchronization, submission, or busy ownership.

- [ ] **Step 7: Delete only the unused circle CSS block**

Remove this complete block from `styles-ui-system.css`:

```css
body.ui-a-theme .task-quick-create-status,
body.ui-a-theme .bug-quick-create-status-dot {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  border: 1px solid #BAC4D1;
  border-radius: 50%;
  background: #fff;
}
```

Do not remove the adjacent `.task-quick-create-status-cell` or `.task-quick-create-status-select` rules.

- [ ] **Step 8: Run focused and related regression tests and verify GREEN**

Run:

```powershell
node --test --test-name-pattern "task.*quick-create|quick-create.*task|defect.*quick-create|quick-create.*defect" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all selected tests pass; syntax and whitespace checks exit `0`. Existing LF/CRLF conversion warnings are informational only.

- [ ] **Step 9: Leave the frontend edits unstaged**

Run:

```powershell
git status --short -- frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: the three files remain modified/untracked according to their pre-existing workspace state. Do not commit them.

### Task 2: Advance the unified frontend cache token

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs:3167,3192,6978,21222 and all cache fixtures`
- Modify: `frontend/index.html:8-12,3013`
- Modify: `frontend/app.js:1-2`

Use the exact new token `20260817-quick-create-no-status-dot-v1`.

- [ ] **Step 1: Update only the central cache-contract expectation first**

In `defect fixed fields cache contract uses one version for every local frontend asset`, change:

```js
  const expectedVersion = "20260817-quick-create-no-status-dot-v1";
```

Do not update production URLs yet.

- [ ] **Step 2: Run the focused cache test and verify RED**

Run:

```powershell
node --test --test-name-pattern "defect fixed fields cache contract uses one version" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because HTML and module imports still use `20260817-bug-column-width-project-v1`.

- [ ] **Step 3: Update every active local asset URL and cache fixture**

Replace `20260817-bug-column-width-project-v1` with `20260817-quick-create-no-status-dot-v1` in exactly:

- the five local stylesheet URLs and `app.js` script URL in `frontend/index.html`;
- the two static module imports at the top of `frontend/app.js`;
- every corresponding cache expectation/fixture in `frontend/tests/ui-design-system.test.mjs`.

Do not change resource paths, external CDN URLs, or business strings.

- [ ] **Step 4: Verify the cache contract and absence of the old token**

Run:

```powershell
node --test --test-name-pattern "cache contract|cache version|versions every entry asset" frontend/tests/ui-design-system.test.mjs
rg -n --fixed-strings "20260817-bug-column-width-project-v1" frontend
rg -n --fixed-strings "20260817-quick-create-no-status-dot-v1" frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: cache tests pass; the old-token `rg` returns no matches; the new token appears in all local entry contracts.

- [ ] **Step 5: Run complete automated verification**

Run:

```powershell
node --test frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/*.test.mjs
node --check frontend/app.js
node --check frontend/global-date-panel.js
node --check frontend/date-reminder-toasts.js
git diff --check -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: all tests pass with zero failures; syntax and whitespace checks exit `0`.

- [ ] **Step 6: Leave the frontend edits unstaged**

Run:

```powershell
git status --short -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
```

Expected: existing frontend modifications remain in place and no frontend file is staged or committed.

### Task 3: Browser acceptance without credential transmission

**Files:**
- Verify only; no file modifications.

- [ ] **Step 1: Open or reload the local application**

Use the in-app browser at `http://localhost:8080/`. Reload after the code change because this frontend does not rely on hot reload.

- [ ] **Step 2: Verify the loaded resource version**

Inspect the five local stylesheet links, `app.js` script, and module imports. Expected: active local assets use `20260817-quick-create-no-status-dot-v1`.

- [ ] **Step 3: Verify quick-create appearance when an authenticated session already exists**

If the selected browser already has a signed-in session:

1. Open Task Center, click “新建任务”, and verify the task title begins at the normal cell inset with no empty circle.
2. Open Defect Management, click “新建缺陷”, and verify the defect title begins at the normal cell inset with no empty circle.
3. Confirm the task status selector still exists and both title inputs still accept focus.

Do not submit a task or defect.

- [ ] **Step 4: Handle an unauthenticated browser safely**

If the browser shows the login page, do not type or transmit usernames or passwords. Record that resource/DOM and automated verification succeeded but authenticated visual interaction was not performed.

- [ ] **Step 5: Final handoff**

Report:

- the two removed render elements;
- the retained task status field and unchanged create flows;
- focused and full test counts;
- browser verification scope;
- that frontend changes remain unstaged in the dirty workspace.
