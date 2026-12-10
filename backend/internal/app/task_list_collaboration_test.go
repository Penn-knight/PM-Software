package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestTaskListCollaborationMembershipAndPersistence(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	created := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{"name": "QA"}, owner)
	id := int(created["task_list"].(map[string]any)["id"].(float64))
	path := "/api/v1/projects/1/task-lists/" + itoa(id) + "/collaborators"
	for _, attempt := range []struct {
		token  string
		status int
	}{{"", 401}, {outsider, 403}} {
		if got := request(t, server, http.MethodGet, path, nil, attempt.token); got.Code != attempt.status {
			t.Fatalf("access: %d %s", got.Code, got.Body.String())
		}
	}
	if got := request(t, server, http.MethodPost, path, map[string]any{"user_ids": []int{3}}, owner); got.Code != 400 {
		t.Fatalf("outsider accepted: %d %s", got.Code, got.Body.String())
	}
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	containsList := func(token string) bool {
		for _, raw := range getJSON(t, server, "/api/v1/projects/1/task-lists", token)["task_lists"].([]any) {
			if int(raw.(map[string]any)["id"].(float64)) == id {
				return true
			}
		}
		return false
	}
	admin := login(t, server, "admin", "admin123")
	if !containsList(owner) || !containsList(outsider) || !containsList(admin) {
		t.Fatal("all project members and administrators should see project lists without collaboration")
	}
	if got := request(t, server, http.MethodGet, path, nil, outsider); got.Code != 403 {
		t.Fatalf("uninvited project member read: %d", got.Code)
	}
	if got := request(t, server, http.MethodPost, path, map[string]any{"user_ids": []int{3}}, outsider); got.Code != 403 {
		t.Fatalf("self-invitation allowed: %d", got.Code)
	}
	resource := "/api/v1/projects/1/task-lists/" + itoa(id)
	if got := request(t, server, http.MethodPatch, resource, map[string]any{"name": "Project member rename"}, outsider); got.Code != 403 {
		t.Fatalf("project membership must not grant list management: %d", got.Code)
	}
	for i := 0; i < 2; i++ {
		if got := request(t, server, http.MethodPost, path, map[string]any{"user_ids": []int{3, 3}}, owner); got.Code != 200 {
			t.Fatalf("add: %d %s", got.Code, got.Body.String())
		}
	}
	result := getJSON(t, server, path, owner)
	if !containsList(outsider) {
		t.Fatal("invited collaborator cannot see list")
	}
	if getJSON(t, server, path, outsider)["can_edit"] != false {
		t.Fatal("collaborator must not invite more users")
	}
	if got := request(t, server, http.MethodPost, path, map[string]any{"user_ids": []int{2}}, outsider); got.Code != 403 {
		t.Fatalf("collaborator invitation allowed: %d", got.Code)
	}
	count := 0
	for _, value := range result["collaborators"].([]any) {
		if value.(map[string]any)["id"].(float64) == 3 {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("collaborator persistence/deduplication: %v", result)
	}
	wrongPath := "/api/v1/projects/1/task-lists/999999/collaborators"
	if got := request(t, server, http.MethodGet, wrongPath, nil, owner); got.Code != 404 {
		t.Fatalf("missing list: %d", got.Code)
	}
}
