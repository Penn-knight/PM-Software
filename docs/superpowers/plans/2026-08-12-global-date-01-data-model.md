# Global Date Settings Data Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a task-safe, entity-neutral date settings model, API, idempotent migration, and legacy date compatibility without changing any frontend date control yet.

**Architecture:** Store one normalized date setting per `entity_type + entity_id + field_key`, with optional Shanghai-local start, end, and reminder timestamps. Both memory and MySQL stores implement the same permission-aware CRUD contract; existing task/version/worklog date fields remain and are hydrated into settings by an idempotent migration/fallback layer.

**Tech Stack:** Go 1.26 standard library, existing `store.Store` abstraction, MySQL 8 SQL through the existing CLI store, `net/http`, Node contract tests.

---

### Task 1: Define date-setting domain and validation

**Files:**
- Modify: `backend/internal/domain/models.go`
- Create: `backend/internal/domain/date_setting.go`
- Create: `backend/internal/domain/date_setting_test.go`

- [ ] **Step 1: Write failing domain tests**

Add table tests for: all values empty, independent future reminder, end before start, malformed local datetime, reminder in the past, and exact `Asia/Shanghai` conversion. Use an injected `now`:

```go
func TestNormalizeDateSetting(t *testing.T) {
    now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.FixedZone("CST", 8*60*60))
    got, err := NormalizeDateSetting(DateSettingInput{
        EndAt: "2026-08-13T18:30",
        RemindAt: "2026-08-13T18:00",
    }, now)
    if err != nil || got.EndAt != "2026-08-13T18:30:00+08:00" || got.Timezone != ChinaTimezone {
        t.Fatalf("normalized = %#v, err=%v", got, err)
    }
}
```

- [ ] **Step 2: Run RED**

Run: `go test ./internal/domain -run 'TestNormalizeDateSetting' -count=1 -v`

Expected: compile failure because `DateSettingInput` and `NormalizeDateSetting` do not exist.

- [ ] **Step 3: Add exact domain types**

```go
const ChinaTimezone = "Asia/Shanghai"

type DateSetting struct {
    ID         int64     `json:"id"`
    EntityType string    `json:"entity_type"`
    EntityID   int64     `json:"entity_id"`
    FieldKey   string    `json:"field_key"`
    StartAt    string    `json:"start_at"`
    EndAt      string    `json:"end_at"`
    RemindAt   string    `json:"remind_at"`
    SetBy      int64     `json:"set_by"`
    Timezone   string    `json:"timezone"`
    Version    int64     `json:"version"`
    CreatedAt  time.Time `json:"created_at"`
    UpdatedAt  time.Time `json:"updated_at"`
}

type DateSettingInput struct {
    EntityType string `json:"entity_type"`
    EntityID   int64  `json:"entity_id"`
    FieldKey   string `json:"field_key"`
    StartAt    string `json:"start_at"`
    EndAt      string `json:"end_at"`
    RemindAt   string `json:"remind_at"`
    Version    int64  `json:"version"`
}
```

Implement `NormalizeDateSetting(input, now)` with `time.LoadLocation(ChinaTimezone)`, layout `2006-01-02T15:04`, canonical RFC3339 output, `end >= start`, and `remind > now`. Return stable sentinel errors `ErrInvalidDateSetting`, `ErrDateRange`, and `ErrPastReminder`.

- [ ] **Step 4: Run GREEN**

Run: `go test ./internal/domain -run 'TestNormalizeDateSetting' -count=1 -v`

Expected: all date normalization cases pass.

### Task 2: Add the idempotent MySQL schema and legacy backfill

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Modify: `backend/internal/database/mysql_cli_test.go`

- [ ] **Step 1: Write failing migration contract tests**

Assert that the schema contains the table, unique key, lookup indexes, check-supporting columns, and migration marker. Assert backfill mappings separately for task start, task due (including subtasks through the same tasks table), version release, and worklog day.

```go
for _, fragment := range []string{
    "CREATE TABLE IF NOT EXISTS date_settings",
    "UNIQUE KEY uq_date_setting_entity (entity_type, entity_id, field_key)",
    "INDEX idx_date_settings_remind_at (remind_at)",
    "date_settings_v1_backfill",
    "'task', t.id, 'start_date'",
    "'task', t.id, 'due_date'",
    "'project_version', pv.id, 'release_date'",
    "'worklog', twl.id, 'work_date'",
} {
    if !strings.Contains(sql, fragment) { t.Errorf("missing %q", fragment) }
}
```

- [ ] **Step 2: Run RED**

Run: `go test ./internal/database -run 'TestDateSettingsMigration' -count=1 -v`

Expected: failure for missing `date_settings` schema.

- [ ] **Step 3: Add schema and guarded backfill**

Add `date_settings` with `DATETIME` start/end/reminder columns, timezone, set_by, version, timestamps, unique business key, and reminder/entity indexes. Use `INSERT ... SELECT ... WHERE legacy_column IS NOT NULL AND NOT EXISTS (...)`, guarded by a marker row in `task_list_migration_markers`. Use `CONCAT(date, ' 00:00:00')` for migrated date-only values. Do not overwrite rows already present.

- [ ] **Step 4: Run GREEN and migration parser tests**

Run: `go test ./internal/database -count=1`

Expected: all migration tests pass.

### Task 3: Extend Store and implement memory CRUD

**Files:**
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/store_test.go`

- [ ] **Step 1: Write failing store behavior tests**

Create a task, upsert `task/<id>/due_date`, read it, update with the correct version, reject a stale version, clear all three values, and verify task `due_date` compatibility. Cover permission denial from a user outside the project.

- [ ] **Step 2: Run RED**

Run: `go test ./internal/store -run 'TestMemoryDateSetting' -count=1 -v`

Expected: compile failure for missing Store methods.

- [ ] **Step 3: Add Store contract**

```go
DateSetting(entityType string, entityID int64, fieldKey string, actor domain.User) (domain.DateSetting, bool, error)
UpsertDateSetting(input domain.DateSettingInput, actor domain.User, now time.Time) (domain.DateSetting, error)
DeleteDateSettingsForEntity(entityType string, entityID int64) error
```

Implement a `map[dateSettingKey]domain.DateSetting` under the existing memory mutex. Centralize entity lookup and project permission in `dateSettingEntityProjectLocked`. Increment version on every update and return `domain.ErrVersionConflict` for mismatches.

- [ ] **Step 4: Synchronize legacy values**

For task `start_date`/`due_date`, project version `release_date`, and worklog `work_date`, update the old date string from the normalized start/end date. Clearing the setting clears the matching legacy field. Keep this mapping in one helper and test every entity type.

- [ ] **Step 5: Run GREEN**

Run: `go test ./internal/store -run 'TestMemoryDateSetting' -count=1 -v`

Expected: CRUD, conflict, permission, and legacy sync tests pass.

### Task 4: Implement MySQL CRUD and exact projection

**Files:**
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/store/mysql_cli_test.go`

- [ ] **Step 1: Write failing SQL contract tests**

Assert parameter-safe SQL string construction, exact business-key lookup, version predicate on update, incremented version, and a single transaction containing date-settings plus legacy-column update.

- [ ] **Step 2: Run RED**

Run: `go test ./internal/store -run 'TestMySQLDateSetting' -count=1 -v`

Expected: failure because MySQL methods are absent.

- [ ] **Step 3: Implement MySQL methods**

Use existing `queryRows`, `execOnly`, `sqlString`, and row converters. Perform upsert as `START TRANSACTION; SELECT ... FOR UPDATE; INSERT/UPDATE ...; UPDATE legacy_table ...; COMMIT;`, with version comparison before mutation. Add `dateSettingFromRow` with explicit columns rather than `SELECT *`.

- [ ] **Step 4: Run GREEN**

Run: `go test ./internal/store -run 'TestMySQLDateSetting' -count=1 -v`

Expected: SQL contract and row mapping tests pass.

### Task 5: Add permission-aware HTTP API and OpenAPI

**Files:**
- Modify: `backend/internal/app/app.go`
- Modify: `backend/internal/app/app_test.go`
- Modify: `backend/internal/docs/openapi.go`
- Modify: `backend/internal/docs/openapi_test.go`

- [ ] **Step 1: Write failing integration tests**

Exercise `GET` and `PUT /api/v1/date-settings/{entity_type}/{entity_id}/{field_key}` with a real test server. Cover absent setting fallback, create, update, stale version `409`, invalid range `400`, past reminder `400`, unauthorized `403`, and clear.

- [ ] **Step 2: Run RED**

Run: `go test ./internal/app ./internal/docs -run 'DateSetting' -count=1 -v`

Expected: 404 and missing schema failures.

- [ ] **Step 3: Register and implement route**

Register `/api/v1/date-settings/`. Parse exactly three escaped path segments, allow GET and PUT, authenticate with the existing bearer-token path, call the Store methods, and map sentinel errors to stable JSON errors:

```json
{"error":"date_range_invalid","message":"结束时间不能早于开始时间"}
```

Use codes `date_setting_invalid`, `date_range_invalid`, `reminder_in_past`, `date_setting_conflict`, and `forbidden`.

- [ ] **Step 4: Document the API**

Add `DateSetting` and `DateSettingInput` schemas and both operations to OpenAPI. The schema must state `Asia/Shanghai` and nullable start/end/reminder values.

- [ ] **Step 5: Run GREEN**

Run: `go test ./internal/app ./internal/docs -run 'DateSetting' -count=1 -v`

Expected: all API and schema tests pass.

### Task 6: Full compatibility verification

**Files:**
- Test only; no production edits unless a failing regression identifies a scoped defect.

- [ ] Run: `gofmt -w backend/internal/domain/date_setting.go backend/internal/domain/date_setting_test.go backend/internal/domain/models.go backend/internal/store/interface.go backend/internal/store/memory.go backend/internal/store/store_test.go backend/internal/store/mysql_cli.go backend/internal/store/mysql_cli_test.go backend/internal/app/app.go backend/internal/app/app_test.go backend/internal/docs/openapi.go backend/internal/docs/openapi_test.go`
- [ ] Run: `go test ./... -count=1`
- [ ] Run: `go vet ./...`
- [ ] Run: `git diff --check -- backend`
- [ ] Verify with source scans that legacy task/version/worklog fields remain present and Bug/TestCase schemas were not expanded.
- [ ] Request independent spec and code-quality reviews before starting Plan 02.

