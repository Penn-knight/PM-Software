# Local Phase 1 Design

## Scope

Build the first local-testable slice of the internal project management system. Docker, Gin, GORM, FastAPI, and Next.js remain the target stack, but this first slice uses local standard-library services so it can run and be verified immediately on this machine.

## Architecture

- `backend/`: Go HTTP API using the standard library, an in-memory store, HMAC bearer tokens, project membership checks, and a static file server for the local web UI.
- `ai-service/`: Python standard-library HTTP service that returns structured mock test-case generation results through the same internal endpoint shape planned for the later FastAPI service.
- `frontend/`: Static HTML/CSS/JS local UI for login, dashboard, project list, project creation, and member management.
- `docs/`: Local run instructions and implementation notes.

The Go API keeps the future backend boundary clear: handlers depend on a store and auth package, and the AI service is only called through HTTP-compatible JSON contracts. This allows later replacement with Gin/GORM/FastAPI/Next.js without changing the first user workflows.

## First Workflows

1. Login with seeded users and receive a bearer token.
2. Get the current user from the token.
3. List only projects visible to the current user, unless the user is a system admin.
4. Create projects as an admin.
5. Add project members as an admin or project owner.
6. Verify non-members cannot access project data.
7. Generate mock AI test-case drafts through the local Python service endpoint.
8. Open the local web UI and exercise the same API flow manually.

## Local Verification

Fresh verification must include:

- `go test ./...` in `backend/`
- `python -m unittest discover -s tests` in `ai-service/`
- A local API smoke check after starting the Go server

Docker Compose will be added later when the local app behavior is stable.
