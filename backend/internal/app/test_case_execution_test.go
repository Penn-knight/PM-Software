package app_test

import (
	"net/http"
	"reflect"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestTestCaseAssignmentCreatesIndependentExecutionSnapshots(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	executor := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, owner)
	created := postJSON(t, server, "/api/v1/projects/1/test-cases", map[string]any{
		"title": "绩效计算", "module_id": 1, "precondition": "存在绩效数据", "priority": "P1",
		"steps": []map[string]any{{"action": "计算绩效", "expected_result": "显示计算结果"}},
	}, owner)["test_case"].(map[string]any)
	path := "/api/v1/test-cases/" + itoa(int(created["id"].(float64)))
	postJSON(t, server, path+"/submit-review", nil, owner)
	postJSON(t, server, path+"/review", map[string]any{"status": "approved"}, owner)
	postJSON(t, server, path+"/add-to-library", nil, owner)
	original := getJSON(t, server, path, owner)
	assign := func() map[string]any {
		return postJSON(t, server, path+"/assign", map[string]any{"assignee_id": 3}, owner)
	}
	first, second := assign(), assign()
	copyCase := first["test_case"].(map[string]any)
	copyPath := "/api/v1/test-cases/" + itoa(int(copyCase["id"].(float64)))
	if copyCase["id"] == created["id"] || copyCase["id"] == second["test_case"].(map[string]any)["id"] || copyCase["source_case_id"] != created["id"] || copyCase["status"] != "execution_pending" || copyCase["assigned_by"] == float64(0) {
		t.Fatalf("invalid execution snapshot: %v", copyCase)
	}
	steps := first["steps"].([]any)
	if len(steps) != 1 || steps[0].(map[string]any)["test_case_id"] != copyCase["id"] || steps[0].(map[string]any)["id"] == original["steps"].([]any)[0].(map[string]any)["id"] {
		t.Fatalf("steps were not copied: %v", steps)
	}
	if got := getJSON(t, server, path, owner); !reflect.DeepEqual(original, got) {
		t.Fatalf("assignment changed original: %v", got)
	}
	// Both participants must receive the same snapshot in their project list,
	// including the module and ownership fields used by the sidebar filters.
	for _, token := range []string{owner, executor} {
		listed := getJSON(t, server, "/api/v1/projects/1/test-cases", token)["test_cases"].([]any)
		found := false
		for _, entry := range listed {
			item := entry.(map[string]any)
			if item["id"] != copyCase["id"] {
				continue
			}
			found = true
			for _, field := range []string{"module_id", "source_case_id", "assigned_by", "assignee_id", "status"} {
				if item[field] != copyCase[field] {
					t.Fatalf("snapshot list lost %s: %v", field, item)
				}
			}
		}
		if !found {
			t.Fatal("assigned snapshot missing from participant's project list")
		}
	}
	for _, bad := range []struct{ path, token, result string }{
		{copyPath, owner, "passed"}, {path, executor, "passed"}, {copyPath, executor, "blocked"},
	} {
		if r := request(t, server, http.MethodPost, bad.path+"/complete", map[string]any{"result": bad.result}, bad.token); r.Code < 400 {
			t.Fatalf("invalid completion accepted: %+v", bad)
		}
	}
	for _, result := range []struct {
		item  map[string]any
		value string
	}{{first, "passed"}, {second, "failed"}} {
		id := int(result.item["test_case"].(map[string]any)["id"].(float64))
		endpoint := "/api/v1/test-cases/" + itoa(id) + "/complete"
		completed := postJSON(t, server, endpoint, map[string]any{"result": result.value, "actual_result": " 实际结果 "}, executor)["test_case"].(map[string]any)
		if completed["status"] != "execution_completed" || completed["execution_result"] != result.value || completed["actual_result"] != "实际结果" || completed["completed_at"] == nil {
			t.Fatalf("invalid completion: %v", completed)
		}
		if r := request(t, server, http.MethodPost, endpoint, map[string]any{"result": "passed"}, executor); r.Code < 400 {
			t.Fatal("duplicate completion accepted")
		}
	}
	if got := getJSON(t, server, path, owner); !reflect.DeepEqual(original, got) {
		t.Fatal("completion changed original")
	}
	patchJSON(t, server, path+"/steps", map[string]any{"steps": []map[string]any{{"action": "更新原始步骤", "expected_result": "更新预期"}}}, owner)
	if got := getJSON(t, server, copyPath, executor)["steps"].([]any); !reflect.DeepEqual(steps, got) {
		t.Fatal("source edit changed execution snapshot")
	}
	third := assign()["test_case"].(map[string]any)
	if third["status"] != "execution_pending" || third["id"] == copyCase["id"] {
		t.Fatal("cannot independently assign original again")
	}
	report := getJSON(t, server, "/api/v1/projects/1/report", owner)["report"].(map[string]any)
	assertNumber(t, report["pass_rate"], 50)
	sections := report["sections"].([]any)
	assertReportSection(t, sections, "test_result", "not_run", 1)
	assertReportSection(t, sections, "test_result", "passed", 1)
	assertReportSection(t, sections, "test_result", "failed", 1)
}
