# Date Reminder Scheduling and Toast Delivery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reliably trigger one-time Shanghai-time reminders for current recipients and show them as deduplicated bottom-right temporary cards, including after offline periods.

**Architecture:** The store exposes due-setting scans and atomic per-recipient delivery claims. A cancellable scheduler service runs independently of HTTP handlers; clients poll a small delivery endpoint and acknowledge claimed cards. No notification-center or bell integration is added.

**Tech Stack:** Go scheduler with injected clock/ticker, MySQL transactions, existing HTTP auth, plain JS toast queue.

---

### Task 1: Add reminder delivery schema and domain state machine

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Modify: `backend/internal/database/mysql_cli_test.go`
- Modify: `backend/internal/domain/models.go`
- Create: `backend/internal/domain/date_reminder.go`
- Create: `backend/internal/domain/date_reminder_test.go`

- [ ] Write failing tests for `pending -> claimed -> displayed`, claim expiry, final cleanup timestamp, and invalid backward transitions.
- [ ] Run focused domain/database tests; expect missing types/table.
- [ ] Add `date_reminder_deliveries` with unique `(date_setting_id, receiver_id)`, due/status/claim token/claimed/displayed/cleanup timestamps and indexes on receiver+status+due.
- [ ] Implement pure state transition helpers and run focused GREEN.

### Task 2: Resolve recipients at trigger time

**Files:**
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/store/store_test.go`
- Modify: `backend/internal/store/mysql_cli_test.go`

- [ ] Write failing tests for task/subtask current assignee+followers, empty fallback to setter, version creator+project admins, worklog reporter+project admins, deduplication, inactive/no-access users, deleted entities, and completed task/subtask cancellation.
- [ ] Run focused RED.
- [ ] Add `DueDateSettings(now, limit)`, `ResolveDateReminderRecipients(setting)`, `CancelDateRemindersForEntity`, `ClaimDateReminderDeliveries`, and `AcknowledgeDateReminderDeliveries` to Store.
- [ ] Implement memory behavior under one mutex.
- [ ] Implement MySQL behavior with `SELECT ... FOR UPDATE`, unique insert, and claim token predicates.
- [ ] Run focused GREEN for both stores.

### Task 3: Add cancellable scheduler service

**Files:**
- Create: `backend/internal/reminder/scheduler.go`
- Create: `backend/internal/reminder/scheduler_test.go`
- Modify: `backend/cmd/server/main.go`

- [ ] Write failing fake-clock tests for minute ticks, startup catch-up, idempotent reruns, resolver changes before trigger, completed/deleted cancellation, transient failure retry, and context cancellation.
- [ ] Run: `go test ./internal/reminder -count=1 -v`; expect missing package.
- [ ] Implement `Scheduler{Store, Clock, Interval, BatchSize}.Run(ctx)` with an immediate scan followed by ticker scans. One setting failure is logged and does not stop the batch.
- [ ] Start it from `main` with a process context; stop it during server shutdown. Replace bare `ListenAndServe` with `http.Server` and signal-aware graceful shutdown.
- [ ] Run focused scheduler/server tests.

### Task 4: Add delivery HTTP API

**Files:**
- Modify: `backend/internal/app/app.go`
- Modify: `backend/internal/app/app_test.go`
- Modify: `backend/internal/docs/openapi.go`
- Modify: `backend/internal/docs/openapi_test.go`

- [ ] Write failing integration tests for `GET /api/v1/date-reminders/pending?limit=3` and `POST /api/v1/date-reminders/ack`, authentication, max limit, atomic no-repeat, offline delivery, and foreign-token rejection.
- [ ] Register routes and return card payloads containing delivery ID/token, entity type/id, title, due/remind time, and navigation target.
- [ ] Require ack tokens and current receiver ownership. Acknowledgment sets displayed time; it does not create a historical notification.
- [ ] Add exact OpenAPI schemas and run focused GREEN.

### Task 5: Build the bottom-right card queue

**Files:**
- Create: `frontend/date-reminder-toasts.js`
- Create: `frontend/styles-date-reminder-toasts.css`
- Create: `frontend/tests/date-reminder-toasts.test.mjs`
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Write failing fake-timer tests: maximum three visible, FIFO queue, five-second removal, hover pause/resume with remaining duration, duplicate delivery ID ignored, ack once, click navigation, and logout cleanup.
- [ ] Run focused Node tests; expect missing module.
- [ ] Implement a DOM-independent queue reducer, then the DOM renderer. Cards must be fixed bottom-right, accessible status regions, keyboard-clickable, and visually independent from the deleted bell UI.
- [ ] Start polling only after login; stop on logout. Back off on failures without logging duplicate errors each tick.
- [ ] Click navigation uses existing visible-detail routing for each supported entity, then acknowledges the card.
- [ ] Load scoped assets with token `20260812-date-reminder-toasts-v1` and run focused GREEN.

### Task 6: End-to-end reminder verification

- [ ] Run `go test ./... -count=1`, `go vet ./...`, all frontend Node tests, all `node --check`, and backend/frontend `git diff --check`.
- [ ] Use injected/fake time for automated expiry and offline cases; do not wait in real time in unit tests.
- [ ] In the in-app browser use a controlled near-future reminder, verify recipient targeting, max-three queue, hover pause, 5-second disappearance, click-to-detail, logout/offline then login catch-up, and no bell/history UI.
- [ ] Restore all business records and disclose reminder/delivery test rows before cleanup.
- [ ] Request independent spec/security/concurrency/quality reviews before Plan 05.

