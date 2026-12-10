# Project Task Custom Field Registry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist task custom-field definitions per project so every collaborator and the date-setting backend share one trusted field type registry.

**Architecture:** Store project-owned definitions in MySQL/Memory and expose small project-scoped APIs. Frontend imports legacy account-local definitions once per project while keeping visibility/order/attachment preferences local.

**Tech Stack:** Go, MySQL 8, plain JavaScript, node:test.

---

### Task 1: Persist and serve project field definitions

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
- Modify: `backend/internal/docs/openapi.go`
- Modify: `backend/internal/docs/openapi_test.go`

- [ ] Write failing tests for the table, unique project/field ID, exact six types, options validation, project-member list access, owner/admin create-update access, foreign/non-owner rejection, and soft-deleted exclusion.
- [ ] Run focused tests and confirm missing symbols/routes/schema fail.
- [ ] Add `TaskCustomFieldDefinition` and Store list/create/update methods with Memory and MySQL parity.
- [ ] In MySQL keep permission revalidation inside the transaction; admins skip member gap locks. Return the final definition before COMMIT from the same CLI batch.
- [ ] Register `GET/POST /api/v1/projects/{projectID}/task-custom-fields` and `PATCH .../{fieldID}` with strict JSON and stable errors; document exact schemas.
- [ ] Run store/app/docs/database focused and full tests, vet, format and diff checks.

### Task 2: Migrate legacy definitions and use the shared registry

**Files:**
- Modify: `frontend/app.js`
- Modify: `frontend/tests/ui-design-system.test.mjs`

- [ ] Write failing executable tests for project load, stable-ID import, server-wins collision, retry after partial failure, per-account+project migration marker, and unchanged local visibility/order/attachment settings.
- [ ] Run focused Node RED.
- [ ] Load definitions whenever active project context loads. Import only missing legacy definitions into that project, one definition at a time, then write the migration marker after all succeed.
- [ ] Route create/edit definition UI through the project API and merge only current project/revision responses; do not upload personal UI preferences.
- [ ] Run focused and complete frontend tests, syntax and diff checks.

### Task 3: Resume custom date field integration

**Files:**
- Continue Plan03 Task2 files and tests.

- [ ] Add backend failing tests proving only a current project definition with `field_type=date` accepts `custom:<fieldID>` and mirrors the legacy value.
- [ ] Add MySQL cross-builder lock-order tests for `tasks -> project_members -> task_custom_field_definitions -> date_settings`.
- [ ] Complete Plan03 Task2 frontend shared-panel entry points and atomic unsaved drafts.
- [ ] Run Plan03 Task2 specification and quality review gates before continuing filters.
