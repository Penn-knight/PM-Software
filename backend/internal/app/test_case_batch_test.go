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

func TestCaseBatchImportAndMovePreserveStepsAndPermissions(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	member := login(t, server, "bob", "bob123")
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	file, _ := form.CreateFormFile("file", "画质.csv")
	csv := "模块,标题,测试步骤,预期结果\n" + strings.Repeat("Android画质,批量用例,操作,结果\n", 50)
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
	if len(imported.Cases) != 50 || len(imported.Steps) != 50 {
		t.Fatalf("incomplete batch: %+v", imported)
	}
	ids := make([]int64, 50)
	for i, item := range imported.Cases {
		ids[i] = item.ID
		if item.ImportFeature != "画质" || item.ImportModule != "Android画质" || item.Status != "pending_review" || len(imported.Steps[i]) != 1 {
			t.Fatalf("missing review/steps: %+v", item)
		}
	}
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
