# Local Development

## Goal

Run and test the first local slice without Docker. This keeps the feedback loop short while the data model and workflows are still being shaped.

## Backend

The Go backend keeps the in-memory store for automated tests. Normal local use must start through the MySQL persistence scripts so a backend restart does not discard data.

First setup from the project root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-local-mysql.ps1
```

The setup reuses the existing `MySQL80` Windows service, prompts locally for the MySQL `root` password, creates the restricted `project_app` account, applies migrations, and atomically writes the ignored `.env` file.

Daily startup:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-local.ps1
```

The startup script requires a valid database configuration and refuses to fall back to memory mode. Direct `go run ./cmd/server` is intended only for deliberate in-memory development when `REQUIRE_DATABASE` is not enabled.

Backend tests:

```powershell
cd C:\Users\Administrator\Desktop\项目管理系统\backend
$env:Path = 'D:\GO\bin;' + $env:Path
$env:GOCACHE = (Resolve-Path '..').Path + '\.cache\go-build'
go test ./...
go run ./cmd/server
```

Health check:

```powershell
Invoke-RestMethod http://localhost:8080/api/v1/health
```

Useful local endpoints:

```text
POST /api/v1/auth/login
POST /api/v1/auth/refresh
GET  /api/v1/auth/me
GET  /api/v1/search?q=
GET  /api/v1/projects/:projectId/modules
POST /api/v1/projects/:projectId/modules
GET  /api/v1/projects/:projectId/versions
POST /api/v1/projects/:projectId/versions
GET  /api/v1/projects/:projectId/tasks
POST /api/v1/projects/:projectId/tasks
GET  /api/v1/projects/:projectId/tasks/board
GET  /api/v1/tasks/:id
PATCH /api/v1/tasks/:id/status
PATCH /api/v1/tasks/:id/assignee
GET  /api/v1/projects/:projectId/report
GET  /api/v1/projects/:projectId/bugs
POST /api/v1/projects/:projectId/bugs
GET  /api/v1/bugs/:id
PATCH /api/v1/bugs/:id/status
PATCH /api/v1/bugs/:id/assignee
GET  /api/v1/projects/:projectId/test-cases
POST /api/v1/projects/:projectId/test-cases
POST /api/v1/projects/:projectId/test-cases/import.csv
GET  /api/v1/test-cases/:id
DELETE /api/v1/test-cases/:id
POST /api/v1/test-cases/:id/review
POST /api/v1/test-cases/:id/assign
POST /api/v1/projects/:projectId/ai/test-cases/generate
GET  /api/v1/projects/:projectId/ai/jobs
GET  /api/v1/ai/jobs/:id
POST /api/v1/ai/jobs/:id/cancel
GET  /api/v1/projects/:projectId/test-runs
POST /api/v1/projects/:projectId/test-runs
GET  /api/v1/test-runs/:id
POST /api/v1/test-runs/:id/results
PATCH /api/v1/test-run-results/:id
GET  /api/v1/projects/:projectId/activity-logs
```

## Frontend

The static frontend is served by the backend from `frontend/`.

Open:

```text
http://localhost:8080
```

Preview flow:

1. Login as `alice/alice123`.
2. Refresh the browser; the frontend calls `POST /api/v1/auth/refresh` to restore the session and receive a fresh 12-hour local token. Expired or invalid tokens return to the login page.
3. Use the left navigation to switch between Dashboard, Projects, Tasks, BUG, Test Cases, Test Runs, Reports, Activity, and Settings.
4. In Settings, add Bob as a developer or tester on project `1`.
5. In Tasks, create a task assigned to Bob.
6. Open the Task Board tab to view tasks grouped by status.
7. Login as `bob/bob123` and move the task to `in_progress`.
8. In BUG, create a BUG and move it through `fixed` or `verified`.
9. In Test Cases, create a two-step test case and approve it. Optionally set `source_task_id` to a task ID.
10. Use the `废弃` action to mark old test cases as deprecated while keeping traceability.
11. Start the AI mock service, then use AI Test Case Generation to create draft cases from a requirement. The AI page shows current project job history, pending or running jobs can be canceled from the result panel or history table, and a completion notification links back to the AI job.
12. In Test Runs, create a run and record a result for the approved test case.
13. In BUG, create or edit a BUG with `related_task_id` and `related_test_case_id`, then select records in the list to view the traceability panel.
14. Add a comment with `@bob` on a task, BUG, or test case to create a mention notification for Bob when he is a project member.
15. When a BUG is moved to `fixed`, the creator receives a verification notification; when it is moved to `reopened`, the assignee receives a follow-up notification.
16. Click a notification card to jump to the related task, BUG, test case detail, or AI generation job. Click `已读` to only mark it read.
17. In Reports, view project-level task, BUG, and test execution distributions.
18. In Activity, load project activity to see the recorded changes.
19. Use the top search box and press Enter to search visible projects, tasks, BUGs, and test cases; click a result to jump to the related page.
20. In Test Cases, open the `导入 CSV` tab and upload a CSV with `title,precondition,priority,case_type,step_1_action,step_1_expected` headers to batch create draft cases.

## AI Mock Service

```powershell
cd C:\Users\Administrator\Desktop\项目管理系统\ai-service
python -m unittest discover -s tests
python -m app.service
```

Health check:

```powershell
Invoke-RestMethod http://127.0.0.1:8090/health
```

Generate test cases:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri http://127.0.0.1:8090/internal/v1/test-cases/generate `
  -ContentType 'application/json' `
  -Body '{"project_name":"内部项目管理系统","module_name":"任务管理","requirement_title":"任务分配","preferences":{"max_cases":3}}'
```

The Go backend calls this service from:

```text
POST /api/v1/projects/:projectId/ai/test-cases/generate
```

If `AI_SERVICE_URL` is not set, the backend uses `http://127.0.0.1:8090`. Generated cases are saved as `draft` test cases with `source=ai`, current project jobs can be listed with `GET /api/v1/projects/:projectId/ai/jobs`, a returned job can be queried with `GET /api/v1/ai/jobs/:id`, and pending/running jobs can be canceled with `POST /api/v1/ai/jobs/:id/cancel`.

## Docker Compose Stack

The repository now includes a Docker Compose path for local deployment:

```powershell
cd C:\Users\Administrator\Desktop\项目管理系统
docker compose up --build
```

The stack starts:

```text
backend      http://localhost:8080
ai-service   http://localhost:8090
mysql        127.0.0.1:3307
redis        127.0.0.1:6379
minio api    http://localhost:9000
minio ui     http://localhost:9001
```

The backend container uses the existing MySQL CLI persistence path by installing a MySQL client in the runtime image. Redis and MinIO are available in the stack for later phases, but current business code still stores uploads in the backend upload volume.

## MySQL Schema

The local machine has MySQL 8 at `D:\MySQL`. Use the setup script instead of putting the `root` password in a DSN or command line:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-local-mysql.ps1
```

The script detects the registered service that uses `D:\MySQL\bin\mysqld.exe` and `D:\MySQL\my.ini` (currently `MySQL80`) and will not register a second service for the same data directory. It creates `project_management`, provisions `project_app@127.0.0.1`, and applies the full schema.

Runtime persistence currently uses the local `mysql.exe` client behind `store.Store`. Passwords are passed to the client through its child-process environment instead of visible command-line arguments. Multi-command business transactions remain a known limitation of the CLI store and are a later `database/sql` migration task.

Seed users and newly created users store PBKDF2-SHA256 password hashes in `password_hash`. Legacy plaintext values are still accepted during login so existing local databases can keep working while they are migrated.

Verified local table list after migration:

```text
activity_logs
ai_generation_jobs
bugs
project_members
project_modules
project_versions
projects
tasks
test_case_steps
test_cases
test_run_results
test_runs
users
```
