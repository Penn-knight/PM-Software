package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestTaskCustomFieldDeleteHTTPPersistenceAndPermissions(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	path := "/api/v1/projects/1/task-custom-fields/delete-version"
	postJSON(t, server, "/api/v1/projects/1/task-custom-fields", map[string]any{"field_id": "delete-version", "title": "发布批次", "field_type": "text"}, owner)
	for _, attempt := range []struct {
		token  string
		status int
	}{{"", 401}, {outsider, 403}, {owner, 200}, {owner, 200}} {
		if got := request(t, server, http.MethodDelete, path, nil, attempt.token); got.Code != attempt.status {
			t.Fatalf("delete status %d, want %d: %s", got.Code, attempt.status, got.Body.String())
		}
	}
	fields := getJSON(t, server, "/api/v1/projects/1/task-custom-fields", owner)["task_custom_fields"].([]any)
	if len(fields) != 0 {
		t.Fatalf("deleted field reappeared: %v", fields)
	}
	if got := request(t, server, http.MethodPatch, path, map[string]any{"title": "复活", "field_type": "text"}, owner); got.Code != 404 {
		t.Fatalf("deleted field editable: %d", got.Code)
	}
}
