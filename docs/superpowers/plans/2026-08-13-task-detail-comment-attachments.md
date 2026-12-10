# Task Detail Comment Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox ("- [ ]") syntax for tracking.

**Goal:** Make the task-detail image and attachment buttons add files to the current comment draft and publish text plus files together into the comment area only after Send is clicked.

**Architecture:** Add nullable "attachments.comment_id" ownership. Keep independent task attachments unchanged; extend task-comment creation to accept JSON or multipart. The store creates the comment and attachment metadata atomically, while the frontend keeps File objects in a task-scoped draft and renders authenticated previews/downloads under the owning comment.

**Tech Stack:** Go net/http, in-memory store, MySQL CLI persistence, migration SQL, vanilla JavaScript, CSS, Node.js tests.

---

## File map

- "backend/migrations/001_initial_schema.sql" and "backend/internal/database/mysql_cli_test.go": schema and repeatability.
- "backend/internal/domain/models.go", "backend/internal/store/interface.go", "memory.go", "mysql_cli.go" and their tests: ownership contract and atomic persistence.
- "backend/internal/app/app.go" and "app_test.go": multipart parsing, staged file cleanup, permissions, downloads.
- "backend/internal/docs/openapi.go" and "openapi_test.go": JSON/multipart API documentation.
- "frontend/app.js", "styles-ui-system.css", "tests/ui-design-system.test.mjs": draft, submission, rendering, URL cleanup.
- "frontend/index.html": cache token.

### Task 1: Add the comment-attachment schema safely

**Files:**
- Modify: "backend/migrations/001_initial_schema.sql:410-425, 580-650"
- Test: "backend/internal/database/mysql_cli_test.go"

- [ ] **Step 1: Write the failing migration test**

~~~go
func TestInitialSchemaAddsCommentAttachmentOwnershipRepeatably(t *testing.T) {
    sql := readNormalizedInitialSchema(t)
    required := []string{
        "comment_id BIGINT NULL",
        "CALL add_column_if_missing('attachments', 'comment_id'",
        "CALL add_index_if_missing('attachments', 'idx_attachments_comment'",
        "CONSTRAINT_NAME = 'fk_attachments_comment_id'",
        "FOREIGN KEY (comment_id) REFERENCES comments(id)",
    }
    for _, fragment := range required {
        if !strings.Contains(sql, fragment) { t.Fatalf("initial schema missing %q", fragment) }
    }
    column := strings.Index(sql, "CALL add_column_if_missing('attachments', 'comment_id'")
    index := strings.Index(sql, "CALL add_index_if_missing('attachments', 'idx_attachments_comment'")
    foreignKey := strings.Index(sql, "CONSTRAINT_NAME = 'fk_attachments_comment_id'")
    if column < 0 || index <= column || foreignKey <= index {
        t.Fatalf("unsafe order: column=%d index=%d fk=%d", column, index, foreignKey)
    }
}
~~~

- [ ] **Step 2: Run RED**

~~~powershell
Set-Location backend
go test ./internal/database -run TestInitialSchemaAddsCommentAttachmentOwnershipRepeatably -count=1
Set-Location ..
~~~

Expected: FAIL because "comment_id" is absent.

- [ ] **Step 3: Add the base schema and repeatable repair**

Add to the initial attachments table:

~~~sql
comment_id BIGINT NULL,
INDEX idx_attachments_comment (comment_id, id),
~~~

After both repeatable helpers exist, add:

~~~sql
CALL add_column_if_missing('attachments', 'comment_id', 'comment_id BIGINT NULL AFTER target_id');
CALL add_index_if_missing('attachments', 'idx_attachments_comment', '(comment_id, id)');
SET @attachments_comment_fk_exists = (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'attachments'
    AND CONSTRAINT_NAME = 'fk_attachments_comment_id'
);
SET @attachments_comment_fk_sql = IF(
  @attachments_comment_fk_exists = 0,
  'ALTER TABLE attachments ADD CONSTRAINT fk_attachments_comment_id FOREIGN KEY (comment_id) REFERENCES comments(id)',
  'SELECT 1'
);
PREPARE attachments_comment_fk_statement FROM @attachments_comment_fk_sql;
EXECUTE attachments_comment_fk_statement;
DEALLOCATE PREPARE attachments_comment_fk_statement;
~~~

- [ ] **Step 4: Run GREEN**

~~~powershell
Set-Location backend
go test ./internal/database -count=1
Set-Location ..
~~~

Expected: all database tests PASS.

### Task 2: Define and prove the store ownership contract

**Files:**
- Modify: "backend/internal/domain/models.go:493-518"
- Modify: "backend/internal/store/interface.go:107-112"
- Modify: "backend/internal/store/memory.go:3577-3675, 4800-4820"
- Test: "backend/internal/store/store_test.go"

- [ ] **Step 1: Write failing memory-store tests**

~~~go
created, err := memory.CreateComment(store.CreateCommentInput{
    ProjectID: 1, TargetType: "task", TargetID: task.ID, Content: "evidence",
    Attachments: []store.CreateCommentAttachmentInput{
        {FileName: "screen.png", FileSize: 4, ContentType: "image/png", StorageKey: "screen-key"},
        {FileName: "trace.txt", FileSize: 5, ContentType: "text/plain", StorageKey: "trace-key"},
    },
}, actor)
if err != nil { t.Fatal(err) }
if len(created.Attachments) != 2 { t.Fatalf("attachments = %d", len(created.Attachments)) }
for _, attachment := range created.Attachments {
    if attachment.CommentID != created.ID { t.Fatalf("comment_id = %d, want %d", attachment.CommentID, created.ID) }
}
comments := memory.ListComments("task", task.ID)
if len(comments) != 1 || len(comments[0].Attachments) != 2 { t.Fatalf("projection = %#v", comments) }
if got := memory.ListAttachments("task", task.ID); len(got) != 0 {
    t.Fatalf("independent attachments = %d, want 0", len(got))
}
~~~

Add an attachment-only case and invalid-input rollback:

~~~go
comment, err := memory.CreateComment(store.CreateCommentInput{
    ProjectID: 1, TargetType: "task", TargetID: task.ID,
    Attachments: []store.CreateCommentAttachmentInput{{
        FileName: "only.png", FileSize: 1, ContentType: "image/png", StorageKey: "only-key",
    }},
}, actor)
if err != nil || comment.Content != "" { t.Fatalf("attachment-only = %#v, %v", comment, err) }
before := len(memory.ListComments("task", task.ID))
_, err = memory.CreateComment(store.CreateCommentInput{
    ProjectID: 1, TargetType: "task", TargetID: task.ID,
    Attachments: []store.CreateCommentAttachmentInput{{FileName: "broken", FileSize: 0, StorageKey: "broken-key"}},
}, actor)
if err == nil { t.Fatal("invalid attachment must fail") }
if after := len(memory.ListComments("task", task.ID)); after != before {
    t.Fatalf("failed create changed count from %d to %d", before, after)
}
~~~

- [ ] **Step 2: Run RED**

~~~powershell
Set-Location backend
go test ./internal/store -run "Test.*CommentAttachment" -count=1
Set-Location ..
~~~

Expected: compile failure because fields/types are absent.

- [ ] **Step 3: Add exact domain and input types**

~~~go
type Comment struct {
    ID int64 `json:"id"`
    ProjectID int64 `json:"project_id"`
    TargetType string `json:"target_type"`
    TargetID int64 `json:"target_id"`
    AuthorID int64 `json:"author_id"`
    Content string `json:"content"`
    Attachments []Attachment `json:"attachments"`
    CreatedAt time.Time `json:"created_at"`
    UpdatedAt time.Time `json:"updated_at"`
}
type Attachment struct {
    ID int64 `json:"id"`
    ProjectID int64 `json:"project_id"`
    TargetType string `json:"target_type"`
    TargetID int64 `json:"target_id"`
    CommentID int64 `json:"comment_id,omitempty"`
    FileName string `json:"file_name"`
    FileSize int64 `json:"file_size"`
    ContentType string `json:"content_type"`
    StorageKey string `json:"storage_key"`
    UploadedBy int64 `json:"uploaded_by"`
    CreatedAt time.Time `json:"created_at"`
}
type CreateCommentAttachmentInput struct {
    FileName string `json:"file_name"`
    FileSize int64 `json:"file_size"`
    ContentType string `json:"content_type"`
    StorageKey string `json:"storage_key"`
}
~~~

Add "Attachments []CreateCommentAttachmentInput" to "CreateCommentInput". Keep the existing Store method signature.

- [ ] **Step 4: Implement atomic memory creation**

Validate everything before incrementing IDs:

~~~go
if content == "" && len(input.Attachments) == 0 {
    return domain.Comment{}, errors.New("comment content or attachment is required")
}
for _, item := range input.Attachments {
    if strings.TrimSpace(item.FileName) == "" || item.FileSize <= 0 || strings.TrimSpace(item.StorageKey) == "" {
        return domain.Comment{}, errors.New("attachment file_name, file_size and storage_key are required")
    }
}
~~~

Under the existing mutex, create the comment, create attachments with "CommentID: comment.ID", append them, then store the populated comment. "ListComments" hydrates matching attachments. "ListAttachments" returns only "CommentID == 0". Independent "CreateAttachment" stays unchanged.

- [ ] **Step 5: Run GREEN**

~~~powershell
Set-Location backend
go test ./internal/store -count=1
Set-Location ..
~~~

Expected: all store tests PASS.

### Task 3: Implement MySQL transaction and projections

**Files:**
- Modify: "backend/internal/store/mysql_cli.go:2577-2675, 3983-4015"
- Test: "backend/internal/store/mysql_cli_test.go"

- [ ] **Step 1: Write failing source-contract tests**

~~~go
for _, fragment := range []string{
    "comment_id IS NULL", "WHERE comment_id IN", "START TRANSACTION",
    "SET @comment_id = LAST_INSERT_ID()",
    "INSERT INTO attachments (project_id, target_type, target_id, comment_id",
    "COMMIT", "CommentID:   toInt64",
} {
    if !strings.Contains(source, fragment) { t.Fatalf("missing %q", fragment) }
}
~~~

Also test pure "buildCreateCommentSQL" for escaped filenames, two attachment tuples, and one final ID SELECT.

- [ ] **Step 2: Run RED**

~~~powershell
Set-Location backend
go test ./internal/store -run "TestMySQL.*CommentAttachment" -count=1
Set-Location ..
~~~

- [ ] **Step 3: Separate projections**

All attachment SELECTs include "comment_id". "ListAttachments" adds "comment_id IS NULL". "ListComments" loads all owned attachments in one query using returned comment IDs, groups by CommentID, and assigns slices without N+1 queries.

- [ ] **Step 4: Build one transaction**

~~~go
statements := []string{
    "START TRANSACTION",
    fmt.Sprintf(
        "INSERT INTO comments (project_id, target_type, target_id, author_id, content) VALUES (%d, %s, %d, %d, %s)",
        input.ProjectID, sqlString(input.TargetType), input.TargetID, actor.ID, sqlString(content),
    ),
    "SET @comment_id = LAST_INSERT_ID()",
}
values := make([]string, 0, len(input.Attachments))
for _, attachment := range input.Attachments {
    values = append(values, fmt.Sprintf(
        "(%d, %s, %d, @comment_id, %s, %d, %s, %s, %d)",
        input.ProjectID, sqlString(input.TargetType), input.TargetID,
        sqlString(attachment.FileName), attachment.FileSize,
        sqlString(attachment.ContentType), sqlString(attachment.StorageKey), actor.ID,
    ))
}
if len(values) > 0 {
    statements = append(statements,
        "INSERT INTO attachments (project_id, target_type, target_id, comment_id, file_name, file_size, content_type, storage_key, uploaded_by) VALUES "+strings.Join(values, ", "),
    )
}
statements = append(statements, "COMMIT", "SELECT @comment_id AS id")
return strings.Join(statements, "; ") + ";"
~~~

Omit the attachment INSERT for text-only comments. Validate before SQL. After success, append existing comment activity/mentions, then reload the hydrated comment.

- [ ] **Step 5: Run GREEN**

~~~powershell
Set-Location backend
go test ./internal/store -count=1
Set-Location ..
~~~

Expected: all store tests PASS.

### Task 4: Accept multipart comments and clean staged files

**Files:**
- Modify: "backend/internal/app/app.go:3581-3680"
- Test: "backend/internal/app/app_test.go:2477-2580, 2732-2830, 4969-5005"

- [ ] **Step 1: Add a multipart-comment test helper**

~~~go
type multipartTestFile struct { Name, ContentType, Content string }
func multipartCommentRequest(t *testing.T, server http.Handler, path, content, token string, files []multipartTestFile) *httptest.ResponseRecorder {
    t.Helper()
    var body bytes.Buffer
    writer := multipart.NewWriter(&body)
    if content != "" { _ = writer.WriteField("content", content) }
    for _, file := range files {
        header := make(textproto.MIMEHeader)
        header.Set("Content-Disposition", "form-data; name=\"attachments\"; filename=\""+file.Name+"\"")
        header.Set("Content-Type", file.ContentType)
        part, err := writer.CreatePart(header)
        if err != nil { t.Fatal(err) }
        if _, err := part.Write([]byte(file.Content)); err != nil { t.Fatal(err) }
    }
    if err := writer.Close(); err != nil { t.Fatal(err) }
    req := httptest.NewRequest(http.MethodPost, path, &body)
    req.Header.Set("Content-Type", writer.FormDataContentType())
    req.Header.Set("Authorization", "Bearer "+token)
    response := httptest.NewRecorder()
    server.ServeHTTP(response, req)
    return response
}
~~~

- [ ] **Step 2: Write failing API cases**

Cover: text + image + file; attachment-only; empty request 400; outsider 403; downloads; detail returns files only under the owning comment; independent task attachments remain top-level; JSON remains compatible.

- [ ] **Step 3: Run RED**

~~~powershell
Set-Location backend
go test ./internal/app -run "TestTaskCommentAttachments|TestWorkItemComments|TestWorkItemAttachments" -count=1
Set-Location ..
~~~

- [ ] **Step 4: Extract staged-file persistence**

~~~go
type stagedAttachment struct {
    Input store.CreateCommentAttachmentInput
    cleanup func()
}
~~~

Extract existing filename/empty/size validation and storage write. Return an idempotent cleanup closure: MinIO calls DeleteObject; local storage calls os.Remove on the exact path. Reuse this helper for independent attachment creation.

- [ ] **Step 5: Branch JSON and multipart**

Keep JSON unchanged. For multipart, parse the 16 MiB request, read optional "content", open each repeated "attachments" part, stage it, close it, and append its input. If staging or CreateComment fails, call every cleanup. Do not clean after store success.

- [ ] **Step 6: Run GREEN**

~~~powershell
Set-Location backend
go test ./internal/app -run "TestTaskCommentAttachments|TestWorkItemComments|TestWorkItemAttachments" -count=1
go test ./internal/app -count=1
Set-Location ..
~~~

Expected: all app tests PASS; forced failure leaves no staged file.

### Task 5: Document the API

**Files:**
- Modify: "backend/internal/docs/openapi.go"
- Test: "backend/internal/docs/openapi_test.go"

- [ ] **Step 1: Write a failing OpenAPI test**

Require POST task comments to advertise JSON and multipart. Multipart attachments are an array of binary strings; multipart content is optional. Require 201/400/401/403/404 responses.

- [ ] **Step 2: Run RED**

~~~powershell
Set-Location backend
go test ./internal/docs -run "TestOpenAPI.*TaskComment" -count=1
Set-Location ..
~~~

- [ ] **Step 3: Add exact request media types**

~~~go
"requestBody": map[string]any{
    "required": true,
    "content": map[string]any{
        "application/json": map[string]any{"schema": map[string]any{
            "type": "object", "required": []string{"content"},
            "properties": map[string]any{"content": map[string]any{"type": "string", "minLength": 1}},
        }},
        "multipart/form-data": map[string]any{"schema": map[string]any{
            "type": "object",
            "properties": map[string]any{
                "content": map[string]any{"type": "string"},
                "attachments": map[string]any{"type": "array", "items": map[string]any{"type": "string", "format": "binary"}},
            },
        }},
    },
},
~~~

- [ ] **Step 4: Run GREEN**

~~~powershell
Set-Location backend
go test ./internal/docs -count=1
Set-Location ..
~~~

### Task 6: Build frontend draft and submit-on-Send flow

**Files:**
- Modify: "frontend/app.js:10352-10420, 10920-11055, 11880-11917, 12123-12150, 12568-12715"
- Modify: "frontend/styles-ui-system.css"
- Test: "frontend/tests/ui-design-system.test.mjs:16137-16225"

- [ ] **Step 1: Replace the obsolete immediate-upload assertion**

Require both comment inputs to use "multiple"; image keeps "accept=image/*"; change calls addTaskDetailCommentDraftFiles and never immediate upload; draft items have remove controls; attachment-only can submit; multipart contains all files; failure preserves draft; close/switch revokes URLs.

Add an executable helper harness:

~~~js
assert.equal(taskDetailCommentCanSubmit("", []), false);
assert.equal(taskDetailCommentCanSubmit("", [{ file: image }]), true);
assert.equal(taskDetailCommentCanSubmit("text", []), true);
const body = taskDetailCommentRequestBody("caption", [{ file: image }, { file: log }]);
assert.ok(body instanceof FormData);
assert.equal(body.get("content"), "caption");
assert.deepEqual(body.getAll("attachments"), [image, log]);
~~~

- [ ] **Step 2: Run RED**

~~~powershell
node --test --test-name-pattern="task detail comment composer exposes usable|task detail comment attachment draft" frontend/tests/ui-design-system.test.mjs
~~~

- [ ] **Step 3: Add task-scoped draft state**

~~~js
let taskDetailCommentAttachmentDraft = [];
let taskDetailCommentDraftSequence = 0;
function clearTaskDetailCommentAttachmentDraft() {
  for (const item of taskDetailCommentAttachmentDraft) {
    if (item.previewURL) URL.revokeObjectURL(item.previewURL);
  }
  taskDetailCommentAttachmentDraft = [];
}
~~~

addTaskDetailCommentDraftFiles copies all File objects, assigns stable IDs, creates image object URLs only, clears the input value, and rerenders. Removal revokes its URL.

- [ ] **Step 4: Render and preserve drafts**

Insert both inputs with multiple. Render escaped thumbnail/file chips and remove buttons. Keep existing text capture/restore. Same-task detail refresh preserves module draft; task switch/close clears it.

- [ ] **Step 5: Submit JSON or multipart only on Send**

~~~js
function taskDetailCommentCanSubmit(content, draft = taskDetailCommentAttachmentDraft) {
  return Boolean(String(content || "").trim() || draft.length);
}
function taskDetailCommentRequestBody(content, draft = taskDetailCommentAttachmentDraft) {
  if (!draft.length) return { content: String(content || "").trim() };
  const body = new FormData();
  body.set("content", String(content || "").trim());
  for (const item of draft) body.append("attachments", item.file, item.file.name);
  return body;
}
~~~

Remove native required. Use api for JSON and uploadForm for FormData. Disable while awaiting. Error re-enables without clearing. Success resets text, clears/revokes draft, and refreshes with preserveCommentDraft false.

- [ ] **Step 6: Split change handlers**

Only the top-level attachment input calls uploadTaskDetailAttachment. Comment inputs call addTaskDetailCommentDraftFiles. Add draft-remove click handling.

- [ ] **Step 7: Style and run GREEN**

Style draft wrapping, previews, file chips, remove buttons, and focus visibility.

~~~powershell
node --test --test-name-pattern="task detail comment composer exposes usable|task detail comment attachment draft" frontend/tests/ui-design-system.test.mjs
~~~

Expected: focused tests PASS.

### Task 7: Render published comment attachments

**Files:**
- Modify: "frontend/app.js:10920-10960, 12670-12700"
- Modify: "frontend/styles-ui-system.css"
- Test: "frontend/tests/ui-design-system.test.mjs"

- [ ] **Step 1: Write failing rendering tests**

~~~js
const imageMarkup = renderTaskDetailCommentAttachments({
  attachments: [{ id: 1, file_name: "shot.png", content_type: "image/png" }],
});
assert.match(imageMarkup, /data-task-detail-comment-image-preview/);
assert.match(imageMarkup, /shot\.png/);
const fileMarkup = renderTaskDetailCommentAttachments({
  attachments: [{ id: 2, file_name: "trace.txt", content_type: "text\/plain" }],
});
assert.match(fileMarkup, /data-task-detail-comment-attachment-download/);
assert.doesNotMatch(fileMarkup, /<img/);
~~~

Also assert top-level rendering consumes only detail.attachments.

- [ ] **Step 2: Run RED**

~~~powershell
node --test --test-name-pattern="published comment attachments" frontend/tests/ui-design-system.test.mjs
~~~

- [ ] **Step 3: Render files under the owner**

Images render a hidden authenticated preview plus filename download fallback. Other files render filename/download only. Comment text is optional. Append attachment markup inside the same article.

- [ ] **Step 4: Hydrate previews and clean URLs**

Maintain a dedicated Map. Fetch the authenticated download endpoint, create Blob URLs, set image src, and unhide. Revoke all before rerender/close/switch. Failed previews retain filename download.

- [ ] **Step 5: Wire download and run GREEN**

Find files in state.taskDetail.comments.flatMap and reuse downloadAttachment. Add published styles without changing top-level attachments.

~~~powershell
node --test --test-name-pattern="published comment attachments|task detail comment composer" frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/ui-design-system.test.mjs
~~~

Expected: focused and full UI tests PASS.

### Task 8: Cache bust, verify, smoke test, and review

**Files:**
- Modify: "frontend/index.html:10-12, 2837"
- Modify: "frontend/app.js:1-2"
- Modify: "frontend/tests/ui-design-system.test.mjs"

- [ ] **Step 1: Write RED cache assertions**

Expect "20260813-task-comment-attachments-v1" for all three CSS links, app.js, and both module imports.

- [ ] **Step 2: Run RED, update six references, run GREEN**

~~~powershell
node --test --test-name-pattern="cache" frontend/tests/ui-design-system.test.mjs
~~~

- [ ] **Step 3: Format and run complete automation**

~~~powershell
gofmt -w backend/internal/domain/models.go backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/store_test.go backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go backend/internal/app/app.go backend/internal/app/app_test.go backend/internal/database/mysql_cli_test.go backend/internal/docs/openapi.go backend/internal/docs/openapi_test.go
node --check frontend/app.js
node --test frontend/tests/ui-design-system.test.mjs
node --test frontend/tests/date-reminder-toasts.test.mjs frontend/tests/global-date-panel.test.mjs frontend/tests/login-tech-background.test.mjs
Set-Location backend
go test ./...
go vet ./...
Set-Location ..
git diff --check
~~~

Expected: every command exits 0; diff check prints nothing.

- [ ] **Step 4: Real-browser smoke**

Verify: select image/file into draft only; remove; send text+file; send image-only; preview/download; no file in top-level section; rejected send retains draft; close/reopen discards unsent files.

- [ ] **Step 5: Review scoped diff**

~~~powershell
git diff -- backend/migrations/001_initial_schema.sql backend/internal/database/mysql_cli_test.go backend/internal/domain/models.go backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/store_test.go backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go backend/internal/app/app.go backend/internal/app/app_test.go backend/internal/docs/openapi.go backend/internal/docs/openapi_test.go frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs frontend/index.html docs/superpowers/specs/2026-08-13-task-detail-comment-attachments-design.md docs/superpowers/plans/2026-08-13-task-detail-comment-attachments.md
~~~

Expected: no unrelated changes, no removal of independent attachments, and no comment-toolbar path calling uploadTaskDetailAttachment.

- [ ] **Step 6: Request code review**

Use requesting-code-review on the scoped diff. Fix each Critical/Important finding, rerun its focused test, then rerun Step 3.

- [ ] **Step 7: Commit only if authorized**

~~~powershell
git add frontend/index.html frontend/app.js frontend/styles-ui-system.css frontend/tests/ui-design-system.test.mjs
git commit -m "feat: publish attachments through task comments"
~~~
