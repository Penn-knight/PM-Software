# Docker Compose Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Docker Compose deployment path for the current local project management system.

**Architecture:** Build a backend container from the Go service plus static frontend, build an AI mock container from the Python service, and orchestrate both with MySQL, Redis, and MinIO. The backend keeps using the existing MySQL CLI store in this phase.

**Tech Stack:** Docker Compose, Go standard library backend, Python standard library AI service, MySQL 8.x, Redis, MinIO.

---

### Task 1: AI Service Container Binding

**Files:**
- Modify: `ai-service/app/service.py`
- Modify: `ai-service/tests/test_service.py`

- [ ] Add a Python test proving environment values can choose host and port for the service entrypoint.
- [ ] Run `python -m unittest discover -s tests` and verify the new test fails before implementation.
- [ ] Add a small helper that reads `AI_SERVICE_HOST` and `AI_SERVICE_PORT`, defaulting to `127.0.0.1` and `8090`.
- [ ] Update `main()` to bind with that helper.
- [ ] Re-run `python -m unittest discover -s tests`.

### Task 2: Docker Images

**Files:**
- Create: `backend/Dockerfile`
- Create: `ai-service/Dockerfile`
- Create: `.dockerignore`

- [ ] Add a backend Dockerfile that builds the Go binary, installs `default-mysql-client` and `curl`, copies `frontend/`, and runs `/app/server`.
- [ ] Add an AI service Dockerfile that copies `app/`, exposes `8090`, and runs `python -m app.service`.
- [ ] Add root `.dockerignore` entries for git metadata, caches, bytecode, local env files, and logs.

### Task 3: Compose Stack

**Files:**
- Create: `docker-compose.yml`
- Modify: `.env.example`

- [ ] Define `mysql`, `redis`, `minio`, `ai-service`, and `backend` services.
- [ ] Configure backend `DATABASE_DSN`, `MYSQL_CLIENT`, `AI_SERVICE_URL`, `FRONTEND_DIR`, and `UPLOAD_DIR`.
- [ ] Add persistent volumes for MySQL, MinIO, and backend uploads.
- [ ] Add default compose env values to `.env.example`.

### Task 4: Documentation And Verification

**Files:**
- Modify: `README.md`
- Modify: `docs/local-development.md`

- [ ] Document `docker compose up --build`.
- [ ] Document service URLs and the current Redis/MinIO wiring status.
- [ ] Run `go test ./...`.
- [ ] Run `python -m unittest discover -s tests`.
- [ ] Run `node --check frontend/app.js`.
- [ ] Run `docker compose config` if Docker Compose is available.

