# Task Attachment Delete Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a permission-checked, hover-accessible delete action with a custom confirmation dialog for standalone task attachments.

**Architecture:** Add a store-level `DeleteAttachment` operation implemented atomically by both stores, expose it through `DELETE /api/v1/attachments/{id}`, and clean the backing object after the record becomes inaccessible. Render delete controls only for uploaders/project managers, while treating the backend as the final authorization boundary.

**Tech Stack:** Go `net/http`, Memory/MySQL CLI stores, vanilla JavaScript, HTML/CSS, Go tests, Node test runner.

---

## File map

- `backend/internal/store/interface.go`: store deletion contract.
- `backend/internal/store/memory.go`: locked in-memory deletion, permission check, activity.
- `backend/internal/store/store_test.go`: real Memory Store deletion behavior.
- `backend/internal/store/mysql_cli.go`: MySQL soft-delete/activity transaction builder.
- `backend/internal/store/mysql_cli_test.go`: SQL contract and mapper tests.
- `backend/internal/app/app.go`: DELETE routing, scope guard, storage cleanup.
- `backend/internal/app/app_test.go`: end-to-end HTTP authorization and local-file cleanup.
- `frontend/index.html`: accessible confirmation dialog shell.
- `frontend/app.js`: permission projection, dialog state, DELETE request, refresh wiring.
- `frontend/styles-ui-system.css`: attachment container, hover/focus delete control, dialog styling.
- `frontend/tests/ui-design-system.test.mjs`: executable UI state-machine and static accessibility/CSS contracts.
- `backend/internal/docs/openapi.go`, `backend/internal/docs/openapi_test.go`: DELETE endpoint contract.

### Task 1: Memory Store deletion contract

**Files:**
- Modify: `backend/internal/store/interface.go:111-114`
- Modify: `backend/internal/store/memory.go:3703-3770`
- Test: `backend/internal/store/store_test.go`

- [ ] **Step 1: Write the failing Memory Store tests**

Add tests that create a standalone task attachment and assert: uploader succeeds, project owner/admin succeeds, another member receives `ErrUnauthorized`, comment attachments return `ErrNotFound`, the attachment disappears from `AttachmentByID`/`ListAttachments`, and the newest activity has action `attachment_deleted` with the file name.

```go
deleted, err := subject.DeleteAttachment(attachment.ID, uploader)
if err != nil || deleted.ID != attachment.ID {
    t.Fatalf("DeleteAttachment = %+v, %v", deleted, err)
}
if _, ok := subject.AttachmentByID(attachment.ID); ok {
    t.Fatal("deleted attachment remains addressable")
}
if _, err := subject.DeleteAttachment(commentAttachment.ID, uploader); !errors.Is(err, store.ErrNotFound) {
    t.Fatalf("comment attachment delete err = %v", err)
}
```

- [ ] **Step 2: Verify RED**

Run from `backend`:

```powershell
$env:GOCACHE = "$PWD\.codex-tmp\gocache-attachment-delete"
go test ./internal/store -run 'TestMemoryDeleteTaskAttachment' -count=1
```

Expected: compile failure because `DeleteAttachment` is absent.

- [ ] **Step 3: Add the contract and minimal Memory Store implementation**

```go
// interface.go
DeleteAttachment(attachmentID int64, actor domain.User) (domain.Attachment, error)

// memory.go
func (store *MemoryStore) DeleteAttachment(attachmentID int64, actor domain.User) (domain.Attachment, error) {
    store.mu.Lock()
    defer store.mu.Unlock()
    attachment, ok := store.attachments[attachmentID]
    if !ok || attachment.TargetType != "task" || attachment.CommentID != 0 {
        return domain.Attachment{}, ErrNotFound
    }
    if attachment.UploadedBy != actor.ID && !store.canManageProjectLocked(actor, attachment.ProjectID) {
        return domain.Attachment{}, ErrUnauthorized
    }
    delete(store.attachments, attachmentID)
    store.appendActivityLocked(attachment.ProjectID, actor.ID, "task", attachment.TargetID, "attachment_deleted", attachment.FileName, "")
    return attachment, nil
}
```

- [ ] **Step 4: Verify GREEN**

Run the focused command, then `go test ./internal/store -count=1`. Expected: PASS.

- [ ] **Step 5: Commit this task if repository-write authorization is available**

```bash
git add backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/store_test.go
git commit -m "feat: delete standalone task attachments in memory store"
```

### Task 2: MySQL soft-delete transaction

**Files:**
- Modify: `backend/internal/store/mysql_cli.go:2628-2697`
- Test: `backend/internal/store/mysql_cli_test.go`

- [ ] **Step 1: Write failing SQL and behavior-contract tests**

Test `buildDeleteTaskAttachmentSQL` for one transaction containing a guarded `UPDATE attachments SET deleted_at = NOW()`, `ROW_COUNT()`, and conditional `INSERT INTO activity_logs` with `attachment_deleted`. Test that `DeleteAttachment` rejects comment/non-task records before mutation.

```go
sql := buildDeleteTaskAttachmentSQL(17, attachment, actor)
for _, fragment := range []string{
    "START TRANSACTION",
    "UPDATE attachments SET deleted_at = NOW() WHERE id = 17 AND deleted_at IS NULL",
    "SET @attachment_deleted = ROW_COUNT()",
    "'attachment_deleted'",
    "COMMIT",
} {
    if !strings.Contains(sql, fragment) { t.Fatalf("missing %q in %s", fragment, sql) }
}
```

- [ ] **Step 2: Verify RED**

```powershell
go test ./internal/store -run 'TestBuildDeleteTaskAttachmentSQL|TestMySQLDeleteAttachment' -count=1
```

Expected: compile failure for the missing builder/method.

- [ ] **Step 3: Implement the transaction and method**

The builder must use escaped values and return a final `SELECT @attachment_deleted AS deleted`. `DeleteAttachment` must load the live attachment, enforce standalone-task scope, authorize uploader or `CanManageProject`, execute the builder once, require `deleted=1`, and return the original attachment.

```go
func (store *MySQLCLIStore) DeleteAttachment(id int64, actor domain.User) (domain.Attachment, error) {
    attachment, ok := store.AttachmentByID(id)
    if !ok || attachment.TargetType != "task" || attachment.CommentID != 0 { return domain.Attachment{}, ErrNotFound }
    if attachment.UploadedBy != actor.ID && !store.CanManageProject(actor, attachment.ProjectID) { return domain.Attachment{}, ErrUnauthorized }
    rows, err := store.queryRows(buildDeleteTaskAttachmentSQL(id, attachment, actor))
    if err != nil { return domain.Attachment{}, err }
    if len(rows) == 0 || toInt64(rows[len(rows)-1]["deleted"]) != 1 { return domain.Attachment{}, ErrNotFound }
    return attachment, nil
}
```

- [ ] **Step 4: Verify GREEN**

Run focused tests and `go test ./internal/store -count=1`. Expected: PASS.

- [ ] **Step 5: Commit if authorized**

```bash
git add backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go
git commit -m "feat: soft delete task attachments in mysql"
```

### Task 3: DELETE HTTP API and storage cleanup

**Files:**
- Modify: `backend/internal/app/app.go:3865-3915`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: Write failing HTTP tests**

Create real multipart task attachments and verify uploader/owner/admin receive `204`; ordinary member receives `403`; comment attachment and repeated delete receive `404`; a successful local delete removes the staged file; a store failure leaves it intact.

```go
response := request(t, server, http.MethodDelete, "/api/v1/attachments/"+itoa(attachmentID), nil, uploaderToken)
if response.Code != http.StatusNoContent { t.Fatalf("status=%d body=%s", response.Code, response.Body.String()) }
download := request(t, server, http.MethodGet, "/api/v1/attachments/"+itoa(attachmentID)+"/download", nil, uploaderToken)
if download.Code != http.StatusNotFound { t.Fatalf("download status=%d", download.Code) }
```

- [ ] **Step 2: Verify RED**

```powershell
go test ./internal/app -run 'TestTaskAttachmentDelete' -count=1
```

Expected: DELETE returns `404` because routing is absent.

- [ ] **Step 3: Add routing, scope guard, deletion and cleanup**

Route `DELETE /api/v1/attachments/{id}` to `attachmentDelete`. The handler authenticates, verifies standalone-task scope before calling the store, maps store errors with `writeStoreError`, returns `204`, then best-effort removes both possible backing locations:

```go
func (app *App) deleteAttachmentObject(attachment domain.Attachment) {
    if app.minio != nil {
        if err := app.minio.DeleteObject(attachment.StorageKey); err != nil { log.Printf("delete minio attachment %d: %v", attachment.ID, err) }
    }
    path := filepath.Join(uploadDirectory(), attachment.StorageKey)
    if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) { log.Printf("delete local attachment %d: %v", attachment.ID, err) }
}
```

- [ ] **Step 4: Verify GREEN**

Run focused tests and `go test ./internal/app -count=1`. Expected: PASS.

- [ ] **Step 5: Commit if authorized**

```bash
git add backend/internal/app/app.go backend/internal/app/app_test.go
git commit -m "feat: expose task attachment delete endpoint"
```

### Task 4: Frontend permission, dialog, deletion state machine and styles

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js:10120-10130,11159-11195,12735-13025`
- Modify: `frontend/styles-ui-system.css:832-845,1789-1792,2248-2260`
- Test: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing executable frontend tests**

Extract and execute helpers for `canDeleteTaskAttachment`, dialog open/cancel/confirm, and the async delete state machine. Assert uploader/owner/admin visibility, ordinary member invisibility, cancel/Escape zero requests, one DELETE while pending, success refreshes detail/activity, and failure preserves state.

```js
assert.equal(canDeleteTaskAttachment({ uploaded_by: 7 }, { id: 7 }, { owner_id: 9 }), true);
assert.equal(canDeleteTaskAttachment({ uploaded_by: 7 }, { id: 8, company_role: "member" }, { owner_id: 9 }), false);
await confirmTaskAttachmentDelete();
assert.deepEqual(calls, [["DELETE", "/api/v1/attachments/31"], ["detail"], ["activity"]]);
```

Also assert static HTML has `role="dialog"`, `aria-modal="true"`, labelled title/description, cancel/confirm controls, and CSS exposes the `×` only on `:hover`/`:focus-within`.

- [ ] **Step 2: Verify RED**

```powershell
node --test --test-name-pattern="task attachment delete" frontend/tests/ui-design-system.test.mjs
```

Expected: failures for absent helpers/dialog/CSS.

- [ ] **Step 3: Implement minimal UI**

Render each attachment as `.task-detail-attachment-item` containing the existing download button and, when allowed, a `data-task-detail-attachment-delete` button with `×`. Add a static hidden dialog/backdrop to `index.html`. Maintain a single draft `{ attachment, trigger, pending }`; open with focus transfer, close with focus restoration, and confirm through:

```js
await api(`/api/v1/attachments/${attachment.id}`, { method: "DELETE" });
await refreshTaskDetailDrawer(taskID);
await loadTaskActivity();
```

The delete click handler must run before the download handler and call `event.stopPropagation()`. Escape closes only when not pending. CSS positions the 22px circular danger button at `top:-6px; right:-6px`, hides it by default, and reveals it via `.task-detail-attachment-item:hover` and `:focus-within`.

- [ ] **Step 4: Verify GREEN**

Run the focused test, `node --check frontend/app.js`, then the full four-file frontend test command. Expected: PASS.

- [ ] **Step 5: Commit if authorized**

```bash
git add frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: add confirmed task attachment deletion"
```

### Task 5: OpenAPI, cache bust and full verification

**Files:**
- Modify: `backend/internal/docs/openapi.go`
- Modify: `backend/internal/docs/openapi_test.go`
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing OpenAPI/cache tests**

Assert `/api/v1/attachments/{attachmentId}` has a DELETE operation with integer path parameter and `204/401/403/404/500`. Assert all frontend entry assets share a new cache token.

- [ ] **Step 2: Verify RED**

```powershell
go test ./internal/docs -run 'TestDeleteTaskAttachmentOpenAPIContract' -count=1
node --test --test-name-pattern="cache version" frontend/tests/ui-design-system.test.mjs
```

Expected: missing DELETE operation and old cache token.

- [ ] **Step 3: Add OpenAPI operation and one consistent cache token**

Use operation ID `deleteTaskAttachment`, tag `Tasks`, Chinese summary `删除任务附件`, and cache token `20260814-task-attachment-delete-v1` in `index.html`, `app.js` imports, and tests.

- [ ] **Step 4: Run full verification**

```powershell
cd backend
$env:GOCACHE = "$PWD\.codex-tmp\gocache-attachment-delete"
gofmt -w internal/app/app.go internal/app/app_test.go internal/store/interface.go internal/store/memory.go internal/store/mysql_cli.go internal/store/store_test.go internal/store/mysql_cli_test.go internal/docs/openapi.go internal/docs/openapi_test.go
go vet ./...
go test ./... -count=1
go build -o .cache\task-attachment-delete-server.exe ./cmd/server

cd ..
node --check frontend/app.js
node --test frontend/tests/date-reminder-toasts.test.mjs frontend/tests/markdown-sanitizer.test.mjs frontend/tests/notification-socket.test.mjs frontend/tests/ui-design-system.test.mjs
git diff --check
```

Expected: all commands exit `0` with no test failures or formatting errors.

- [ ] **Step 5: Deploy and smoke-test**

Stop only the current port-8080 server, load the root `.env`, start `.cache/task-attachment-delete-server.exe`, then verify health, uploader DELETE `204`, second DELETE `404`, unauthorized DELETE `403`, and task detail no longer includes the deleted attachment.

- [ ] **Step 6: Commit if authorized**

```bash
git add backend/internal/docs/openapi.go backend/internal/docs/openapi_test.go frontend/index.html frontend/app.js frontend/tests/ui-design-system.test.mjs
git commit -m "docs: publish task attachment delete contract"
```
