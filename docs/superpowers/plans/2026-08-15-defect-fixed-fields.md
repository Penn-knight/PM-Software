# Defect Fixed Fields Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the eleven approved defect fields first-class, persistent, configurable columns with complete create/edit and image/file upload flows.

**Architecture:** Extend the existing `Bug` aggregate for type, reproducibility and platforms, reuse `found_version_id` for version and the existing bug attachment subsystem for images/files, and hydrate defect-list attachments in one batch per project. Keep Defect Center state independent from Task Center while sharing its ordering, visibility, panel and authenticated-preview primitives.

**Tech Stack:** Go, MySQL CLI store, in-memory store, net/http, OpenAPI maps, vanilla JavaScript, HTML/CSS and Node test runner.

**Constraint:** Preserve the shared dirty workspace. Do not stage, commit, reset, clean, push or create a PR.

---

## File map

- `backend/migrations/001_initial_schema.sql`: repeatable defect columns.
- `backend/internal/domain/models.go`: `Bug` JSON contract and attachment projection.
- `backend/internal/store/memory.go`: validation, input types and memory persistence.
- `backend/internal/store/mysql_cli.go`: SQL projection and batched attachment grouping.
- `backend/internal/store/store_test.go`, `mysql_cli_test.go`: store behavior and SQL contracts.
- `backend/internal/database/mysql_cli_test.go`: migration contract.
- `backend/internal/app/app.go`, `app_test.go`: HTTP lifecycle and upload integration.
- `backend/internal/docs/openapi.go`, `openapi_test.go`: public API contract.
- `frontend/index.html`: table and create/edit controls.
- `frontend/app.js`: fixed fields, rendering, upload state and previews.
- `frontend/styles-ui-system.css`: compact cells and form controls.
- `frontend/tests/ui-design-system.test.mjs`: executable frontend contracts.

### Task 1: Schema and domain contract

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql:265`
- Modify: `backend/internal/domain/models.go:323`
- Modify: `backend/internal/database/mysql_cli_test.go`

- [ ] **Step 1: Write the failing migration test**

Add `TestInitialSchemaAddsDefectFixedFieldsRepeatably`. It must inspect the initial `bugs` table and repeatable helpers for:

```go
required := []string{
    "bug_type VARCHAR(32) NOT NULL DEFAULT ''",
    "is_reproducible TINYINT(1) NOT NULL DEFAULT 0",
    "platforms_json VARCHAR(255) NOT NULL DEFAULT '[]'",
}
```

It must also require three `CALL add_column_if_missing('bugs', ...)` calls after the helper definition.

- [ ] **Step 2: Run RED**

From `backend`:

```powershell
$env:GOCACHE = (Join-Path (Get-Location) '.codex-tmp\gocache')
go test ./internal/database -run '^TestInitialSchemaAddsDefectFixedFieldsRepeatably$' -count=1
```

Expected: FAIL because the columns and repeatable calls are absent.

- [ ] **Step 3: Add the minimal schema and model fields**

Add the three columns to the initial table and repeatable section. Extend `domain.Bug` with:

```go
Type           string       `json:"type"`
IsReproducible bool         `json:"is_reproducible"`
Platforms      []string     `json:"platforms"`
Attachments    []Attachment `json:"attachments"`
```

- [ ] **Step 4: Run GREEN and the database suite**

```powershell
go test ./internal/database -run '^TestInitialSchemaAddsDefectFixedFieldsRepeatably$' -count=1
go test ./internal/database -count=1
```

Expected: PASS.

### Task 2: Memory and MySQL persistence

**Files:**
- Modify: `backend/internal/store/memory.go:2703,4791`
- Modify: `backend/internal/store/mysql_cli.go:1905,1917,1960,4151`
- Modify: `backend/internal/store/store_test.go`
- Modify: `backend/internal/store/mysql_cli_test.go`

- [ ] **Step 1: Write failing memory tests**

Create and update a bug with:

```go
Type: "接口",
IsReproducible: true,
Platforms: []string{"iOS", "PC"},
```

Assert exact round trips, defensive slice copies, invalid type/platform rejection without mutation, old-input defaults, and `ListBugs` attachment hydration ordered by `(created_at,id)` with `[]` instead of `nil`.

- [ ] **Step 2: Run memory RED**

```powershell
go test ./internal/store -run 'TestMemoryBugFixedFields|TestMemoryListBugsHydratesAttachments' -count=1
```

Expected: compile or assertion failure caused by missing fields and hydration.

- [ ] **Step 3: Implement shared validation and memory behavior**

Extend `CreateBugInput` and `UpdateBugInput`. Add exact whitelists:

```go
var allowedBugTypes = map[string]struct{}{
    "功能": {}, "界面": {}, "性能": {}, "安全": {}, "兼容": {},
    "协议": {}, "弱网": {}, "接口": {}, "SDK": {},
}
var allowedBugPlatforms = map[string]struct{}{"iOS": {}, "Android": {}, "PC": {}}
```

Trim and validate type, deduplicate platforms in approved order, always return a non-nil slice, and validate before mutating. `ListBugs` must copy standalone `target_type=bug` attachments into copied bugs without exposing store-owned slices.

- [ ] **Step 4: Run memory GREEN**

```powershell
go test ./internal/store -run 'TestMemoryBugFixedFields|TestMemoryListBugsHydratesAttachments' -count=1
```

Expected: PASS.

- [ ] **Step 5: Write failing MySQL tests**

Require all bug SELECTs to include `bug_type`, `is_reproducible`, `platforms_json`; INSERT/UPDATE to serialize platforms safely; `bugFromRow` to decode non-nil arrays; and `ListBugs` to issue one attachment query for N bugs and assign independent slices.

- [ ] **Step 6: Run MySQL RED**

```powershell
go test ./internal/store -run 'TestMySQLBugFixedFields|TestMySQLListBugsBatchesAttachments' -count=1
```

Expected: FAIL for missing SQL projection and grouping helper.

- [ ] **Step 7: Implement MySQL projection and batch hydration**

Serialize platforms with `encoding/json`. Update all bug SELECT, INSERT and UPDATE statements. Add:

```go
func (store *MySQLCLIStore) loadAttachmentsForTargets(targetType string, targetIDs []int64) map[int64][]domain.Attachment
```

For zero IDs it performs no query. Otherwise it performs one query using `target_id IN (...)`, `comment_id IS NULL`, `deleted_at IS NULL`, ordered by `target_id, created_at, id`. Initialize every returned bug with `Attachments: []domain.Attachment{}` before merging.

- [ ] **Step 8: Run store GREEN**

```powershell
go test ./internal/store -run 'TestMySQLBugFixedFields|TestMySQLListBugsBatchesAttachments' -count=1
go test ./internal/store -count=1
```

Expected: PASS.

### Task 3: HTTP lifecycle and OpenAPI

**Files:**
- Modify: `backend/internal/app/app.go:1837,3039`
- Modify: `backend/internal/app/app_test.go`
- Modify: `backend/internal/docs/openapi.go:130,352`
- Modify: `backend/internal/docs/openapi_test.go`

- [ ] **Step 1: Write the failing HTTP lifecycle test**

`TestBugFixedFieldsAndListAttachments` must create `type=弱网`, `is_reproducible=true`, `platforms=[iOS,Android]`, then assert create/list/detail. Patch to `type=SDK`, false and `[PC]`. Add invalid type/platform 400 cases and prove no mutation. Upload one real PNG and one text file, then assert the project list returns both in `attachments` and authorized downloads still work.

- [ ] **Step 2: Run HTTP RED**

```powershell
go test ./internal/app -run '^TestBugFixedFieldsAndListAttachments$' -count=1
```

Expected: FAIL because the request fields and list attachment projection are absent.

- [ ] **Step 3: Implement request wiring and stable errors**

Decode the new JSON fields into store inputs. Map invalid fixed-field values to 400 using the existing error envelope. Preserve current authorization and never return internal SQL/storage text.

- [ ] **Step 4: Write the failing OpenAPI test**

Require Bug, create and update schemas to expose:

```go
"type": map[string]any{"type":"string", "enum": []any{"功能","界面","性能","安全","兼容","协议","弱网","接口","SDK"}},
"is_reproducible": map[string]any{"type":"boolean"},
"platforms": map[string]any{"type":"array", "items": map[string]any{"type":"string", "enum": []any{"iOS","Android","PC"}}},
"attachments": map[string]any{"type":"array", "items": map[string]any{"$ref":"#/components/schemas/Attachment"}},
```

- [ ] **Step 5: Run OpenAPI RED, implement and run GREEN**

```powershell
go test ./internal/docs -run 'Test.*Bug.*FixedFields' -count=1
go test ./internal/app -run '^TestBugFixedFieldsAndListAttachments$' -count=1
go test ./internal/app ./internal/docs -count=1
```

Expected: first run fails before implementation; final runs PASS.

### Task 4: Create/edit controls and attachment submission state

**Files:**
- Modify: `frontend/index.html:2428`
- Modify: `frontend/app.js:4566,4595`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing executable tests**

Require the exact nine type options, yes/no reproducibility, three platform checkboxes, project version selection, `multiple` image/file inputs, and a dependency-injected `submitBugWithAttachments` helper. Cover body failure with zero uploads, full success, partial file failure retaining only failed files, duplicate submit reuse, and edit ownership changing during awaits.

- [ ] **Step 2: Run frontend RED**

```powershell
node --test --test-name-pattern="defect fixed fields|defect attachment submission" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL for absent controls/helper.

- [ ] **Step 3: Add controls and draft lifecycle**

Add form names `type`, `is_reproducible`, `platforms`, `found_version_id`, `images`, `attachments`. Use `multiple` and `accept="image/*"` only on images. Store draft files with stable IDs and object URLs; revoke URLs on removal, modal close, success, project switch and edit ownership change.

- [ ] **Step 4: Implement exact persistence order**

The helper captures an ownership key, submits the body once, uploads each staged file through a fresh `FormData` to `/api/v1/bugs/{id}/attachments`, removes each successful file immediately, retains only failed files, refreshes once after settlement, and closes only when ownership is current and every file succeeded. Failed body writes perform zero uploads.

- [ ] **Step 5: Run frontend GREEN and syntax check**

```powershell
node --test --test-name-pattern="defect fixed fields|defect attachment submission" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: PASS.

### Task 5: Eleven fixed configurable columns

**Files:**
- Modify: `frontend/index.html:1335`
- Modify: `frontend/app.js:2921,9843`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write failing fixed-field tests**

Require this exact configurable order:

```js
["number", "type", "name", "severity", "reproducible", "priority", "platforms", "status", "version", "images", "attachments"]
```

Assert no edit control for fixed fields, working visibility/dragging, old saved configuration migration, and a permanently visible external `actions` column. Require number=`bug_code || id`, version=project version name, platforms=joined labels, and MIME-separated image/file summaries.

- [ ] **Step 2: Run fixed-field RED**

```powershell
node --test --test-name-pattern="defect eleven fixed fields|defect fixed field rows" frontend/tests/ui-design-system.test.mjs
```

Expected: FAIL because the old six-column definition is active.

- [ ] **Step 3: Implement definitions, migration and row cells**

Replace the configurable definitions with the eleven keys and exact Chinese labels. Keep `actions` outside visibility/order persistence and append it as the final header/cell. Remove `assignee` from the list only. Migrate old keys `id -> number`, `title -> name`, discard retired keys, preserve known relative order, and append missing fixed keys in approved order.

- [ ] **Step 4: Implement list images and files**

Separate `bug.attachments` by detected MIME. Empty columns render `-`; images render the first authenticated thumbnail plus count; files render the first filename plus count. Reuse bearer-token download, deduplicate by attachment ID, and revoke stale object URLs on rerender/view switch. CSS constrains thumbnails without enlarging empty rows.

- [ ] **Step 5: Run fixed-field GREEN**

```powershell
node --test --test-name-pattern="defect eleven fixed fields|defect fixed field rows" frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
```

Expected: PASS.

### Task 6: Cache refresh and complete verification

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] **Step 1: Write cache RED and update assets**

Add a test requiring `20260815-defect-fixed-fields-v1` on all local CSS, the app entry and both module imports. Run it once while the previous token remains and confirm failure, then update every entry and rerun to PASS.

- [ ] **Step 2: Run complete backend verification**

From `backend`:

```powershell
$env:GOCACHE = (Join-Path (Get-Location) '.codex-tmp\gocache')
go test ./internal/database ./internal/store ./internal/app ./internal/docs -count=1
```

Expected: PASS.

- [ ] **Step 3: Run complete frontend verification**

From the repository root:

```powershell
node --test --test-reporter=dot frontend/tests/ui-design-system.test.mjs
node --check frontend/app.js
git diff --check
```

Expected: every command exits 0; line-ending notices alone are warnings.

- [ ] **Step 4: Browser acceptance at `http://localhost:8080/`**

After a normal reload verify: exactly eleven fixed labels; no fixed-field edit controls; drag/visibility work; new and edit forms persist every formal field; multiple images/files upload; the row immediately shows selected values and counts; image/file clicks open usable authenticated content; Task Center configuration is unchanged.

- [ ] **Step 5: Preserve work without committing**

Report changed files and fresh verification evidence. Do not stage, commit, push, create a PR or clean unrelated files.
