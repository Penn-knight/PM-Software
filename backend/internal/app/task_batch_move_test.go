package app_test

import (
	"net/http"
	"reflect"
	"strconv"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestTaskBatchMoveHTTP(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	member := login(t, s, "bob", "bob123")
	const project = "/api/v1/projects/1"
	const endpoint = project + "/tasks/batch-move"
	postJSON(t, s, project+"/members", map[string]any{"user_id": 3, "role": "developer"}, admin)

	create := func(path, key string, body map[string]any) int64 {
		t.Helper()
		return int64(postJSON(t, s, path, body, admin)[key].(map[string]any)["id"].(float64))
	}
	list := func(base, name string, parent int64) int64 {
		t.Helper()
		return create(base+"/task-lists", "task_list", map[string]any{"name": name, "parent_id": parent})
	}
	group := func(listID int64, name string) int64 {
		t.Helper()
		return create(project+"/task-groups", "task_group", map[string]any{"task_list_id": listID, "name": name})
	}
	task := func(base, title string, listID, groupID, parentID int64) int64 {
		t.Helper()
		return create(base+"/tasks", "task", map[string]any{
			"title": title, "task_list_id": listID, "task_group_id": groupID, "parent_task_id": parentID,
		})
	}
	read := func(t *testing.T, id int64) map[string]any {
		t.Helper()
		return getJSON(t, s, "/api/v1/tasks/"+strconv.FormatInt(id, 10), admin)["task"].(map[string]any)
	}
	setFieldUpdate := func(enabled bool) {
		t.Helper()
		path := project + "/permissions"
		matrix := getJSON(t, s, path, admin)["matrix"].(map[string]any)
		patchJSON(t, s, path, map[string]any{
			"expected_version": matrix["version"],
			"changes":          map[string]any{"member": map[string]bool{"field:update": enabled, "task:list_manage": false}},
		}, admin)
	}

	root := list(project, "任务目录", 0)
	first := list(project, "来源一", root)
	second := list(project, "来源二", root)
	target := list(project, "目标清单", root)
	progress := map[int64]int64{}
	for _, raw := range getJSON(t, s, project+"/task-groups", admin)["task_groups"].([]any) {
		g := raw.(map[string]any)
		if g["name"] == "进行中" {
			progress[int64(g["task_list_id"].(float64))] = int64(g["id"].(float64))
		}
	}
	if progress[first] == 0 || progress[target] == 0 {
		t.Fatal("missing default progress groups")
	}
	// The destination uses a synonym for the same standard status. Custom
	// statuses, in contrast, must resolve to the destination's own group ID.
	patchJSON(t, s, project+"/task-groups/"+strconv.FormatInt(progress[target], 10), map[string]any{"name": "处理中"}, admin)
	sourceCustom, targetCustom := group(second, "联调阶段"), group(target, "联调阶段")
	parent := task(project, "选中的父任务", first, progress[first], 0)
	keptChild := task(project, "未选中的子任务", first, 0, parent)
	keptParent := task(project, "未选中的父任务", second, 0, 0)
	child := task(project, "选中的子任务", second, sourceCustom, keptParent)
	unmapped := task(project, "缺少目标分组", first, group(first, "专属阶段"), 0)

	otherID := create("/api/v1/projects", "project", map[string]any{"name": "其他项目", "code": "MOVEOTHER"})
	other := "/api/v1/projects/" + strconv.FormatInt(otherID, 10)
	otherList := list(other, "其他子清单", list(other, "其他目录", 0))
	foreign := task(other, "跨项目任务", otherList, 0, 0)

	before := map[int64]map[string]any{}
	for _, id := range []int64{parent, keptChild, keptParent, child, unmapped, foreign} {
		before[id] = read(t, id)
	}
	if before[child]["parent_task_id"] != float64(keptParent) || before[keptChild]["parent_task_id"] != float64(parent) {
		t.Fatal("expected two distinct parent/child pairs before moving")
	}
	unchanged := func(t *testing.T, id int64) {
		t.Helper()
		if got := read(t, id); !reflect.DeepEqual(got, before[id]) {
			t.Fatalf("task %d changed unexpectedly: before=%v after=%v", id, before[id], got)
		}
	}
	move := func(ids []int64, destination int64) map[string]any {
		return map[string]any{"task_ids": ids, "task_list_id": destination}
	}
	selected := []int64{child, parent}
	setFieldUpdate(false)
	for _, tc := range []struct {
		name, actor string
		ids         []int64
		destination int64
		status      int
	}{
		{"field update denied", member, selected, target, http.StatusForbidden},
		{"empty selection", admin, []int64{}, target, http.StatusBadRequest},
		{"invalid task id", admin, []int64{parent, -1}, target, http.StatusBadRequest},
		{"invalid destination id", admin, selected, 0, http.StatusBadRequest},
		{"root list", admin, selected, root, http.StatusNotFound},
		{"missing destination", admin, selected, 999999999, http.StatusNotFound},
		{"missing task", admin, []int64{parent, 999999999}, target, http.StatusNotFound},
		{"foreign destination", admin, selected, otherList, http.StatusNotFound},
		{"foreign task", admin, []int64{parent, foreign}, target, http.StatusNotFound},
		{"unmapped custom status", admin, []int64{parent, child, unmapped}, target, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp := request(t, s, http.MethodPost, endpoint, move(tc.ids, tc.destination), tc.actor)
			if resp.Code != tc.status {
				t.Fatalf("got %d, want %d: %s", resp.Code, tc.status, resp.Body.String())
			}
			for id := range before {
				unchanged(t, id)
			}
		})
	}

	setFieldUpdate(true)
	resp := request(t, s, http.MethodPost, endpoint, move(selected, target), member)
	if resp.Code != http.StatusOK {
		t.Fatalf("move with field:update: %d %s", resp.Code, resp.Body.String())
	}
	result := decodeObject(t, resp.Body.Bytes())
	rows, ok := result["tasks"].([]any)
	if !ok || result["moved"] != float64(len(selected)) || len(rows) != len(selected) {
		t.Fatalf("unexpected move result: %v", result)
	}
	want := map[int64]struct {
		group  int64
		status string
	}{
		parent: {progress[target], "in_progress"},
		child:  {targetCustom, "group:" + strconv.FormatInt(targetCustom, 10)},
	}
	for _, raw := range rows {
		row := raw.(map[string]any)
		id := int64(row["id"].(float64))
		expected, found := want[id]
		if !found {
			t.Fatalf("duplicate or unselected task: %v", row)
		}
		delete(want, id)
		stored := read(t, id)
		for _, got := range []map[string]any{row, stored} {
			if got["task_list_id"] != float64(target) || got["task_group_id"] != float64(expected.group) || got["status"] != expected.status {
				t.Fatalf("incorrect destination or status for task %d: %v", id, got)
			}
		}
		if stored["parent_task_id"] != before[id]["parent_task_id"] {
			t.Fatalf("task %d lost its parent: %v", id, stored)
		}
	}
	for _, id := range []int64{keptChild, keptParent, unmapped, foreign} {
		unchanged(t, id)
	}
}
