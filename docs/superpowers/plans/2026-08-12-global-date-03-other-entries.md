# Global Date Panel Remaining Entry Points Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect project versions, worklogs, custom date fields, and every date filter to the shared global date panel without changing read-only system timestamps.

**Architecture:** Each business adapter supplies only entity identity, field key, legacy fallback, and a save callback. Filters use the same component in `filter` mode and never call the date-settings API.

**Tech Stack:** Plain JavaScript, existing Go HTTP/store layers, Node `node:test`.

---

### Task 1: Project version release settings

**Files:**
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/app/app_test.go`
- Modify: `frontend/app.js`
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Write failing integration tests that create/update a version with `date_setting`, verify `release_date` compatibility, and reject stale versions.
- [ ] Run: `go test ./internal/app -run 'VersionDateSetting' -count=1 -v`; expect request/schema failure.
- [ ] Extend version create/update inputs to accept a `date_setting` object and save it atomically with the version.
- [ ] Write failing frontend tests proving `versionForm` and table release editor use `data-global-date-trigger` and no native date input.
- [ ] Replace both version entry points with full-mode panel adapters; version recipients are not implemented until Plan 04.
- [ ] Run focused Go/Node tests and confirm existing version tests remain green.

### Task 2: Custom date fields

**Files:**
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/app/app_test.go`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Write failing tests using a real task custom field definition of type `date`; assert the new setting key is `custom:<fieldID>`, legacy `custom_fields[fieldID]` mirrors the end date, and permission/version validation applies.
- [ ] Run focused Go tests; expect missing custom-field date adapter.
- [ ] Implement entity validation and legacy synchronization for custom date values without allowing arbitrary non-date fields.
- [ ] Write failing frontend renderer/handler tests for quick-create, table inline editor, create/edit form and detail custom date presentation.
- [ ] Replace all custom-date native controls with the full global panel.
- [ ] Run focused tests and scan that non-date custom fields are unchanged.

### Task 3: Date filters use filter mode only

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Write a failing inventory test for every `input[type=date]` under query/filter forms, including worklog `date_from/date_to`; assert shared `mode: "filter"`, no reminder fields, and no date-settings API call.
- [ ] Run: `node --test --test-name-pattern='global date filters' frontend/tests/ui-design-system.test.mjs`; expect native inputs.
- [ ] Replace filters with buttons backed by hidden ordinary text values or JS state. Outside-save applies the selected range to query parameters; Escape preserves the previous query.
- [ ] Add a shared formatted label `YYYY/MM/DD – YYYY/MM/DD`, handling either endpoint alone.
- [ ] Run focused filter/query tests and verify backend query parameter formats stay `YYYY-MM-DD`.

### Task 4: Worklog UI accepts a range draft

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Write failing UI tests for a worklog date-range trigger, daily-minutes wording, optional start/end, range validation, and serialized `date_setting` payload.
- [ ] Replace the worklog date input with the full panel, but keep server behavior single-day until Plan 05; gate range submission behind the Plan 05 API response capability to avoid silently creating incorrect totals.
- [ ] Display a clear compatibility error if a range is selected before the backend range endpoint is available.
- [ ] Run focused worklog UI tests.

### Task 5: Read-only dates remain untouched

**Files:**
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Add a contract test enumerating created/updated/submitted timestamps and proving they render as static text without `data-global-date-trigger`.
- [ ] Add a source inventory test that rejects user-facing `input[type=date]` outside the global component's internal implementation.
- [ ] Run: `node --test --test-name-pattern='read-only dates|global date entry inventory' frontend/tests/ui-design-system.test.mjs`.
- [ ] Run the full frontend suite, syntax checks, and `git diff --check -- frontend`.
- [ ] Perform real browser checks for version, custom date, worklog range draft, and one filter; restore business values.
- [ ] Request independent spec and quality reviews before Plan 04.

