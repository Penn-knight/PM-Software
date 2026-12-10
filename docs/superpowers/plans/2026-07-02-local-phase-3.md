# Local Phase 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add local-testable test case library and test execution workflows.

**Architecture:** Extend the existing Go standard-library backend with project-scoped test case and test run APIs, backed by both the memory store and MySQL CLI store. Extend the static frontend with new tabs under the current system shell so users can create, review, execute, and inspect test assets without changing the backend stack.

**Tech Stack:** Go standard library, MySQL CLI bridge, HTML/CSS/JavaScript, Python unittest for existing AI service regression.

---

### Task 1: Backend Tests

**Files:**
- Modify: `backend/internal/app/app_test.go`

- [ ] Add a failing test for creating/listing/reviewing a test case with ordered steps.
- [ ] Add a failing test for creating a test run and recording a failed execution result linked to a BUG.
- [ ] Add a failing test that project non-members cannot read test cases or runs.
- [ ] Run `go test ./...` from `backend`; expected failure is missing route/store methods.

### Task 2: Domain And Store Contract

**Files:**
- Modify: `backend/internal/domain/models.go`
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/memory.go`

- [ ] Add `TestCase`, `TestCaseStep`, `TestRun`, and `TestRunResult` models and status/result constants.
- [ ] Add store input types and interface methods for list/create/detail/review test cases, list/create/detail test runs, and create/update run results.
- [ ] Implement the memory store behavior with permission checks and activity logs.
- [ ] Run `go test ./...`; expected failure may remain until routes are wired.

### Task 3: MySQL Persistence

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Modify: `backend/internal/store/mysql_cli.go`

- [ ] Add migration tables and seed-compatible defaults for test cases, steps, runs, and results.
- [ ] Implement MySQL CLI store methods matching the memory store contract.
- [ ] Run `go test ./...` and existing MySQL CLI unit tests.

### Task 4: HTTP Routes

**Files:**
- Modify: `backend/internal/app/app.go`

- [ ] Add project-scoped routes for `/test-cases` and `/test-runs`.
- [ ] Add global routes for `/api/v1/test-cases/:id`, `/review`, `/assign`, `/api/v1/test-runs/:id`, `/results`, and `/api/v1/test-run-results/:id`.
- [ ] Ensure errors map to 400/403/404/409 consistently.
- [ ] Run backend tests until they pass.

### Task 5: Frontend UI

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles.css`

- [ ] Add left navigation entries and views for test case library and test execution.
- [ ] Add forms for creating test cases with two steps, reviewing cases, creating runs, and recording run results.
- [ ] Render test case and run result tables using existing project picker state.
- [ ] Smoke-check the page through the Go server.

### Task 6: Docs And Verification

**Files:**
- Modify: `README.md`
- Modify: `docs/local-development.md`

- [ ] Document phase 3 endpoints and local UI workflows.
- [ ] Run `go test ./...` in `backend`.
- [ ] Run `python -m unittest discover -s tests` in `ai-service`.
- [ ] Run `node --check frontend/app.js`.
- [ ] Start or reuse the Go server and verify `/`, `/api/v1/health`, login, test case creation, and test run result creation.
