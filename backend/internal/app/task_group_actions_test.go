package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestTaskGroupsActions(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	parent := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{"name": "Parent"}, owner)["task_list"].(map[string]any)
	list := postJSON(t, server, "/api/v1/projects/1/task-lists", map[string]any{"name": "Child", "parent_id": parent["id"]}, owner)["task_list"].(map[string]any)
	listID := list["id"]
	base := "/api/v1/projects/1/task-groups"
	// This test exercises custom/legacy groups; default initialization has its
	// own coverage. Empty default groups can be removed just like custom ones.
	for _, raw := range getJSON(t, server, base, owner)["task_groups"].([]any) {
		group := raw.(map[string]any)
		if group["task_list_id"] == listID {
			if response := request(t, server, http.MethodDelete, base+"/"+itoa(int(group["id"].(float64))), nil, owner); response.Code != http.StatusOK {
				t.Fatal(response.Body.String())
			}
		}
	}
	create := func(name string) map[string]any {
		return postJSON(t, server, base, map[string]any{"name": name, "task_list_id": listID}, owner)["task_group"].(map[string]any)
	}
	a, b := create("A"), create("B")
	url := func(g map[string]any) string { return base + "/" + itoa(int(g["id"].(float64))) }
	patchJSON(t, server, url(a), map[string]any{"name": "Renamed"}, owner)
	for _, name := range []string{" ", "B"} {
		if r := request(t, server, http.MethodPatch, url(a), map[string]any{"name": name}, owner); r.Code < 400 {
			t.Fatal("invalid rename accepted")
		}
	}
	if r := request(t, server, http.MethodPut, base+"/order", map[string]any{"task_list_id": listID, "ids": []any{b["id"], a["id"]}}, owner); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	groups := getJSON(t, server, base, owner)["task_groups"].([]any)
	if groups[0].(map[string]any)["id"] != b["id"] || groups[1].(map[string]any)["name"] != "Renamed" {
		t.Fatal("order/name not persisted")
	}
	for _, ids := range [][]any{{a["id"], a["id"]}, {a["id"]}, {a["id"], 999999}} {
		if r := request(t, server, http.MethodPut, base+"/order", map[string]any{"task_list_id": listID, "ids": ids}, owner); r.Code < 400 {
			t.Fatal("invalid reorder accepted")
		}
	}
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "Keep", "task_list_id": listID, "task_group_id": a["id"]}, owner)["task"].(map[string]any)
	if r := request(t, server, http.MethodDelete, url(a), nil, owner); r.Code < 400 {
		t.Fatal("nonempty group deleted")
	}
	groups = getJSON(t, server, base, owner)["task_groups"].([]any)
	if groups[1].(map[string]any)["task_count"] != float64(1) {
		t.Fatal("count missing")
	}
	patchJSON(t, server, url(b), map[string]any{"name": "Member rename"}, bob)
	collab := "/api/v1/projects/1/task-lists/" + itoa(int(listID.(float64))) + "/collaborators"
	postJSON(t, server, collab, map[string]any{"user_ids": []int{3}}, owner)
	patchJSON(t, server, collab, map[string]any{"user_id": 3, "role": "read"}, owner)
	// A legacy collaborator read role cannot override project permissions.
	patchJSON(t, server, url(b), map[string]any{"name": "Project permission rename"}, bob)
	if r := request(t, server, http.MethodPut, base+"/order", map[string]any{"task_list_id": listID, "ids": []any{a["id"], b["id"]}}, bob); r.Code != 200 {
		t.Fatal("project-permitted reorder failed")
	}
	if r := request(t, server, http.MethodDelete, url(b), nil, bob); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	if r := request(t, server, http.MethodDelete, "/api/v1/tasks/"+itoa(int(task["id"].(float64))), nil, owner); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	if r := request(t, server, http.MethodDelete, url(a), nil, owner); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	// Legacy tasks become a real group and adoption is idempotent.
	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "Legacy", "task_list_id": listID}, owner)
	postJSON(t, server, base+"/ungrouped", map[string]any{"task_list_id": listID}, owner)
	postJSON(t, server, base+"/ungrouped", map[string]any{"task_list_id": listID}, owner)
	groups = getJSON(t, server, base, owner)["task_groups"].([]any)
	if len(groups) != 1 || groups[0].(map[string]any)["task_count"] != float64(1) {
		t.Fatal("legacy adoption failed")
	}
}
