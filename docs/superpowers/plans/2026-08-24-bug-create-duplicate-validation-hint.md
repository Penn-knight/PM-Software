# New Defect Duplicate Validation Hint Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the empty-title error under the title input while removing the duplicate copy from the new-defect footer.

**Architecture:** Preserve the existing field-level renderer and footer error channel. Change only the client-validation failure branch in `submitBugCreate`: it clears any stale footer error before validation, then renders the current validation message only through `setBugFieldError`; asynchronous submission errors continue to use `bugSubmissionDependencies().showError` and the footer container.

**Tech Stack:** Vanilla JavaScript, HTML, Node.js built-in test runner.

---

### Task 1: Lock the single-hint validation contract

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs` near the existing defect field-error and `submitBugCreate` tests
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing test**

Add a focused test that extracts and runs the production `submitBugCreate` body:

```js
test("defect create client validation keeps one field hint and no duplicate footer hint", () => {
  const submitBody = extractFunctionBody(
    appJs,
    /function\s+submitBugCreate\s*\(\s*submitIntent\s*\)\s*\{/,
  );
  const formErrors = [];
  const fieldErrors = [];
  const title = {
    attributes: {}, focused: 0,
    setAttribute(name, value) { this.attributes[name] = String(value); },
    focus() { this.focused += 1; },
  };
  const form = { elements: { title }, querySelector: () => null };
  const submit = new Function(
    "elements", "bugRichTextEditors", "setBugFormError", "setBugFieldError", "bugFormSnapshot",
    "validateBugCreateSnapshot", "currentBugCreateValidationContext", "submitBugWithAttachments", "bugSubmissionDependencies",
    `return function submitBugCreate(submitIntent) {${submitBody}}`,
  )(
    { bugForm: form },
    new Map([["create:description", { getValue() {} }]]),
    (_mode, message) => formErrors.push(message),
    (_form, field, message) => fieldErrors.push([field, message]),
    () => ({}),
    () => ({ ok: false, field: "title", message: "请输入缺陷标题" }),
    () => ({}),
    () => { throw new Error("invalid forms must not submit"); },
    () => ({}),
  );

  assert.equal(submit("close"), false);
  assert.deepEqual(formErrors, [""], "validation may clear a stale footer error but must not copy the field message there");
  assert.deepEqual(fieldErrors, [["", ""], ["title", "请输入缺陷标题"]]);
  assert.equal(title.attributes["aria-invalid"], "true");
  assert.equal(title.focused, 1);
  assert.match(html, /data-bug-form-error="create"/, "the footer channel remains available for system errors");
  assert.match(appJs, /showError:\s*message\s*=>\s*setBugFormError\(mode,\s*message\)/);
});
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```powershell
node --test --test-name-pattern="defect create client validation keeps one field hint" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because `formErrors` currently contains both `""` and `"请输入缺陷标题"`.

- [ ] **Step 3: Commit the red test**

```powershell
git add -- frontend/tests/ui-design-system.test.mjs
git commit -m "test: cover defect validation hint deduplication"
```

### Task 2: Stop copying field validation into the footer

**Files:**
- Modify: `frontend/app.js:5661-5680`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Apply the minimal production change**

Remove only the form-level message call from the invalid snapshot branch:

```js
if (!validation.ok) {
  setBugFieldError(elements.bugForm, validation.field, validation.message);
  const sourceControl = elements.bugForm.elements[validation.field];
  const focusControl = validation.field === "assignee_id"
    ? elements.bugForm.querySelector("[data-bug-create-assignee-trigger]")
    : sourceControl;
  sourceControl?.setAttribute?.("aria-invalid", "true");
  focusControl?.setAttribute?.("aria-invalid", "true");
  focusControl?.focus?.();
  return false;
}
```

Keep the earlier `setBugFormError("create", "")` call, the footer markup, and `bugSubmissionDependencies().showError` unchanged.

- [ ] **Step 2: Run the focused test and verify GREEN**

Run:

```powershell
node --test --test-name-pattern="defect create client validation keeps one field hint" frontend/tests/ui-design-system.test.mjs
```

Expected: PASS.

- [ ] **Step 3: Run related defect validation tests**

Run:

```powershell
node --test --test-name-pattern="defect create client validation|defect create field errors|defect field errors clear|defect create owner stays synchronized" frontend/tests/ui-design-system.test.mjs
```

Expected: all selected tests PASS.

- [ ] **Step 4: Commit the behavior change**

```powershell
git add -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "fix: remove duplicate defect footer validation hint"
```

### Task 3: Refresh the browser cache contract and verify regression safety

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Replace the current cache token exactly**

Replace every occurrence of:

```text
20260822-bug-rich-text-enter-continuation-v1
```

with:

```text
20260824-bug-create-validation-hint-v1
```

Expected occurrence counts remain `index.html: 6`, `app.js: 3`, `ui-design-system.test.mjs: 22`; the old token count becomes zero.

- [ ] **Step 2: Run syntax checks**

```powershell
node --check frontend/app.js
node --check frontend/tests/ui-design-system.test.mjs
```

Expected: both commands exit `0`.

- [ ] **Step 3: Run the complete UI test file**

```powershell
node --test frontend/tests/ui-design-system.test.mjs
```

Expected: the new regression passes. If the known global date panel assertion still reports `280px` versus `calc(100vw - 16px)`, record it as unrelated rather than claiming a completely green file.

- [ ] **Step 4: Run the full frontend suite**

```powershell
node --test frontend/tests/*.test.mjs
```

Expected: no new failures beyond the already known global date panel assertion.

- [ ] **Step 5: Audit the exact diff**

```powershell
git diff --check -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git diff -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
```

Expected: no whitespace errors; functional diff contains only the regression test, removal of the duplicate form-error call, and cache-token replacement.

- [ ] **Step 6: Commit the cache refresh**

```powershell
git add -- frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "chore: refresh defect validation assets"
```
