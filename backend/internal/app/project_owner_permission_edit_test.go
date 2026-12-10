package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"reflect"
	"testing"
)

func TestProjectOwnerConfiguresLowerRolesAndEnforcesSavedGrants(t *testing.T) {
	s := app.NewTestServer()
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	admin := login(t, s, "admin", "admin123")
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	endpoint := "/api/v1/projects/1/permissions"
	data := getJSON(t, s, endpoint, owner)
	if !reflect.DeepEqual(data["editable_roles"], []any{"project_admin", "member", "guest"}) {
		t.Fatalf("owner roles: %v", data["editable_roles"])
	}
	save := func(changes map[string]any, token string, want int) {
		t.Helper()
		version := getJSON(t, s, endpoint, owner)["matrix"].(map[string]any)["version"]
		assertProjectFieldStatus(t, request(t, s, http.MethodPatch, endpoint, map[string]any{"expected_version": version, "changes": changes}, token), want)
	}
	for _, role := range []string{"admin", "super_admin"} {
		save(map[string]any{role: map[string]bool{"task:create": false}}, owner, http.StatusForbidden)
	}
	save(map[string]any{"member": map[string]bool{"field:update": false}}, member, http.StatusForbidden)
	task := postJSON(t, s, "/api/v1/projects/1/tasks", map[string]any{"title": "Member owned task", "assignee_id": 3}, member)["task"].(map[string]any)
	taskPath := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	bug := postJSON(t, s, "/api/v1/projects/1/bugs", map[string]any{"title": "Member bug", "assignee_id": 3}, member)["bug"].(map[string]any)
	bugPath := "/api/v1/bugs/" + itoa(int(bug["id"].(float64)))
	for _, enabled := range []bool{false, true, false} {
		save(map[string]any{"member": map[string]bool{"field:update": enabled, "field:reorder": enabled, "policy:deadline": enabled, "policy:bug-delete": enabled}}, owner, http.StatusOK)
		grants := getJSON(t, s, endpoint, member)["effective_permissions"].(map[string]any)
		if grants["field:update"] != enabled || grants["field:reorder"] != enabled || grants["policy:deadline"] != enabled {
			t.Fatalf("saved values overwritten: %v", grants)
		}
		want := http.StatusForbidden
		if enabled {
			want = http.StatusOK
		}
		assertProjectFieldStatus(t, request(t, s, http.MethodPatch, taskPath+"/title", map[string]any{"title": "Changed"}, member), want)
	}
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, bugPath, nil, member), http.StatusForbidden)
	save(map[string]any{"member": map[string]bool{"policy:bug-delete": true, "field:update": true, "policy:deadline": false, "field:manage": true, "task:list_manage": true}}, owner, http.StatusOK)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, taskPath+"/fields", map[string]any{"due_date": "2099-11-30"}, member), http.StatusForbidden)
	cfg := findProjectFieldConfiguration(t, getJSON(t, s, "/api/v1/projects/1/field-configurations", member)["field_configurations"].([]any), "task", "priority")
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, "/api/v1/projects/1/field-configurations/task/priority", map[string]any{"expected_version": cfg["version"], "options": cfg["options"]}, member), http.StatusOK)
	list := postJSON(t, s, "/api/v1/projects/1/task-lists", map[string]any{"name": "Owned list"}, member)["task_list"].(map[string]any)
	listPath := "/api/v1/projects/1/task-lists/" + itoa(int(list["id"].(float64)))
	save(map[string]any{"member": map[string]bool{"policy:task-list-delete": false}}, owner, http.StatusOK)
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, listPath, nil, member), http.StatusForbidden)
	save(map[string]any{"member": map[string]bool{"policy:task-list-delete": true}}, owner, http.StatusOK)
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, listPath, nil, member), http.StatusOK)
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, bugPath, nil, member), http.StatusOK)
	save(map[string]any{"member": map[string]bool{"policy:project-view": false}}, owner, http.StatusOK)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/projects/1/tasks", nil, member), http.StatusForbidden)
	save(map[string]any{"member": map[string]bool{"policy:project-view": true}}, owner, http.StatusOK)
	save(map[string]any{"member": map[string]bool{"policy:project-members": true}}, owner, http.StatusOK)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "owner"}, member), http.StatusForbidden)
	save(map[string]any{"member": map[string]bool{"task:create": false}}, member, http.StatusForbidden)
	// Owning project 1 does not grant permission configuration in project 2.
	project := postJSON(t, s, "/api/v1/projects", map[string]any{"name": "Other project", "code": "PERM-OTHER"}, admin)["project"].(map[string]any)
	other := "/api/v1/projects/" + itoa(int(project["id"].(float64)))
	postJSON(t, s, other+"/members", map[string]any{"user_id": 2, "role": "developer"}, admin)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, other+"/permissions", map[string]any{"expected_version": 1, "changes": map[string]any{"member": map[string]bool{"task:create": false}}}, owner), http.StatusForbidden)
}
