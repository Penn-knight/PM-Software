package app_test

import (
	"net/http"
	"reflect"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestTaskListDefaultGroupsAndFlow(t *testing.T) {
	s := app.NewTestServer()
	token := login(t, s, "alice", "alice123")
	create := func(name string, parent any) map[string]any {
		return postJSON(t, s, "/api/v1/projects/1/task-lists", map[string]any{"name": name, "parent_id": parent}, token)["task_list"].(map[string]any)
	}
	parent := create("新父清单", 0)
	groupsFor := func(listID any) []map[string]any {
		result := []map[string]any{}
		for _, raw := range getJSON(t, s, "/api/v1/projects/1/task-groups", token)["task_groups"].([]any) {
			g := raw.(map[string]any)
			if g["task_list_id"] == listID {
				result = append(result, g)
			}
		}
		return result
	}
	if len(groupsFor(parent["id"])) != 0 {
		t.Fatal("parent is a navigation container")
	}
	child := create("新子清单", parent["id"])
	expect := []string{"待开始", "进行中", "已解决", "延期中", "已关闭"}
	groups := groupsFor(child["id"])
	names := []string{}
	for _, g := range groups {
		names = append(names, g["name"].(string))
	}
	if !reflect.DeepEqual(names, expect) {
		t.Fatalf("default groups: %v", names)
	}
	task := postJSON(t, s, "/api/v1/projects/1/tasks", map[string]any{"title": "默认流转任务", "task_list_id": child["id"]}, token)["task"].(map[string]any)
	if task["task_group_id"] != groups[0]["id"] || task["status"] != "new" {
		t.Fatal("new task did not enter pending group", task)
	}
	taskPath := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	for i, g := range groups {
		value := "group:" + itoa(int(g["id"].(float64)))
		got := patchJSON(t, s, taskPath+"/status", map[string]any{"status": value}, token)["task"].(map[string]any)
		if got["task_group_id"] != g["id"] || got["status"] != []string{"new", "in_progress", "fixed", "deferred", "closed"}[i] {
			t.Fatal("default flow diverged", got)
		}
		fresh := getJSON(t, s, taskPath, token)["task"].(map[string]any)
		if fresh["task_group_id"] != g["id"] {
			t.Fatal("flow not persisted")
		}
		created := postJSON(t, s, "/api/v1/projects/1/tasks", map[string]any{"title": "指定分组任务", "task_list_id": child["id"], "task_group_id": g["id"]}, token)["task"].(map[string]any)
		if created["status"] != got["status"] {
			t.Fatal("created task status differs from its group", created)
		}
	}
	patchJSON(t, s, "/api/v1/projects/1/task-groups/"+itoa(int(groups[1]["id"].(float64))), map[string]any{"name": "开发联调"}, token)
	second := create("第二子清单", parent["id"])
	secondGroups := groupsFor(second["id"])
	if len(secondGroups) != 5 || secondGroups[1]["name"] != "进行中" || secondGroups[0]["id"] == groups[0]["id"] {
		t.Fatal("new lists must have independent defaults", secondGroups)
	}
	bad := request(t, s, http.MethodPost, "/api/v1/projects/1/task-lists", map[string]any{"name": "第二子清单", "parent_id": parent["id"]}, token)
	if bad.Code != http.StatusConflict || len(groupsFor(second["id"])) != 5 {
		t.Fatal("duplicate creation changed defaults", bad.Code)
	}
	otherParent := create("另一父清单", 0)
	third := create("另一父清单的子清单", otherParent["id"])
	if len(groupsFor(third["id"])) != 5 {
		t.Fatal("new parent did not receive child defaults")
	}
}
