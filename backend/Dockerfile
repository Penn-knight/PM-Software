FROM golang:1.26-bookworm AS build

WORKDIR /src/backend
COPY backend/go.mod ./
COPY backend/ ./
RUN go test ./...
RUN CGO_ENABLED=0 GOOS=linux go build -o /out/project-management-server ./cmd/server

FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl default-mysql-client \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /out/project-management-server /app/server
COPY backend/migrations/ /app/migrations/
COPY frontend/ /app/frontend/

ENV BACKEND_ADDR=:8080
ENV FRONTEND_DIR=/app/frontend
ENV MYSQL_CLIENT=mysql
ENV UPLOAD_DIR=/app/.cache/uploads

EXPOSE 8080
CMD ["/app/server"]

