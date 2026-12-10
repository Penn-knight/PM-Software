# Local Phase 2 Design

## Scope

Add the next local-testable business slice from the original system design: project modules, project versions, tasks, bugs, and lightweight activity logs. This phase continues to use the standard-library local backend and static frontend so it remains easy to run before Docker and MySQL are introduced.

## Architecture

- Extend `backend/internal/domain/models.go` with module, version, task, bug, and activity-log models plus status constants.
- Extend `backend/internal/store/memory.go` with in-memory collections, creation/listing/detail operations, assignee changes, status transitions, and activity recording.
- Extend `backend/internal/app/app.go` with project-scoped REST endpoints:
  - `GET/POST /api/v1/projects/:projectId/modules`
  - `GET/POST /api/v1/projects/:projectId/versions`
  - `GET/POST /api/v1/projects/:projectId/tasks`
  - `GET/POST /api/v1/projects/:projectId/bugs`
  - `GET /api/v1/projects/:projectId/activity-logs`
  - `GET /api/v1/tasks/:id`
  - `PATCH /api/v1/tasks/:id/status`
  - `PATCH /api/v1/tasks/:id/assignee`
  - `GET /api/v1/bugs/:id`
  - `PATCH /api/v1/bugs/:id/status`
  - `PATCH /api/v1/bugs/:id/assignee`
- Extend `frontend/` with task and bug panels that call the new endpoints.

## Permission Rules

- System admins can view and manage all project-scoped resources.
- Project members can list and view resources in their projects.
- Project owners can create modules and versions, and can assign tasks/bugs.
- Project owners, product users, developers, and testers can create tasks.
- Project owners and testers can create bugs.
- Assignees can update the status of their own tasks/bugs.
- Project owners can update any task/bug status in their project.

## Data Flow

Creating or changing a task/bug writes the main record and appends an activity-log entry. The log records project ID, actor ID, target type, target ID, action, old value, and new value. Logs are returned newest-last for a project, matching creation order.

## Error Handling

Unknown records return `404`. Non-members return `403`. Invalid payloads and invalid statuses return `400`. Duplicate module/version names return `409` only when the duplicate would be ambiguous inside the same project.

## Local Verification

- Backend TDD tests cover module/version creation, task lifecycle, bug lifecycle, project membership boundaries, and activity logs.
- Python AI mock tests continue to pass unchanged.
- Frontend is smoke-checked by loading `/` and confirming the new task/bug UI text is present.
