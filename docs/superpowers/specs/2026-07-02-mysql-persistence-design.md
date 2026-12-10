# MySQL Persistence Design

## Scope

Add MySQL persistence to the local Go backend while keeping the current in-memory store as the test and fallback mode. The backend chooses MySQL only when `DATABASE_DSN` is configured. This keeps local preview easy and allows the project to move toward the original design document's MySQL 8 target.

## Architecture

- Introduce a `store.Store` interface used by `backend/internal/app`.
- Keep `MemoryStore` as an implementation of that interface.
- Add `backend/internal/store/mysql.go` as the MySQL implementation.
- Add `backend/internal/database` for opening MySQL connections and applying migrations.
- Add SQL migrations under `backend/migrations`.
- Update `backend/cmd/server/main.go`:
  - If `DATABASE_DSN` is set, open MySQL, run migrations, seed default users/project if empty, and serve with MySQL.
  - If `DATABASE_DSN` is empty, serve with `MemoryStore`.

## Tables

The first database slice persists:

- `users`
- `projects`
- `project_members`
- `project_modules`
- `project_versions`
- `tasks`
- `bugs`
- `activity_logs`

The schema follows the original design's core fields and uses `BIGINT AUTO_INCREMENT`, `DATETIME`, `utf8mb4`, and project-scoped indexes.

## Data Rules

- Seed users are inserted only when `users` is empty:
  - `admin/admin123`
  - `alice/alice123`
  - `bob/bob123`
- Seed project `IPMS` and Alice owner membership are inserted only when `projects` is empty.
- Passwords remain plain text in this local slice to preserve current behavior; bcrypt/argon2 is a later security-hardening task.
- MySQL store returns the same domain objects and errors as the memory store so API handlers do not branch per backend.

## Verification

- Existing HTTP tests continue to run against `MemoryStore`.
- New store contract tests run against `MemoryStore`.
- MySQL smoke verification is documented and can run when a local database and `DATABASE_DSN` are available.
