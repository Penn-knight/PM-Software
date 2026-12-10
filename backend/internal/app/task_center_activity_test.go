package app_test

import (
	"fmt"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestTaskCenterActivityIncludesAllMutationEntrypoints(t *testing.T) {
	s := app.NewTestServer()
	token := login(t, s, "alice", "alice123")
	admin := login(t, s, "admin", "admin123")
	base := "/api/v1/projects/1/"
	postJSON(t, s, base+"members", map[string]any{"user_id": 1, "role": "developer"}, token)
	parent := postJSON(t, s, base+"task-lists", map[string]any{"name": "活动父清单"}, token)["task_list"].(map[string]any)
	list := postJSON(t, s, base+"task-lists", map[string]any{"name": "活动子清单", "parent_id": parent["id"]}, token)["task_list"].(map[string]any)
	listPath := base + "task-lists/" + fmt.Sprint(list["id"])
	patchJSON(t, s, listPath, map[string]any{"name": "更名后的清单"}, token)
	group := postJSON(t, s, base+"task-groups", map[string]any{"task_list_id": list["id"], "name": "联调"}, token)["task_group"].(map[string]any)
	groupPath := base + "task-groups/" + fmt.Sprint(group["id"])
	patchJSON(t, s, groupPath, map[string]any{"name": "发布确认"}, token)
	ids := []any{}
	for _, raw := range getJSON(t, s, base+"task-groups", token)["task_groups"].([]any) {
		g := raw.(map[string]any)
		if g["task_list_id"] == list["id"] {
			ids = append([]any{g["id"]}, ids...)
		}
	}
	if r := request(t, s, http.MethodPut, base+"task-groups/order", map[string]any{"task_list_id": list["id"], "ids": ids}, token); r.Code != 200 {
		t.Fatal(r.Code, r.Body.String())
	}
	task := postJSON(t, s, base+"tasks", map[string]any{"title": "活动测试任务", "task_list_id": list["id"]}, token)["task"].(map[string]any)
	path := "/api/v1/tasks/" + fmt.Sprint(task["id"])
	patchJSON(t, s, path+"/fields", map[string]any{"description": "任务描述", "start_date": "2026-10-01", "due_date": "2026-10-30"}, token)
	patchJSON(t, s, path+"/status", map[string]any{"status": "group:" + fmt.Sprint(group["id"])}, token)
	postJSON(t, s, base+"task-custom-fields", map[string]any{"field_id": "release-batch", "title": "发布批次", "field_type": "text"}, token)
	patchJSON(t, s, path+"/fields", map[string]any{"custom_fields": map[string]any{"release-batch": "第二批"}}, token)
	patchJSON(t, s, base+"task-custom-fields/release-batch", map[string]any{"title": "发布批次编号", "field_type": "text"}, token)
	patchJSON(t, s, "/api/v1/work-item-followers?type=task&id="+fmt.Sprint(task["id"]), map[string]any{"follower_ids": []int{2, 1}}, token)
	comment := postJSON(t, s, path+"/comments", map[string]any{"content": "原评论"}, token)["comment"].(map[string]any)
	commentPath := path + "/comments/" + fmt.Sprint(comment["id"])
	patchJSON(t, s, commentPath, map[string]any{"content": "修改后的评论"}, token)
	for _, deletePath := range []string{commentPath, base + "task-custom-fields/release-batch"} {
		if r := request(t, s, http.MethodDelete, deletePath, nil, token); r.Code != 200 {
			t.Fatal(r.Code, r.Body.String())
		}
	}
	datePath := "/api/v1/date-settings/task/" + fmt.Sprint(task["id"]) + "/due_date"
	if r := request(t, s, http.MethodPut, datePath, map[string]any{"start_at": "2026-11-01T00:00:00+08:00", "version": 0}, token); r.Code != 200 {
		t.Fatal(r.Code, r.Body.String())
	}
	postJSON(t, s, base+"task-view-activity", map[string]any{"scope": "list"}, admin)
	postJSON(t, s, base+"task-view-activity", map[string]any{"scope": "detail"}, admin)
	if r := request(t, s, http.MethodDelete, path, nil, token); r.Code != 200 {
		t.Fatal(r.Code, r.Body.String())
	}
	if r := request(t, s, http.MethodDelete, groupPath, nil, token); r.Code != 200 {
		t.Fatal(r.Code, r.Body.String())
	}
	if r := request(t, s, http.MethodDelete, listPath, nil, token); r.Code != 200 {
		t.Fatal(r.Code, r.Body.String())
	}
	read := func() []any { return getJSON(t, s, base+"task-activity-logs", token)["activity_logs"].([]any) }
	logs := read()
	found := map[string]bool{}
	for _, raw := range logs {
		log := raw.(map[string]any)
		if log["project_id"] != float64(1) || log["actor"].(map[string]any)["display_name"] == "" || log["created_at"] == "" {
			t.Fatal("incomplete activity", log)
		}
		found[fmt.Sprint(log["target_type"])+"/"+fmt.Sprint(log["action"])] = true
		if log["target_type"] == "task" && log["target_id"] == task["id"] {
			if log["target_deleted"] != true || log["task"].(map[string]any)["title"] != "活动测试任务" {
				t.Fatal("deleted task history lost its identity", log)
			}
		}
		if log["action"] == "custom_field_changed" && log["new_value"] != `{"name":"发布批次","value":"第二批"}` {
			t.Fatal("field label snapshot missing", log)
		}
		if log["action"] == "description_changed" && (log["old_value"] != "" || log["new_value"] != "任务描述") {
			t.Fatal("description snapshots missing", log)
		}
		if log["action"] == "group_status_changed" && log["new_value"] != "发布确认" {
			t.Fatal("status label snapshot missing", log)
		}
	}
	for _, key := range []string{"task_list/created", "task_list/updated", "task_list/deleted", "task_list/groups_reordered", "task_group/created", "task_group/updated", "task_group/deleted", "task_field/created", "task_field/updated", "task_field/deleted", "task/created", "task/deleted", "task/description_changed", "task/start_date_changed", "task/due_date_changed", "task/group_status_changed", "task/custom_field_changed", "task/followers_changed", "task/commented", "task/comment_updated", "task/comment_deleted", "task/date_setting_changed", "task_view/list_fields_changed", "task_view/detail_fields_changed"} {
		if !found[key] {
			t.Error("missing activity", key)
		}
	}
	before := len(logs)
	outsider := login(t, s, "bob", "bob123")
	if r := request(t, s, http.MethodGet, base+"task-activity-logs", nil, outsider); r.Code != 403 {
		t.Fatal("outsider can read history", r.Code)
	}
	if r := request(t, s, http.MethodPost, base+"task-view-activity", map[string]any{"scope": "list"}, outsider); r.Code != 403 {
		t.Fatal("outsider can write history", r.Code)
	}
	if r := request(t, s, http.MethodPost, base+"task-view-activity", map[string]any{"scope": "arbitrary"}, admin); r.Code != 400 {
		t.Fatal("arbitrary event accepted", r.Code)
	}
	if len(read()) != before {
		t.Fatal("reads or failed mutations created activity")
	}
	other := postJSON(t, s, "/api/v1/projects", map[string]any{"name": "隔离项目", "code": "ACTIVITY_OTHER"}, admin)["project"].(map[string]any)
	for _, raw := range getJSON(t, s, "/api/v1/projects/"+fmt.Sprint(other["id"])+"/task-activity-logs", admin)["activity_logs"].([]any) {
		if raw.(map[string]any)["project_id"] == float64(1) {
			t.Fatal("activity crossed project scope")
		}
	}
}
