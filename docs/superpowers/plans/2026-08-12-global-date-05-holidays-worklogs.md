# China Work Calendar and Multi-Day Worklogs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Maintain an authoritative China work calendar with protected administrator overrides and atomically split multi-day worklogs into one existing record per effective workday.

**Architecture:** A yearly calendar stores only exceptions from normal Monday-Friday behavior: official holidays, official make-up workdays, and administrator overrides. A sync command imports a reviewed official notice manifest; the worklog service expands ranges against the calendar inside one store transaction.

**Tech Stack:** Go 1.26 standard library, MySQL 8, existing admin permissions and worklog APIs, plain frontend JavaScript.

---

### Task 1: Define work-calendar domain rules

**Files:**
- Create: `backend/internal/domain/work_calendar.go`
- Create: `backend/internal/domain/work_calendar_test.go`
- Modify: `backend/internal/domain/models.go`

- [ ] Write failing table tests for ordinary weekday/weekend, official holiday, official make-up day, admin holiday override, admin workday override, and Shanghai year boundary.
- [ ] Run: `go test ./internal/domain -run 'WorkCalendar' -count=1 -v`; expect missing symbols.
- [ ] Define `WorkCalendarDay{Date, Kind, Source, SourceRef, Year, AdminOverride, UpdatedBy, UpdatedAt}` with kinds `holiday` and `workday`.
- [ ] Implement `IsWorkday(date, exceptions)` where an administrator override wins, then official exception, then Monday-Friday default.
- [ ] Run focused GREEN.

### Task 2: Add calendar persistence and admin CRUD

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Modify: `backend/internal/database/mysql_cli_test.go`
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/store/store_test.go`
- Modify: `backend/internal/store/mysql_cli_test.go`
- Modify: `backend/internal/app/app.go`
- Modify: `backend/internal/app/app_test.go`

- [ ] Write RED tests for a unique date row, source/year indexes, list-year, official upsert, admin override, remove override revealing official value, and non-admin rejection.
- [ ] Add `china_work_calendar_days` with unique date, official kind/source metadata, nullable override kind/by/at.
- [ ] Add Store methods `ListWorkCalendarYear`, `UpsertOfficialWorkCalendar`, `SetWorkCalendarOverride`, and `ClearWorkCalendarOverride`.
- [ ] Add admin-only `/api/v1/admin/work-calendar/{year}` GET/PUT/DELETE operations.
- [ ] Run focused store/app GREEN.

### Task 3: Implement official annual synchronization

**Files:**
- Create: `backend/internal/calendar/sync.go`
- Create: `backend/internal/calendar/sync_test.go`
- Create: `backend/cmd/sync-work-calendar/main.go`
- Create: `backend/data/china-work-calendar/README.md`
- Create: `backend/data/china-work-calendar/2026.json`

- [ ] Write failing parser tests against a fixture shaped as `{year, source_url, notice_id, holidays[], workdays[]}`. Reject non-government source URLs, wrong year, duplicate/conflicting dates, malformed dates, and an empty official schedule.
- [ ] Run: `go test ./internal/calendar -count=1 -v`; expect missing package.
- [ ] Implement strict parsing and an importer that calls `UpsertOfficialWorkCalendar` without touching admin override columns.
- [ ] Add the command with `-file`, `-dsn`, and `-dry-run`. It must print a deterministic add/update/unchanged summary before applying.
- [ ] Populate `2026.json` only from the reviewed State Council annual notice; include its direct official URL and notice identifier in the file. Do not scrape search results or infer dates.
- [ ] Add a contract test that every committed manifest has an `https://www.gov.cn/` source, expected year, and no overlap.
- [ ] Run focused GREEN and a dry run against a disposable database/configured test fixture.

### Task 4: Add administrator calendar UI

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles-ui-system.css`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Write failing UI tests for year selection, official source link, holiday/workday legend, admin override menu, clear override, permission hiding, and no reminder controls.
- [ ] Add a System Management section “工作日历” visible only to administrators.
- [ ] Reuse the shared calendar grid for display but mark official holiday, official workday, and admin override distinctly.
- [ ] Save changes through the admin API and retain the selected year/focus after refresh.
- [ ] Run focused UI tests and browser-check one reversible override.

### Task 5: Implement transactional range expansion

**Files:**
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/store/store_test.go`
- Modify: `backend/internal/store/mysql_cli_test.go`
- Modify: `backend/internal/app/app.go`
- Modify: `backend/internal/app/app_test.go`
- Modify: `backend/internal/docs/openapi.go`
- Modify: `backend/internal/docs/openapi_test.go`

- [ ] Write failing behavior tests for a single day, weekday range, weekend skip, official holiday skip, make-up Saturday include, administrator override, no-workday rejection, daily minutes semantics, and rollback when the third insert fails.
- [ ] Add `CreateTaskWorkLogsForRange(input CreateTaskWorkLogRangeInput, actor)` returning all created rows:

```go
type CreateTaskWorkLogRangeInput struct {
    ProjectID  int64  `json:"project_id"`
    TaskID     int64  `json:"task_id"`
    UserID     int64  `json:"user_id"`
    Minutes    int    `json:"minutes"`
    StartDate  string `json:"start_date"`
    EndDate    string `json:"end_date"`
    Description string `json:"description"`
    DateSetting *domain.DateSettingInput `json:"date_setting,omitempty"`
}
```

- [ ] Validate both dates, default a missing endpoint to the provided endpoint, reject reversed ranges, load every touched calendar year, expand effective workdays, and reject an empty expansion.
- [ ] In memory, validate the complete batch before locking in rows. In MySQL, issue `START TRANSACTION`, insert every row, create compatible per-row date settings/reminders, and `ROLLBACK` on any error.
- [ ] Change `POST /api/v1/tasks/{id}/work-logs` to accept the range input while preserving old `work_date` requests as a one-day compatibility request. Return `201` with `{work_logs:[...]}` for range requests and preserve the legacy shape for legacy requests.
- [ ] Document both request forms and errors `date_range_invalid`, `work_calendar_unavailable`, and `no_workdays`.
- [ ] Run focused Go GREEN.

### Task 6: Enable worklog range UI and summaries

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/index.html`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Write failing UI tests proving the full panel sends start/end/reminder, minutes are labelled “每天工时”, a returned row array is merged once, and filters/summaries count generated daily rows without multiplying minutes again.
- [ ] Remove the compatibility gate added in Plan 03 and call the range API.
- [ ] After success render the created workday count and skipped non-workday count returned by the server.
- [ ] Keep one-day entry visually compact and fully backward compatible.
- [ ] Run focused worklog and summary tests.

### Task 7: Final cross-system verification

- [ ] Run backend migration tests against a disposable MySQL database and run the work-calendar importer twice to prove idempotence and override preservation.
- [ ] Run `go test ./... -count=1` and `go vet ./...`.
- [ ] Run all frontend tests and `node --check` for every changed JavaScript module.
- [ ] Run `git diff --check -- backend frontend docs/superpowers`.
- [ ] In the in-app browser verify a range spanning weekday, weekend, official holiday, and make-up workday; confirm one row per workday with daily minutes, then delete the acceptance rows.
- [ ] Verify a worklog reminder reaches reporter and project administrators through the Plan 04 toast path.
- [ ] Verify all editable dates use the shared panel, all filters use filter mode, and static timestamps are unchanged.
- [ ] Request final independent specification, data-migration, concurrency, security, accessibility, and code-quality reviews.

