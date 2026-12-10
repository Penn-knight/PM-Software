package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestProjectMembershipExposesAllTaskListsAndGroups(t *testing.T) {
	s := app.NewTestServer()
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	admin := login(t, s, "admin", "admin123")
	base := "/api/v1/projects/1/task-lists"
	create := func(name string, parent any) map[string]any {
		return postJSON(t, s, base, map[string]any{"name": name, "parent_id": parent}, owner)["task_list"].(map[string]any)
	}
	root := create("QA", 0)
	child := create("任务计划", root["id"])
	sibling := create("另一清单", root["id"])
	group := postJSON(t, s, "/api/v1/projects/1/task-groups", map[string]any{"name": "未分组", "task_list_id": child["id"]}, owner)["task_group"].(map[string]any)
	for _, endpoint := range []string{base, "/api/v1/projects/1/task-groups"} {
		assertProjectFieldStatus(t, request(t, s, http.MethodGet, endpoint, nil, member), http.StatusForbidden)
	}
	membership := postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)["member"].(map[string]any)
	memberPath := "/api/v1/projects/1/members/" + itoa(int(membership["id"].(float64)))
	check := func(token string) {
		t.Helper()
		seen := map[float64]map[string]any{}
		for _, raw := range getJSON(t, s, base, token)["task_lists"].([]any) {
			row := raw.(map[string]any)
			seen[row["id"].(float64)] = row
		}
		for _, list := range []map[string]any{root, child, sibling} {
			row := seen[list["id"].(float64)]
			if row == nil || row["parent_id"] != list["parent_id"] || row["navigation_only"] == true {
				t.Fatalf("project list missing or restricted: %v", seen)
			}
		}
		groups := getJSON(t, s, "/api/v1/projects/1/task-groups", token)["task_groups"].([]any)
		found := false
		for _, raw := range groups {
			if raw.(map[string]any)["id"] == group["id"] {
				found = true
			}
		}
		// Two child lists each receive five default groups, plus the explicit group.
		if len(groups) != 11 || !found {
			t.Fatal("project groups unavailable", groups)
		}
	}
	check(member)
	check(admin)
	task := postJSON(t, s, "/api/v1/projects/1/tasks", map[string]any{"title": "Member task without collaboration", "task_list_id": child["id"], "task_group_id": group["id"]}, member)["task"].(map[string]any)
	taskPath := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	getJSON(t, s, taskPath, member)
	// Project permission changes do not hide readable lists.
	matrix := getJSON(t, s, "/api/v1/projects/1/permissions", admin)["matrix"].(map[string]any)
	patchJSON(t, s, "/api/v1/projects/1/permissions", map[string]any{"expected_version": matrix["version"], "changes": map[string]any{"member": map[string]bool{"task:create": false}}}, admin)
	check(member)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{"title": "Denied", "task_list_id": child["id"]}, member), http.StatusForbidden)
	patchJSON(t, s, memberPath, map[string]any{"role": "observer"}, owner)
	check(member)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, taskPath+"/title", map[string]any{"title": "Denied"}, member), http.StatusForbidden)
	// Project boundaries still apply when a caller knows another list ID.
	other := postJSON(t, s, "/api/v1/projects", map[string]any{"name": "Other project", "code": "OTHER-LISTS"}, admin)["project"].(map[string]any)
	otherBase := "/api/v1/projects/" + itoa(int(other["id"].(float64))) + "/task-lists"
	private := postJSON(t, s, otherBase, map[string]any{"name": "Other project list"}, admin)["task_list"].(map[string]any)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, otherBase, nil, member), http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, base, map[string]any{"name": "Wrong project child", "parent_id": private["id"]}, owner), http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, memberPath, nil, owner), http.StatusOK)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, base, nil, member), http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/projects/1/task-groups", nil, member), http.StatusForbidden)
}
