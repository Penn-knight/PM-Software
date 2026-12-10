package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestLegacyTaskListRolesDoNotOverrideProjectPermissions(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	member := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	list := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{"name": "Permissions"}, owner)["task_list"].(map[string]any)
	listID := list["id"].(float64)
	resource := "/api/v1/projects/1/task-lists/" + itoa(int(listID))
	endpoint := resource + "/collaborators"
	postJSON(t, server, endpoint, map[string]any{"user_ids": []int{3}}, owner)
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "Protected task", "task_list_id": listID, "assignee_id": 3}, owner)["task"].(map[string]any)
	taskPath := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	change := func(role string, token string, want int) map[string]any {
		t.Helper()
		if want == 200 {
			return patchJSON(t, server, endpoint, map[string]any{"user_id": 3, "role": role}, token)
		}
		got := request(t, server, http.MethodPatch, endpoint, map[string]any{"user_id": 3, "role": role}, token)
		if got.Code != want {
			t.Fatalf("role %s status %d want %d", role, got.Code, want)
		}
		return nil
	}
	change("read", member, 403)
	result := change("read", owner, 200)
	if result["roles"].(map[string]any)["3"] != "read" {
		t.Fatal("read role missing")
	}
	getJSON(t, server, taskPath, member)
	// Legacy per-list roles do not veto project-authorized operations.
	patchJSON(t, server, taskPath+"/fields", map[string]any{"priority": "P1"}, member)
	for _, attempt := range []struct {
		path   string
		method string
		body   map[string]any
		status int
	}{
		{resource, http.MethodPatch, map[string]any{"name": "Forbidden"}, 403},
		{"/api/v1/projects/1/tasks", http.MethodPost, map[string]any{"title": "Allowed task", "task_list_id": listID}, 201},
		{"/api/v1/projects/1/tasks", http.MethodPost, map[string]any{"title": "Allowed subtask", "parent_task_id": task["id"]}, 201},
		{"/api/v1/projects/1/task-lists", http.MethodPost, map[string]any{"name": "Forbidden child list", "parent_id": listID}, 403},
	} {
		if got := request(t, server, attempt.method, attempt.path, attempt.body, member); got.Code != attempt.status {
			t.Fatalf("project permission mismatch: %s got %d want %d", attempt.path, got.Code, attempt.status)
		}
	}
	change("edit", owner, 200)
	patchJSON(t, server, taskPath+"/title", map[string]any{"title": "Allowed"}, member)
	result = change("owner", owner, 200)
	updated := result["task_list"].(map[string]any)
	if updated["owner_id"] != float64(3) || updated["created_by"] != float64(2) || result["can_edit"] != false {
		t.Fatal("transfer changed creator or retained owner rights")
	}
	roles := result["roles"].(map[string]any)
	if roles["2"] != "edit" || roles["3"] != "owner" {
		t.Fatal("old owner must remain editor")
	}
	if getJSON(t, server, endpoint, member)["can_edit"] != true {
		t.Fatal("new owner cannot manage")
	}
	change("read", owner, 403)
	if got := request(t, server, http.MethodDelete, endpoint, map[string]any{"user_id": 3}, member); got.Code != 400 {
		t.Fatal("owner removed self")
	}
	if got := request(t, server, http.MethodDelete, endpoint, map[string]any{"user_id": 2}, member); got.Code != 200 {
		t.Fatalf("remove failed: %d", got.Code)
	}
	if got := request(t, server, http.MethodGet, endpoint, nil, owner); got.Code != 403 {
		t.Fatal("removed collaborator still has access")
	}
	visible := false
	for _, raw := range getJSON(t, server, "/api/v1/projects/1/task-lists", owner)["task_lists"].([]any) {
		if raw.(map[string]any)["id"] == listID {
			visible = true
		}
	}
	if !visible {
		t.Fatal("removing a legacy collaborator hid a project list")
	}
}
