package app_test

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
)

func importPendingCases(t *testing.T, server http.Handler, owner string, count int) []int64 {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	file, _ := form.CreateFormFile("file", "画质.csv")
	csv := "模块,标题,测试步骤,预期结果\n" + strings.Repeat("Android画质,批量用例,操作,结果\n", count)
	file.Write([]byte(csv))
	form.WriteField("submit_review", "true")
	form.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/projects/1/test-cases/import.csv", &body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+owner)
	response := httptest.NewRecorder()
	server.ServeHTTP(response, req)
	if response.Code != http.StatusCreated {
		t.Fatalf("import: %d %s", response.Code, response.Body.String())
	}
	var imported struct {
		Cases []struct {
			ID            int64  `json:"id"`
			Status        string `json:"status"`
			ImportFeature string `json:"import_feature"`
			ImportModule  string `json:"import_module"`
		} `json:"test_cases"`
		Steps [][]map[string]any `json:"steps"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &imported); err != nil {
		t.Fatal(err)
	}
	if len(imported.Cases) != count || len(imported.Steps) != count {
		t.Fatalf("incomplete batch: %+v", imported)
	}
	ids := make([]int64, count)
	for i, item := range imported.Cases {
		ids[i] = item.ID
		if item.ImportFeature != "画质" || item.ImportModule != "Android画质" || item.Status != "pending_review" || len(imported.Steps[i]) != 1 {
			t.Fatalf("missing review/steps: %+v", item)
		}
	}
	return ids
}

func TestCaseBatchAssignmentAllOrNothing(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	const base = "/api/v1/projects/1/test-cases"
	ids := importPendingCases(t, server, owner, 165)
	pending, ids := ids[164], ids[:164]
	postJSON(t, server, base+"/move", map[string]any{"ids": ids, "destination": "in_library"}, owner)
	total := func() int { return len(getJSON(t, server, base, owner)["test_cases"].([]any)) }
	before := total()
	for _, tc := range []struct {
		ids      []int64
		assignee int
		token    string
		status   int
	}{
		{nil, 2, owner, 400},
		{ids, 0, owner, 400},
		{[]int64{ids[0], ids[0]}, 2, owner, 400},
		{[]int64{ids[0], pending}, 2, owner, 400},
		{[]int64{ids[0], 999999}, 2, owner, 400},
		{ids, 999999, owner, 403},
		{ids, 2, outsider, 403},
	} {
		r := request(t, server, http.MethodPost, base+"/assign", map[string]any{"ids": tc.ids, "assignee_id": tc.assignee}, tc.token)
		if r.Code != tc.status || total() != before {
			t.Fatalf("expected %d with no copies, got %d: %.200s", tc.status, r.Code, r.Body.String())
		}
	}
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, owner)
	ids[0], ids[163] = ids[163], ids[0]
	result := postJSON(t, server, base+"/assign", map[string]any{"ids": ids, "assignee_id": 3}, owner)
	cases, steps := result["test_cases"].([]any), result["steps"].([]any)
	if len(cases) != len(ids) || len(steps) != len(ids) || total() != before+len(ids) {
		t.Fatal("incomplete assignment")
	}
	for i, sourceID := range ids {
		item := cases[i].(map[string]any)
		group := steps[i].([]any)
		if item["source_case_id"] != float64(sourceID) || item["id"] == float64(sourceID) || item["assignee_id"] != float64(3) || item["assigned_by"] != float64(2) || item["status"] != "execution_pending" || len(group) != 1 {
			t.Fatalf("invalid assignment %d: %v %v", i, item, group)
		}
		step := group[0].(map[string]any)
		if step["test_case_id"] != item["id"] || step["action"] != "操作" || step["expected_result"] != "结果" {
			t.Fatalf("invalid step copy: %v", step)
		}
	}
	copyID := cases[0].(map[string]any)["id"]
	r := request(t, server, http.MethodPost, base+"/assign", map[string]any{"ids": []any{ids[0], copyID}, "assignee_id": 3}, owner)
	if r.Code != 400 || total() != before+len(ids) {
		t.Fatal("execution copy accepted as a source")
	}
	again := postJSON(t, server, base+"/assign", map[string]any{"ids": ids[:1], "assignee_id": 3}, owner)["test_cases"].([]any)
	if again[0].(map[string]any)["id"] == copyID || total() != before+len(ids)+1 {
		t.Fatal("intentional reassignment must create a fresh snapshot")
	}
}

func TestCaseBatchCompletion(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	member := login(t, server, "bob", "bob123")
	const base = "/api/v1/projects/1/test-cases"
	ids := importPendingCases(t, server, owner, 164)
	postJSON(t, server, base+"/move", map[string]any{"ids": ids, "destination": "in_library"}, owner)
	copies := postJSON(t, server, base+"/assign", map[string]any{"ids": ids, "assignee_id": 2}, owner)["test_cases"].([]any)
	inputs := make([]map[string]any, len(ids))
	for i := range copies {
		inputs[i] = map[string]any{"id": copies[len(ids)-1-i].(map[string]any)["id"], "result": []string{"passed", "failed"}[i%2]}
	}
	url := base + "/complete"
	if r := request(t, server, http.MethodPost, url, map[string]any{"items": inputs, "actual_result": strings.Repeat("验", 21846)}, owner); r.Code != 400 {
		t.Fatalf("oversize execution result: %d", r.Code)
	}
	for _, invalid := range [][]map[string]any{
		nil, {inputs[0], inputs[0]}, {inputs[0], {"id": 0, "result": "failed"}}, {inputs[0], {"id": inputs[1]["id"], "result": "skip"}},
	} {
		if r := request(t, server, http.MethodPost, url, map[string]any{"items": invalid}, owner); r.Code != 400 {
			t.Fatalf("invalid batch: %d", r.Code)
		}
	}
	payload := map[string]any{"items": inputs, "actual_result": "  实际结果 '一'\n二  "}
	if r := request(t, server, http.MethodPost, url, payload, member); r.Code != 403 {
		t.Fatalf("outsider: %d", r.Code)
	}
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, owner)
	if got := postJSON(t, server, url, payload, member)["completed"].([]any); len(got) != 0 {
		t.Fatal("another assignee's copies returned")
	}
	admin := login(t, server, "admin", "admin123")
	other := postJSON(t, server, "/api/v1/projects", map[string]string{"name": "隔离项目", "code": "COMPLETEISO"}, admin)["project"].(map[string]any)
	otherBase := "/api/v1/projects/" + itoa(int(other["id"].(float64)))
	postJSON(t, server, otherBase+"/members", map[string]any{"user_id": 2, "role": "tester"}, admin)
	if got := postJSON(t, server, otherBase+"/test-cases/complete", payload, owner)["completed"].([]any); len(got) != 0 {
		t.Fatal("cross-project completion accepted")
	}
	payload["items"] = append(inputs, map[string]any{"id": ids[0], "result": "passed"}, map[string]any{"id": 999999, "result": "passed"})
	for attempt := 0; attempt < 2; attempt++ {
		result := postJSON(t, server, url, payload, owner)
		completed := result["completed"].([]any)
		if len(completed) != len(ids) || result["actual_result"] != "实际结果 '一'\n二" {
			t.Fatalf("attempt %d: got %d completions", attempt, len(completed))
		}
		for i, entry := range completed {
			item := entry.(map[string]any)
			if item["id"] != inputs[i]["id"] || item["completed_at"] == nil {
				t.Fatalf("wrong order or timestamp: %v", item)
			}
		}
	}
	payload["actual_result"] = "不能覆盖"
	if got := postJSON(t, server, url, payload, owner)["completed"].([]any); len(got) != 0 {
		t.Fatal("conflicting retry accepted")
	}
	logged := make(map[any]int)
	for _, row := range getJSON(t, server, "/api/v1/projects/1/activity-logs", owner)["activity_logs"].([]any) {
		log := row.(map[string]any)
		if log["action"] == "execution_completed" && log["target_type"] == "test_case" {
			logged[log["target_id"]]++
		}
	}
	for _, input := range inputs {
		if logged[input["id"]] != 1 {
			t.Fatalf("case %v must be logged exactly once", input["id"])
		}
	}
	for _, input := range inputs[:2] {
		path := "/api/v1/test-cases/" + itoa(int(input["id"].(float64)))
		got := getJSON(t, server, path, owner)
		item := got["test_case"].(map[string]any)
		if item["execution_result"] != input["result"] || item["actual_result"] != "实际结果 '一'\n二" || item["status"] != "execution_completed" || len(got["steps"].([]any)) != 1 {
			t.Fatalf("invalid copy: %v", item)
		}
	}
}

func TestCaseBatchImportAndMovePreserveStepsAndPermissions(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	member := login(t, server, "bob", "bob123")
	ids := importPendingCases(t, server, owner, 50)
	path := "/api/v1/projects/1/test-cases/move"
	payload := map[string]any{"ids": ids, "destination": "in_library"}
	if r := request(t, server, http.MethodPost, path, payload, member); r.Code != http.StatusForbidden {
		t.Fatalf("member move: %d %s", r.Code, r.Body.String())
	}
	// A bad ID must not move the other selected cases.
	if r := request(t, server, http.MethodPost, path, map[string]any{"ids": []int64{ids[0], 999999}, "destination": "in_library"}, owner); r.Code < 400 {
		t.Fatal("invalid batch accepted")
	}
	detail := "/api/v1/test-cases/" + itoa(int(ids[0]))
	if getJSON(t, server, detail, owner)["test_case"].(map[string]any)["status"] != "pending_review" {
		t.Fatal("partial move")
	}
	for attempt := 0; attempt < 2; attempt++ {
		result := postJSON(t, server, path, payload, owner)["test_cases"].([]any)
		if len(result) != 50 {
			t.Fatal("incomplete move")
		}
		for _, item := range result {
			if item.(map[string]any)["status"] != "in_library" {
				t.Fatal("wrong destination")
			}
		}
	}
	if len(getJSON(t, server, detail, owner)["steps"].([]any)) != 1 {
		t.Fatal("steps lost")
	}
	for _, payload := range []map[string]any{
		{"ids": []int64{}, "destination": "in_library"}, {"ids": []int64{ids[0], ids[0]}, "destination": "in_library"},
		{"ids": ids, "destination": "execution_completed"}, {"ids": ids, "destination": "rejected"},
	} {
		if r := request(t, server, http.MethodPost, path, payload, owner); r.Code < 400 {
			t.Fatalf("invalid move accepted: %v", payload)
		}
	}
	// Valid project manager still cannot move records from a different project.
	admin := login(t, server, "admin", "admin123")
	project := postJSON(t, server, "/api/v1/projects", map[string]string{"name": "隔离项目", "code": "BATCHISO"}, admin)["project"].(map[string]any)
	otherPath := "/api/v1/projects/" + itoa(int(project["id"].(float64))) + "/test-cases/move"
	if r := request(t, server, http.MethodPost, otherPath, payload, admin); r.Code < 400 {
		t.Fatal("cross project move accepted")
	}
}
