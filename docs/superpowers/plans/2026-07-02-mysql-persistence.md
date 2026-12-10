# MySQL Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add MySQL persistence while preserving the current in-memory local mode.

**Architecture:** Introduce a store interface, keep memory store as fallback, add MySQL store and migrations, and choose the implementation from `DATABASE_DSN` at startup.

**Tech Stack:** Go standard library, `database/sql`, `github.com/go-sql-driver/mysql`, MySQL 8.

---

### Task 1: Store Boundary

**Files:**
- Modify: `backend/internal/store/memory.go`
- Modify: `backend/internal/app/app.go`
- Modify: `backend/internal/app/app_test.go`

- [ ] Define a `Store` interface in `backend/internal/store/memory.go` or a new focused file.
- [ ] Change `app.App` to depend on `store.Store` instead of `*store.MemoryStore`.
- [ ] Run `go test ./...` and verify current tests pass with `MemoryStore`.

### Task 2: MySQL Dependency And Database Package

**Files:**
- Modify: `backend/go.mod`
- Create: `backend/internal/database/database.go`

- [ ] Add `github.com/go-sql-driver/mysql`.
- [ ] Add `Open(dsn string) (*sql.DB, error)`.
- [ ] Add `Ping` configuration and connection pool defaults.

### Task 3: Migrations And Seeding

**Files:**
- Create: `backend/migrations/001_initial_schema.sql`
- Create: `backend/internal/database/migrations.go`

- [ ] Add schema for users, projects, members, modules, versions, tasks, bugs, and activity logs.
- [ ] Add an internal `schema_migrations` table and idempotent migration runner.
- [ ] Add seed logic for default users, project, module, and version.

### Task 4: MySQL Store

**Files:**
- Create: `backend/internal/store/mysql.go`

- [ ] Implement the existing store contract against MySQL.
- [ ] Use transactions for create operations that also write activity logs.
- [ ] Return `ErrNotFound`, `ErrDuplicate`, and `ErrUnauthorized` consistently.

### Task 5: Startup Selection And Docs

**Files:**
- Modify: `backend/cmd/server/main.go`
- Modify: `README.md`
- Modify: `docs/local-development.md`
- Create: `.env.example`

- [ ] Start with MySQL when `DATABASE_DSN` is configured.
- [ ] Fall back to memory mode when `DATABASE_DSN` is absent.
- [ ] Document database creation and run commands.
- [ ] Run `go test ./...` and `python -m unittest discover -s tests`.
