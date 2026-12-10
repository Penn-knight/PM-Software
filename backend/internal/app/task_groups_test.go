package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestTaskGroupsPersistenceScopeAndPermissions(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	list := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{"name": "Grouped list"}, owner)["task_list"].(map[string]any)
	listID := list["id"]
	endpoint := "/api/v1/projects/1/task-groups"
	create := func(name string, list any, token string) map[string]any {
		return postJSON(t, server, endpoint, map[string]any{"name": name, "task_list_id": list}, token)["task_group"].(map[string]any)
	}
	group := create("待开始", listID, owner)
	personal := create("私人分组", 0, owner)
	for _, bad := range []map[string]any{{"name": "  "}, {"name": "待开始", "task_list_id": listID}, {"name": "Wrong", "task_list_id": 99999}} {
		if r := request(t, server, http.MethodPost, endpoint, bad, owner); r.Code < 400 {
			t.Fatalf("invalid group accepted: %v", bad)
		}
	}
	if r := request(t, server, http.MethodPost, endpoint, map[string]any{"name": "Forbidden", "task_list_id": listID}, bob); r.Code != 403 {
		t.Fatal("non collaborator can create group")
	}
	if groups := getJSON(t, server, endpoint, bob)["task_groups"].([]any); len(groups) != 1 || groups[0].(map[string]any)["id"] != group["id"] {
		t.Fatal("project list group should be visible while personal groups remain private")
	}
	collab := "/api/v1/projects/1/task-lists/" + itoa(int(listID.(float64))) + "/collaborators"
	postJSON(t, server, collab, map[string]any{"user_ids": []int{3}}, owner)
	if r := request(t, server, http.MethodPost, endpoint, map[string]any{"name": "进行中", "task_list_id": listID}, bob); r.Code != 403 {
		t.Fatal("ordinary collaborator can create group")
	}
	create("进行中", listID, owner)
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "Grouped task", "task_list_id": listID, "task_group_id": group["id"]}, owner)["task"].(map[string]any)
	got := getJSON(t, server, "/api/v1/tasks/"+itoa(int(task["id"].(float64))), owner)["task"].(map[string]any)
	if got["task_group_id"] != group["id"] {
		t.Fatal("group not persisted")
	}
	for _, body := range []map[string]any{{"title": "Wrong list", "task_group_id": group["id"]}, {"title": "Private group", "task_group_id": personal["id"]}} {
		if r := request(t, server, http.MethodPost, "/api/v1/projects/1/tasks", body, bob); r.Code < 400 {
			t.Fatal("invalid group assignment accepted")
		}
	}
	patchJSON(t, server, collab, map[string]any{"user_id": 3, "role": "read"}, owner)
	if r := request(t, server, http.MethodPost, endpoint, map[string]any{"name": "Read only", "task_list_id": listID}, bob); r.Code != 403 {
		t.Fatal("reader created group")
	}
	groups := getJSON(t, server, endpoint, bob)["task_groups"].([]any)
	if len(groups) != 2 {
		t.Fatalf("reader groups %d want 2", len(groups))
	}
}
