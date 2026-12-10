# Docker Compose Deployment Design

## Goal

Add a local Docker Compose deployment path for the current first-stage project management system without changing business workflows.

## Scope

- Add Docker images for the Go backend/static frontend and Python AI mock service.
- Add a `docker-compose.yml` that starts MySQL 8.x, Redis, MinIO, the AI service, and the backend.
- Keep the current MySQL CLI store for the backend container by installing a MySQL client in the runtime image.
- Keep attachments on a backend local volume for this phase; MinIO is started for the future storage phase but is not wired into code yet.
- Keep Redis started for the future cache/queue phase but do not wire it into code yet.

## Architecture

The backend image builds the Go binary, installs a MySQL CLI client in the runtime image, and serves the static frontend from `/app/frontend`. The backend connects to the Compose MySQL service through `DATABASE_DSN` and calls the AI service through `AI_SERVICE_URL=http://ai-service:8090`.

The AI mock image runs the existing standard-library Python HTTP service. For container networking it must be able to bind to `0.0.0.0`, while preserving the current test helper default of `127.0.0.1`.

## Validation

- Go tests must pass with `go test ./...`.
- Python AI tests must pass with `python -m unittest discover -s tests`.
- Frontend JavaScript syntax must pass with `node --check frontend/app.js`.
- Docker Compose configuration should be validated with `docker compose config` when Docker is available.

