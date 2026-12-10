package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestTaskListHierarchyPersistsAndChecksParentAccess(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	admin := login(t, server, "admin", "admin123")
	endpoint := "/api/v1/projects/1/task-lists"
	create := func(name string, parent float64) map[string]any {
		t.Helper()
		return postJSON(t, server, endpoint, map[string]any{"name": name, "parent_id": parent}, owner)["task_list"].(map[string]any)
	}
	root := create("QA", 0)
	child := create("QA child", root["id"].(float64))
	grandchild := create("QA grandchild", child["id"].(float64))
	other := create("Other root", 0)
	expected := map[float64]float64{root["id"].(float64): 0, child["id"].(float64): root["id"].(float64), grandchild["id"].(float64): child["id"].(float64), other["id"].(float64): 0}
	patchJSON(t, server, endpoint+"/"+itoa(int(child["id"].(float64))), map[string]any{"name": "Renamed child"}, owner)
	for i := 0; i < 2; i++ {
		rows := getJSON(t, server, endpoint, owner)["task_lists"].([]any)
		seen := 0
		for _, raw := range rows {
			row := raw.(map[string]any)
			if parent, ok := expected[row["id"].(float64)]; ok {
				seen++
				if row["parent_id"] != parent {
					t.Fatalf("parent relationship changed: %v", row)
				}
			}
		}
		if seen != len(expected) {
			t.Fatalf("missing lists: %d", seen)
		}
	}
	for _, attempt := range []struct {
		parent float64
		token  string
		status int
	}{{root["id"].(float64), admin, 201}, {999999, owner, 403}, {-1, owner, 400}} {
		got := request(t, server, http.MethodPost, endpoint, map[string]any{"name": "Invalid child", "parent_id": attempt.parent}, attempt.token)
		if got.Code != attempt.status {
			t.Fatalf("parent validation: got %d want %d", got.Code, attempt.status)
		}
	}
}

func TestTaskListRemoveEndpoint(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	admin := login(t, server, "admin", "admin123")
	endpoint := "/api/v1/projects/1/task-lists"
	root := postJSON(t, server, endpoint, map[string]any{"name": "Remove parent"}, owner)["task_list"].(map[string]any)
	rootID := root["id"].(float64)
	child := postJSON(t, server, endpoint, map[string]any{"name": "Keep child", "parent_id": rootID}, owner)["task_list"].(map[string]any)
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "Keep task", "task_list_id": rootID}, owner)["task"].(map[string]any)
	resource := endpoint + "/" + itoa(int(rootID))
	if got := request(t, server, http.MethodDelete, resource, nil, admin); got.Code != 403 {
		t.Fatalf("noncreator deletion status %d", got.Code)
	}
	if got := request(t, server, http.MethodDelete, resource, nil, owner); got.Code != 200 {
		t.Fatalf("delete failed: %d %s", got.Code, got.Body.String())
	}
	found := false
	for _, raw := range getJSON(t, server, endpoint, owner)["task_lists"].([]any) {
		row := raw.(map[string]any)
		if row["id"] == rootID {
			t.Fatal("removed list returned")
		}
		if row["id"] == child["id"] {
			found = true
			if row["parent_id"] != float64(0) {
				t.Fatal("child not promoted")
			}
		}
	}
	if !found {
		t.Fatal("child deleted")
	}
	if got := request(t, server, http.MethodGet, "/api/v1/tasks/"+itoa(int(task["id"].(float64))), nil, owner); got.Code != http.StatusNotFound {
		t.Fatalf("deleted list task is still accessible: %d", got.Code)
	}
}
