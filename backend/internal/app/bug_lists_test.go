package app_test

import (
	"encoding/json"
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestBugListsHierarchyPermissionsAndFlow(t *testing.T) {
	s := app.NewTestServer()
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	memberRow := postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)["member"].(map[string]any)
	base := "/api/v1/projects/1/"
	list := func(name string, parent any, token string) map[string]any {
		return postJSON(t, s, base+"bug-lists", map[string]any{"name": name, "parent_id": parent}, token)["bug_list"].(map[string]any)
	}
	parent := list("QA", 0, owner)
	child := list("缺陷计划", parent["id"], owner)
	other := list("独立计划", parent["id"], owner)
	if len(getJSON(t, s, base+"bug-lists", member)["bug_lists"].([]any)) != 3 {
		t.Fatal("project members must see all lists")
	}
	taskLists := getJSON(t, s, base+"task-lists", owner)["task_lists"].([]any)
	for _, raw := range taskLists {
		if raw.(map[string]any)["name"] == "缺陷计划" {
			t.Fatal("defect lists leaked into task center")
		}
	}
	rawGroups := getJSON(t, s, base+"bug-groups", member)["bug_groups"].([]any)
	groups := []map[string]any{}
	for _, raw := range rawGroups {
		g := raw.(map[string]any)
		if g["bug_list_id"] == parent["id"] {
			t.Fatal("parent must be a container")
		}
		if g["bug_list_id"] == child["id"] {
			groups = append(groups, g)
		}
	}
	expected := []string{"待开始", "进行中", "已解决", "延期中", "已关闭"}
	if len(groups) != 5 {
		t.Fatal(groups)
	}
	for i, g := range groups {
		if g["name"] != expected[i] {
			t.Fatal(groups)
		}
	}
	bug := postJSON(t, s, base+"bugs", map[string]any{"title": "分组流转验证", "bug_list_id": child["id"]}, member)["bug"].(map[string]any)
	if bug["bug_group_id"] != groups[0]["id"] || bug["status"] != "new" {
		t.Fatal("default group not applied", bug)
	}
	path := "/api/v1/bugs/" + itoa(int(bug["id"].(float64)))
	move := func(group map[string]any, status string) {
		t.Helper()
		r := patchJSON(t, s, path+"/status", map[string]any{"status": "group:" + itoa(int(group["id"].(float64)))}, member)["bug"].(map[string]any)
		if r["status"] != status || r["bug_group_id"] != group["id"] || r["bug_list_id"] != child["id"] {
			t.Fatal("group and status diverged", r)
		}
	}
	move(groups[1], "in_progress")
	move(groups[4], "closed")
	if getJSON(t, s, path, owner)["bug"].(map[string]any)["closed_at"] == nil {
		t.Fatal("completion timestamp missing")
	}
	move(groups[0], "new")
	if getJSON(t, s, path, owner)["bug"].(map[string]any)["closed_at"] != nil {
		t.Fatal("reopened defect retains completion")
	}
	assigned := patchJSON(t, s, path+"/assignee", map[string]any{"assignee_id": 3}, owner)["bug"].(map[string]any)
	if assigned["status"] != "new" || assigned["bug_group_id"] != groups[0]["id"] {
		t.Fatal("assignment must not change group status", assigned)
	}
	custom := postJSON(t, s, base+"bug-groups", map[string]any{"bug_list_id": child["id"], "name": "联调阶段"}, owner)["bug_group"].(map[string]any)
	move(custom, "group:"+itoa(int(custom["id"].(float64))))
	patchJSON(t, s, base+"bug-groups/"+itoa(int(custom["id"].(float64))), map[string]any{"name": "待发布"}, member)
	// Nonempty groups cannot be removed; foreign groups/projects cannot be selected.
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, base+"bug-groups/"+itoa(int(custom["id"].(float64))), nil, owner), 400)
	for _, raw := range rawGroups {
		g := raw.(map[string]any)
		if g["bug_list_id"] == other["id"] {
			assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path+"/status", map[string]any{"status": "group:" + itoa(int(g["id"].(float64)))}, member), 400)
			break
		}
	}
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, base+"bugs", map[string]any{"title": "invalid group", "bug_list_id": other["id"], "bug_group_id": custom["id"]}, member), 400)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, base+"bugs", map[string]any{"title": "parent", "bug_list_id": parent["id"]}, member), 400)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, base+"bug-groups", map[string]any{"bug_list_id": child["id"], "name": "权限测试"}, member), 403)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, base+"field-configurations/bug/status", map[string]any{"expected_version": 1, "options": []any{}}, owner), 403)
	patchJSON(t, s, "/api/v1/projects/1/members/"+itoa(int(memberRow["id"].(float64))), map[string]any{"role": "observer"}, owner)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path+"/status", map[string]any{"status": "group:" + itoa(int(groups[0]["id"].(float64)))}, member), 403)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, base+"bug-lists", map[string]any{"name": "denied"}, member), 403)
	if len(getJSON(t, s, base+"bug-lists", member)["bug_lists"].([]any)) != 3 {
		t.Fatal("observer must retain visibility")
	}
	// Only the list owner can delete it, and deletion removes its defects from all views.
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, base+"bug-lists/"+itoa(int(child["id"].(float64))), nil, member), 403)
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, base+"bug-lists/"+itoa(int(child["id"].(float64))), nil, owner), 200)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, path, nil, owner), 404)
	for _, raw := range getJSON(t, s, base+"bugs", owner)["bugs"].([]any) {
		if raw.(map[string]any)["id"] == bug["id"] {
			t.Fatal("deleted list defect is still visible")
		}
	}
	actions := map[string]bool{}
	for _, raw := range getJSON(t, s, base+"bug-activity-logs", owner)["activity_logs"].([]any) {
		l := raw.(map[string]any)
		kind := l["target_type"].(string)
		if kind == "task" || kind == "task_list" {
			t.Fatal("task activity leaked")
		}
		actions[kind+":"+l["action"].(string)] = true
	}
	for _, action := range []string{"bug_list:created", "bug_group:created", "bug_group:updated", "bug:group_status_changed", "bug_list:deleted", "bug:deleted"} {
		if !actions[action] {
			t.Fatal("missing activity", action)
		}
	}
	// Deleting a parent retains usable child lists, including their default workflow.
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, base+"bug-lists/"+itoa(int(parent["id"].(float64))), nil, owner), 200)
	remaining := getJSON(t, s, base+"bug-lists", owner)["bug_lists"].([]any)
	if len(remaining) != 1 || remaining[0].(map[string]any)["parent_id"] != float64(0) {
		t.Fatal(remaining)
	}
	preserved := postJSON(t, s, base+"bugs", map[string]any{"title": "保留子清单创建", "bug_list_id": other["id"]}, owner)["bug"].(map[string]any)
	if preserved["status"] != "new" || preserved["bug_group_id"] == float64(0) {
		t.Fatal(preserved)
	}
	// Import from a list follows that same creation path and keeps its scope.
	response := multipartRequest(t, s, base+"bugs/import.csv?bug_list_id="+itoa(int(other["id"].(float64))), "bugs.csv", "text/csv", "缺陷名称\n清单导入\n", owner)
	assertProjectFieldStatus(t, response, 200)
	var imported map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &imported); err != nil {
		t.Fatal(err)
	}
	if imported["imported_count"] != float64(1) || imported["bugs"].([]any)[0].(map[string]any)["bug_list_id"] != other["id"] {
		t.Fatal(imported)
	}
	assertProjectFieldStatus(t, multipartRequest(t, s, base+"bugs/import.csv?bug_list_id=99999", "bugs.csv", "text/csv", "缺陷名称\n无效清单\n", owner), 400)
	assertProjectFieldStatus(t, request(t, s, http.MethodGet, "/api/v1/projects/2/bug-lists", nil, member), 403)
}
