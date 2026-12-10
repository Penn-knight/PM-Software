# Local Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create a local-testable project management system foundation with Go API, Python AI mock service, and static web UI.

**Architecture:** The backend uses Go standard-library HTTP handlers, HMAC tokens, and an in-memory store. The AI service uses Python standard-library HTTP handlers. The frontend is a static UI served locally by the Go backend.

**Tech Stack:** Go standard library, Python standard library, HTML/CSS/JavaScript.

---

### Task 1: Backend Auth And Project API

**Files:**
- Create: `backend/go.mod`
- Create: `backend/internal/auth/token_test.go`
- Create: `backend/internal/app/app_test.go`
- Create: `backend/internal/auth/token.go`
- Create: `backend/internal/domain/models.go`
- Create: `backend/internal/store/memory.go`
- Create: `backend/internal/app/app.go`
- Create: `backend/cmd/server/main.go`

- [ ] Write failing Go tests for token signing, login, project visibility, member authorization, project creation, and member assignment.
- [ ] Run `go test ./...` from `backend/` and verify the tests fail because implementation is missing.
- [ ] Implement the minimal auth, store, routes, and server entrypoint.
- [ ] Run `go test ./...` from `backend/` and verify all Go tests pass.

### Task 2: Python AI Mock Service

**Files:**
- Create: `ai-service/app/service.py`
- Create: `ai-service/app/__init__.py`
- Create: `ai-service/tests/test_service.py`

- [ ] Write failing Python unittest cases for `POST /internal/v1/test-cases/generate`.
- [ ] Run `python -m unittest discover -s tests` from `ai-service/` and verify the tests fail because implementation is missing.
- [ ] Implement the minimal HTTP service and deterministic test-case generation response.
- [ ] Run `python -m unittest discover -s tests` from `ai-service/` and verify all Python tests pass.

### Task 3: Static Local Frontend

**Files:**
- Create: `frontend/index.html`
- Create: `frontend/styles.css`
- Create: `frontend/app.js`

- [ ] Add a local UI for login, current user, project list, project creation, and member assignment.
- [ ] Serve `frontend/` from the Go backend root route.
- [ ] Run backend tests again to verify API behavior still passes.

### Task 4: Documentation And Local Smoke Test

**Files:**
- Create: `README.md`
- Create: `docs/local-development.md`

- [ ] Document local commands for Go backend, Python AI service, and frontend URL.
- [ ] Run Go tests and Python tests.
- [ ] Start the Go backend locally and smoke-check `/api/v1/health`.
- [ ] Report exact verification results and any environment caveats.
