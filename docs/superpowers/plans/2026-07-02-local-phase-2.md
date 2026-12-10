# Local Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add local task and bug management workflows with modules, versions, assignment, status transitions, and activity logs.

**Architecture:** Extend the existing Go standard-library API with in-memory domain collections and project-scoped routes. Extend the static frontend with compact internal-tool panels for tasks and bugs. Keep Python AI mock unchanged except for regression verification.

**Tech Stack:** Go standard library, Python standard library, HTML/CSS/JavaScript.

---

### Task 1: Backend Tests For Phase 2

**Files:**
- Modify: `backend/internal/app/app_test.go`

- [ ] Add failing tests for creating modules and versions as a project owner.
- [ ] Add failing tests for creating, listing, assigning, and moving task status.
- [ ] Add failing tests for creating, listing, assigning, and moving bug status.
- [ ] Add failing tests that project non-members cannot access task or bug data.
- [ ] Add failing tests that activity logs are written for task and bug changes.
- [ ] Run `go test ./...` in `backend/`; expected result is compile failure or missing-route failure because implementation is not present yet.

### Task 2: Backend Domain And Store

**Files:**
- Modify: `backend/internal/domain/models.go`
- Modify: `backend/internal/store/memory.go`

- [ ] Add module, version, task, bug, and activity models and constants.
- [ ] Add store maps, next-ID counters, seed module/version data, and helper permission methods.
- [ ] Add create/list/get/update methods for modules, versions, tasks, bugs, and logs.
- [ ] Run `go test ./...` in `backend/`; expected result may still fail until HTTP routes are connected.

### Task 3: Backend Routes

**Files:**
- Modify: `backend/internal/app/app.go`

- [ ] Add project-scoped routes for modules, versions, tasks, bugs, and activity logs.
- [ ] Add global detail/status/assignee routes for tasks and bugs.
- [ ] Translate store errors into correct HTTP status codes.
- [ ] Run `go test ./...` in `backend/`; expected result is passing backend tests.

### Task 4: Frontend Task And Bug UI

**Files:**
- Replace: `frontend/index.html`
- Modify: `frontend/styles.css`
- Replace: `frontend/app.js`

- [ ] Restore valid UTF-8 Chinese UI text.
- [ ] Add task list, task creation, task assignment, and task status forms.
- [ ] Add bug list, bug creation, bug assignment, and bug status forms.
- [ ] Add activity-log display.
- [ ] Smoke-check `/` through the Go server.

### Task 5: Final Verification

**Files:**
- Modify: `README.md`
- Modify: `docs/local-development.md`

- [ ] Document the new endpoints and frontend workflow.
- [ ] Run `go test ./...` in `backend/`.
- [ ] Run `python -m unittest discover -s tests` in `ai-service/`.
- [ ] Start the Go server and verify `/api/v1/health` and `/` load.
