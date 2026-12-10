package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestTaskStatusFollowsListGroups(t *testing.T) {
	s := app.NewTestServer()
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	membership := postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)["member"].(map[string]any)
	list := postJSON(t, s, "/api/v1/projects/1/task-lists", map[string]any{"name": "Status list"}, owner)["task_list"].(map[string]any)
	create := func(name string, listID any) map[string]any {
		return postJSON(t, s, "/api/v1/projects/1/task-groups", map[string]any{"name": name, "task_list_id": listID}, owner)["task_group"].(map[string]any)
	}
	start := create("❓待开始", list["id"])
	progress := create("进行中", list["id"])
	custom := create("联调阶段", list["id"])
	done := create("已关闭", list["id"])
	task := postJSON(t, s, "/api/v1/projects/1/tasks", map[string]any{"title": "Flow", "task_list_id": list["id"], "task_group_id": start["id"]}, owner)["task"].(map[string]any)
	path := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	move := func(group map[string]any, status string) {
		t.Helper()
		result := patchJSON(t, s, path+"/status", map[string]any{"status": "group:" + itoa(int(group["id"].(float64)))}, member)["task"].(map[string]any)
		if result["task_group_id"] != group["id"] || result["task_list_id"] != list["id"] || result["status"] != status {
			t.Fatal("status/group update diverged", result)
		}
		stored := getJSON(t, s, path, member)["task"].(map[string]any)
		if stored["task_group_id"] != group["id"] {
			t.Fatal("group did not persist")
		}
	}
	move(progress, "in_progress")
	move(custom, "group:"+itoa(int(custom["id"].(float64))))
	patchJSON(t, s, "/api/v1/projects/1/task-groups/"+itoa(int(custom["id"].(float64))), map[string]any{"name": "待发布"}, owner)
	report := getJSON(t, s, "/api/v1/projects/1/report", owner)["report"].(map[string]any)
	status := report["sections"].([]any)[0].(map[string]any)
	found := false
	for _, row := range status["items"].([]any) {
		item := row.(map[string]any)
		if item["label"] == "待发布" && item["count"] == float64(1) && item["percent"] == float64(100) {
			found = true
		}
	}
	if !found {
		t.Fatalf("renamed group missing from report: %v", status)
	}
	move(done, "closed")
	closed := getJSON(t, s, path, owner)["task"].(map[string]any)
	if closed["completed_at"] == nil {
		t.Fatal("closed group must complete task")
	}
	move(done, "closed")
	unchanged := getJSON(t, s, path, owner)["task"].(map[string]any)
	if unchanged["completed_at"] != closed["completed_at"] {
		t.Fatal("same status reset completion time")
	}
	move(start, "new")
	reopened := getJSON(t, s, path, owner)["task"].(map[string]any)
	if reopened["completed_at"] != nil {
		t.Fatal("open group must clear completion time")
	}
	other := postJSON(t, s, "/api/v1/projects/1/task-lists", map[string]any{"name": "Other list"}, owner)["task_list"].(map[string]any)
	foreign := create("进行中", other["id"])
	for _, value := range []string{"group:0", "group:999999", "group:" + itoa(int(foreign["id"].(float64)))} {
		assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path+"/status", map[string]any{"status": value}, member), http.StatusBadRequest)
	}
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, "/api/v1/projects/1/field-configurations/task/status", map[string]any{"expected_version": 1, "options": []any{}}, owner), http.StatusForbidden)
	patchJSON(t, s, "/api/v1/projects/1/members/"+itoa(int(membership["id"].(float64))), map[string]any{"role": "observer"}, owner)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path+"/status", map[string]any{"status": "group:" + itoa(int(progress["id"].(float64)))}, member), http.StatusForbidden)
	stored := getJSON(t, s, path, owner)["task"].(map[string]any)
	if stored["task_group_id"] != start["id"] || stored["status"] != "new" {
		t.Fatal("rejected changes mutated the task")
	}
}
