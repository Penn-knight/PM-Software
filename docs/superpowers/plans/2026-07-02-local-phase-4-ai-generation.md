# Local Phase 4 AI Generation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add local AI-assisted test case generation that calls the Python AI mock service and saves returned cases as reviewable drafts.

**Architecture:** Extend the Go backend with `ai_generation_jobs` persistence through the existing `store.Store` contract. The HTTP handler creates a job, calls the configured AI service using the standard library HTTP client, validates the returned test cases, saves them through the existing test case store path, and marks the job completed or failed. The static frontend adds an "AI 用例生成" workflow under the current project shell.

**Tech Stack:** Go standard library, MySQL CLI bridge, Python local AI mock service, HTML/CSS/JavaScript.

---

### Task 1: Backend Tests

**Files:**
- Modify: `backend/internal/app/app_test.go`

- [ ] Add a failing test that `POST /api/v1/projects/:projectId/ai/test-cases/generate` creates a job and saves generated draft test cases when a fake AI HTTP service returns structured JSON.
- [ ] Add a failing test that AI service failure marks the job as `failed` and returns a bad gateway style error.
- [ ] Add a failing test for `GET /api/v1/ai/jobs/:id` with project membership enforcement.

### Task 2: Domain And Store

**Files:**
- Modify: `backend/internal/domain/models.go`
- Modify: `backend/internal/store/interface.go`
- Modify: `backend/internal/store/memory.go`

- [ ] Add `AIGenerationJob` and job status constants.
- [ ] Add store methods to create, update, fetch, and list AI jobs.
- [ ] Implement memory store job persistence and activity logging.

### Task 3: MySQL Persistence

**Files:**
- Modify: `backend/migrations/001_initial_schema.sql`
- Modify: `backend/internal/store/mysql_cli.go`

- [ ] Add `ai_generation_jobs` table.
- [ ] Implement MySQL CLI methods for AI job creation, status updates, and lookup.

### Task 4: Go AI Routes

**Files:**
- Modify: `backend/internal/app/app.go`

- [ ] Add routes for project-scoped AI generation and global AI job lookup.
- [ ] Add standard-library HTTP client call to `AI_SERVICE_URL` or `http://127.0.0.1:8090`.
- [ ] Save generated test cases as `draft` with `source=ai` and `ai_job_id`.
- [ ] Return `{job, test_cases}` on success and `{job, error}` on failure.

### Task 5: Frontend AI UI

**Files:**
- Modify: `frontend/index.html`
- Modify: `frontend/app.js`
- Modify: `frontend/styles.css`

- [ ] Add "AI 用例生成" navigation and view.
- [ ] Add requirement input form with max case count.
- [ ] Render returned job status and generated drafts.
- [ ] Refresh the test case list after generation.

### Task 6: Docs And Verification

**Files:**
- Modify: `README.md`
- Modify: `docs/local-development.md`

- [ ] Document starting the AI mock service before using the AI page.
- [ ] Run Go tests, Python tests, frontend JS check, and HTTP smoke tests with both Go and Python services.
