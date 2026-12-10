# Task Detail Media Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Task Center detail attachments reuse the Defect Center media rules: upload multiple images/videos, show thumbnails, and preview images or play videos on click.

**Architecture:** Extract the defect-only MIME/extension classifier, authenticated Blob loader, object-URL cleanup, and DOM media factory into resource-neutral helpers. Keep task and defect caches, preview request counters, drawer state, deletion permissions, and event selectors separate so the two detail drawers cannot interfere with one another.

**Tech Stack:** Vanilla JavaScript, HTML, CSS, Node.js built-in test runner (`node --test`).

---

### Task 1: Shared media attachment helpers

**Files:**
- Modify: `frontend/app.js:13986-14231`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing shared-helper test**

Add a test that extracts and executes the desired resource-neutral classifier and asserts MIME-first and extension-fallback behavior:

```js
test("task and defect attachments share one media classifier", () => {
  const body = extractFunctionBody(appJs, /function\s+attachmentMediaKind\s*\(\s*attachment\s*\)\s*\{/);
  assert.notEqual(body, "");
  const classify = new Function(`return function attachmentMediaKind(attachment) {${body}}`)();
  assert.equal(classify({ content_type: "image/png", file_name: "x.bin" }), "image");
  assert.equal(classify({ content_type: "video/mp4", file_name: "x.bin" }), "video");
  assert.equal(classify({ content_type: "application/octet-stream", file_name: "x.WEBP" }), "image");
  assert.equal(classify({ content_type: "application/octet-stream", file_name: "x.webm" }), "video");
  assert.equal(classify({ content_type: "application/pdf", file_name: "x.pdf" }), "file");
  assert.doesNotMatch(appJs, /function\s+bugDetailAttachmentMediaKind\s*\(/);
});
```

- [ ] **Step 2: Run the test and verify RED**

Run: `node --test --test-name-pattern="share one media classifier" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because `attachmentMediaKind` does not exist and the defect-only classifier still exists.

- [ ] **Step 3: Implement the shared helpers**

Rename `bugDetailAttachmentMediaKind` to `attachmentMediaKind` and update every caller. Replace the defect-specific Blob loader internals with reusable functions while retaining the defect cache wrapper:

```js
function attachmentMediaKind(attachment) {
  const contentType = String(attachment?.content_type || "").trim().toLowerCase();
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  const fileName = String(attachment?.file_name || "").trim().toLowerCase();
  if (/\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/.test(fileName)) return "image";
  if (/\.(?:m4v|mov|mp4|mpeg|mpg|ogv|webm)$/.test(fileName)) return "video";
  return "file";
}

function loadAttachmentMedia(attachment, cache) {
  const attachmentID = Number(attachment?.id);
  if (!Number.isSafeInteger(attachmentID) || attachmentID <= 0) return Promise.reject(new Error("无效附件"));
  if (cache.has(attachmentID)) return cache.get(attachmentID);
  const request = (async () => {
    const headers = state.token ? { Authorization: `Bearer ${state.token}` } : {};
    const response = await fetch(`/api/v1/attachments/${attachmentID}/download`, { headers });
    if (!response.ok) throw new Error("附件预览加载失败");
    const blob = await response.blob();
    const kind = attachmentMediaKind({ ...attachment, content_type: blob.type || attachment.content_type });
    if (kind === "file") throw new Error("该附件不支持媒体预览");
    return { kind, url: URL.createObjectURL(blob) };
  })().catch(error => {
    cache.delete(attachmentID);
    throw error;
  });
  cache.set(attachmentID, request);
  return request;
}

function clearAttachmentMediaURLs(cache) {
  const requests = [...cache.values()];
  cache.clear();
  requests.forEach(request => Promise.resolve(request).then(media => {
    if (media?.url) URL.revokeObjectURL(media.url);
  }).catch(() => {}));
}

function createAttachmentMediaElement(media, { preview = false } = {}) {
  const element = document.createElement(media.kind === "video" ? "video" : "img");
  element.src = media.url;
  if (media.kind === "video") {
    element.preload = "metadata";
    element.playsInline = true;
    element.muted = !preview;
    if (preview) element.controls = true;
  } else {
    element.alt = "";
  }
  return element;
}
```

Keep `loadBugDetailAttachmentMedia`, `clearBugDetailAttachmentMediaURLs`, and `createBugDetailAttachmentMediaElement` as thin wrappers so existing defect behavior and tests remain stable.

- [ ] **Step 4: Run shared and existing defect tests and verify GREEN**

Run: `node --test --test-name-pattern="media classifier|defect detail media attachments" frontend/tests/ui-design-system.test.mjs`

Expected: PASS with no failures.

- [ ] **Step 5: Commit only Task 1 files**

```powershell
git add -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "refactor: share attachment media helpers"
```

### Task 2: Task attachment thumbnails and preview overlay

**Files:**
- Modify: `frontend/index.html:3052-3085`
- Modify: `frontend/app.js:13986-14290,15578-15586,17145-17182,18492-18520,18872-19166,19222-19355`
- Modify: `frontend/styles-ui-system.css:1445-1525`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing task rendering and interaction tests**

Add tests asserting that:

```js
assert.match(renderTaskBody, /attachmentMediaKind/);
assert.match(renderTaskBody, /data-task-detail-attachment-preview/);
assert.match(renderTaskBody, /data-task-detail-attachment-thumbnail/);
assert.match(videoMarkup, /task-detail-attachment-play/);
assert.match(fileMarkup, /data-task-detail-attachment-download/);
assert.match(uncommentedHtml, /data-task-detail-media-preview[^>]*hidden/);
assert.match(appJs, /function\s+hydrateTaskDetailAttachmentMediaPreviews\s*\(/);
assert.match(appJs, /function\s+openTaskDetailAttachmentPreview\s*\(/);
assert.match(taskClickBody, /data-task-detail-attachment-preview[\s\S]*?openTaskDetailAttachmentPreview/);
assert.match(taskClickBody, /data-task-detail-media-preview-close/);
assert.match(closeBody, /clearTaskDetailAttachmentMediaURLs\s*\(/);
```

The executable render fixture must verify an image, video, and PDF, and confirm delete markup still depends on `canDeleteTaskAttachment`.

- [ ] **Step 2: Run the test and verify RED**

Run: `node --test --test-name-pattern="task detail media attachments" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because task attachments only render filename download pills and no task preview overlay exists.

- [ ] **Step 3: Implement task media state and rendering**

Add task-owned state:

```js
const taskDetailAttachmentMediaURLs = new Map();
let taskDetailMediaPreviewTrigger = null;
let taskDetailMediaPreviewRequest = 0;
```

Change `renderTaskDetailAttachment` to use `attachmentMediaKind`, render media cards with `data-task-detail-attachment-preview`, a thumbnail placeholder, a video play marker, and the existing independent delete button. Keep ordinary files as `data-task-detail-attachment-download`.

Add task wrappers and hydration mirroring the defect flow:

```js
function loadTaskDetailAttachmentMedia(attachment) {
  return loadAttachmentMedia(attachment, taskDetailAttachmentMediaURLs);
}

function clearTaskDetailAttachmentMediaURLs() {
  clearAttachmentMediaURLs(taskDetailAttachmentMediaURLs);
}
```

During hydration, capture the current task ID before awaiting and only replace the thumbnail if the button is still connected and `state.taskDetail.task.id` is unchanged.

- [ ] **Step 4: Add the task preview overlay and events**

Inside `#taskDetailDrawer`, add an overlay using task-specific IDs and selectors:

```html
<div class="bug-detail-media-preview task-detail-media-preview" data-task-detail-media-preview hidden>
  <div class="bug-detail-media-preview-dialog" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="taskDetailMediaPreviewTitle">
    <header><h3 id="taskDetailMediaPreviewTitle">附件预览</h3><button type="button" data-task-detail-media-preview-close aria-label="关闭附件预览">×</button></header>
    <div class="bug-detail-media-preview-stage" data-task-detail-media-preview-stage aria-live="polite"><span>正在加载...</span></div>
  </div>
</div>
```

Implement `openTaskDetailAttachmentPreview`, `closeTaskDetailAttachmentPreview`, and Escape handling with the shared loader/factory. Handle preview/close selectors before download. Call hydration after each task drawer render. Call preview close and media URL cleanup from `closeTaskDetailDrawer`.

- [ ] **Step 5: Add thumbnail styling and verify GREEN**

Make task media cards reuse the approved visual measurements: three-column gallery, square thumbnail, `object-fit: cover`, centered play marker, and centered 22px delete button. Preserve the current filename-pill rules for non-media files.

Run: `node --test --test-name-pattern="task detail media attachments|task attachment delete|defect detail media attachments" frontend/tests/ui-design-system.test.mjs`

Expected: PASS with no failures.

- [ ] **Step 6: Commit only Task 2 files**

```powershell
git add -- frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: preview task detail media attachments"
```

### Task 3: Multiple image/video upload with stale-session protection

**Files:**
- Modify: `frontend/app.js:17173,18272-18288,19167-19183`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing upload tests**

Add markup assertions for `accept="image/*,video/*"` and `multiple`. Extract the dependency-injected upload helper and verify:

```js
const result = await upload({ taskID: 18, files: [{ name: "one.png" }, { name: "two.mp4" }] }, {
  isCurrent: () => true,
  upload: async (url, body) => calls.push([url, body.get("file").name]),
  refresh: async id => refreshed.push(id),
  log: message => errors.push(message),
});
assert.deepEqual(calls, [
  ["/api/v1/tasks/18/attachments", "one.png"],
  ["/api/v1/tasks/18/attachments", "two.mp4"],
]);
assert.deepEqual(refreshed, [18]);
assert.deepEqual(errors, []);
assert.equal(result.uploaded, 2);
```

Add a second case where the first upload rejects, the second succeeds, the error contains `one.png`, and refresh still happens exactly once. Add a stale case where `isCurrent()` becomes false and no refresh is applied.

- [ ] **Step 2: Run the upload tests and verify RED**

Run: `node --test --test-name-pattern="task detail attachment upload" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL because the input is single-file and `uploadTaskDetailAttachment` only reads `files[0]`.

- [ ] **Step 3: Implement the dependency-injected multi-file loop**

Add a pure orchestration function and keep the DOM wrapper small:

```js
async function uploadTaskDetailAttachmentsWithDependencies(snapshot, dependencies) {
  let uploaded = 0;
  const failures = [];
  for (const file of snapshot.files) {
    const body = new FormData();
    body.set("file", file);
    try {
      await dependencies.upload(`/api/v1/tasks/${snapshot.taskID}/attachments`, body);
      uploaded += 1;
    } catch (error) {
      const message = `${file.name}：${error?.message || "附件上传失败"}`;
      failures.push(message);
      dependencies.log(message);
    }
  }
  if (dependencies.isCurrent()) await dependencies.refresh(snapshot.taskID);
  return { uploaded, failures };
}
```

The DOM wrapper snapshots `task.id` and `Array.from(input.files)`, disables the input, invokes the helper, clears `input.value`, and only re-enables a still-connected input belonging to the same current task.

- [ ] **Step 4: Set the approved input contract**

Change the task detail input to:

```html
<input type="file" data-task-detail-attachment-input accept="image/*,video/*" multiple hidden />
```

- [ ] **Step 5: Run upload and regression tests and verify GREEN**

Run: `node --test --test-name-pattern="task detail attachment upload|task attachment delete|defect detail attachment upload" frontend/tests/ui-design-system.test.mjs`

Expected: PASS with no failures.

- [ ] **Step 6: Commit only Task 3 files**

```powershell
git add -- frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "feat: upload task media attachments"
```

### Task 4: Cache token and complete regression verification

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write the failing cache-token assertion**

Update the test to require one new token, `20260831-task-detail-media-attachments-v14`, on both the app script and UI stylesheet references.

- [ ] **Step 2: Run the cache test and verify RED**

Run: `node --test --test-name-pattern="cache" frontend/tests/ui-design-system.test.mjs`

Expected: FAIL while HTML still references the prior token.

- [ ] **Step 3: Update only matching cache tokens**

Replace `20260828-bug-list-attachment-clean-v13` with `20260831-task-detail-media-attachments-v14` in `frontend/index.html` and matching test expectations.

- [ ] **Step 4: Run the focused suite and verify GREEN**

Run: `node --test --test-name-pattern="task detail media attachments|task detail attachment upload|task attachment delete|defect detail media attachments|defect detail attachment upload|cache" frontend/tests/ui-design-system.test.mjs`

Expected: PASS with no failures.

- [ ] **Step 5: Run the full frontend UI suite**

Run: `node --test frontend/tests/ui-design-system.test.mjs`

Expected: all tests PASS, zero failures.

- [ ] **Step 6: Run syntax and diff checks**

Run: `node --check frontend/app.js`

Expected: exit code 0 and no syntax errors.

Run: `git diff --check -- frontend/app.js frontend/index.html frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs`

Expected: exit code 0 and no whitespace errors.

- [ ] **Step 7: Commit the cache update**

```powershell
git add -- frontend/index.html frontend/tests/ui-design-system.test.mjs
git commit -m "chore: refresh task attachment assets"
```

