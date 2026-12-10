package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestTaskGroupCreationRolePermission(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	membership := postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)["member"].(map[string]any)
	memberPath := "/api/v1/projects/1/members/" + itoa(int(membership["id"].(float64)))
	endpoint := "/api/v1/projects/1/task-groups"
	for _, token := range []string{admin, owner} {
		assertProjectFieldStatus(t, request(t, s, http.MethodPost, endpoint, map[string]any{"name": "Allowed"}, token), http.StatusCreated)
	}
	for _, role := range []string{"developer", "tester", "product", "observer"} {
		patchJSON(t, s, memberPath, map[string]any{"role": role}, owner)
		permissions := getJSON(t, s, "/api/v1/projects/1/permissions", member)
		if permissions["effective_permissions"].(map[string]any)["task:group_create"] != false {
			t.Fatal("unexpected group grant", role)
		}
		assertProjectFieldStatus(t, request(t, s, http.MethodPost, endpoint, map[string]any{"name": "Forbidden"}, member), http.StatusForbidden)
		assertProjectFieldStatus(t, request(t, s, http.MethodPost, endpoint+"/ungrouped", map[string]any{"task_list_id": 1}, member), http.StatusForbidden)
	}
	// Ordinary task creation remains a separate permission.
	patchJSON(t, s, memberPath, map[string]any{"role": "developer"}, owner)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{"title": "Member task"}, member), http.StatusCreated)
	permissions := getJSON(t, s, "/api/v1/projects/1/permissions", admin)
	found := false
	for _, raw := range permissions["permissions"].([]any) {
		p := raw.(map[string]any)
		if p["code"] == "task:group_create" {
			found = true
			if p["read_only"] == "true" {
				t.Fatal("group creation must be configurable")
			}
		}
	}
	if !found {
		t.Fatal("missing group permission in editor")
	}
	matrix := permissions["matrix"].(map[string]any)
	grants := matrix["grants"].(map[string]any)
	for _, role := range []string{"super_admin", "admin", "project_admin", "member", "guest"} {
		if grants[role].(map[string]any)["task:group_create"] != (role == "super_admin" || role == "admin") {
			t.Fatal("wrong permission matrix", role)
		}
	}
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, "/api/v1/projects/1/permissions", map[string]any{"expected_version": matrix["version"], "changes": map[string]any{"member": map[string]bool{"task:group_create": true}}}, owner), http.StatusOK)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, endpoint, map[string]any{"name": "Delegated"}, member), http.StatusCreated)
}
