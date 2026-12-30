package app_test

import (
	"encoding/json"
	"net/http"
	"project-management-system/backend/internal/app"
	"strings"
	"testing"
)

func TestBugCSVImportExportRoundTrip(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	csv := "\ufeff缺陷名称,描述,类型,严重程度,优先级,是否必现,平台\r\n\"=中文缺陷,含逗号\",\"第一行\n第二行\",功能,一般,中,是,iOS;PC\r\n,缺少名称,功能,一般,中,否,PC\r\n"
	response := multipartRequest(t, server, "/api/v1/projects/1/bugs/import.csv", "bugs.csv", "text/csv", csv, token)
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	var result struct {
		Imported int `json:"imported_count"`
		Failed   int `json:"failed_count"`
		Bugs     []struct {
			ID          int64  `json:"id"`
			Title       string `json:"title"`
			Description string `json:"description"`
			Status      string `json:"status"`
		} `json:"bugs"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Imported != 1 || result.Failed != 1 || result.Bugs[0].Status != "new" || result.Bugs[0].Description != "第一行\n第二行" {
		t.Fatalf("result: %+v", result)
	}
	exported := request(t, server, http.MethodGet, "/api/v1/projects/1/bugs/export.csv?format=full&ids="+itoa(int(result.Bugs[0].ID)), nil, token)
	if exported.Code != 200 {
		t.Fatal(exported.Body.String())
	}
	records := readCSVRecords(t, exported)
	if len(records) != 2 || records[1][0] != "'=中文缺陷,含逗号" {
		t.Fatalf("export: %v", records)
	}
	imported := multipartRequest(t, server, "/api/v1/projects/1/bugs/import.csv", "export.csv", "text/csv", exported.Body.String(), token)
	if imported.Code != 200 {
		t.Fatal(imported.Body.String())
	}
	if err := json.Unmarshal(imported.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Imported != 1 || result.Bugs[0].Title != "=中文缺陷,含逗号" {
		t.Fatal(imported.Body.String())
	}
	template := request(t, server, http.MethodGet, "/api/v1/projects/1/bugs/export.csv?format=full&template=1", nil, token)
	if len(readCSVRecords(t, template)) != 1 {
		t.Fatal("template should contain headers only")
	}
}

func TestBugCSVSeverityLabels(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	csv := "缺陷名称,严重程度\n新版缺陷,致命\n历史缺陷,阻塞\n"
	response := multipartRequest(t, server, "/api/v1/projects/1/bugs/import.csv", "bugs.csv", "text/csv", csv, token)
	if response.Code != http.StatusOK || strings.Count(response.Body.String(), `"severity":"blocker"`) != 2 {
		t.Fatalf("expected both labels to import as blocker: %d %s", response.Code, response.Body.String())
	}
}

func TestBugCSVImportValidationAndPermissions(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	for _, text := range []string{"Other\nx\n", "缺陷名称,缺陷名称\nx,x\n", "缺陷名称\n\"unclosed", "缺陷名称\n" + strings.Repeat("x\n", 1001), string([]byte{0xff, 0xfe})} {
		resp := multipartRequest(t, server, "/api/v1/projects/1/bugs/import.csv", "a.csv", "text/csv", text, token)
		if resp.Code != 400 {
			t.Fatal(resp.Code, resp.Body.String())
		}
	}
	denied := multipartRequest(t, server, "/api/v1/projects/1/bugs/import.csv", "a.csv", "text/csv", "缺陷名称\nx\n", outsider)
	if denied.Code != 403 {
		t.Fatal(denied.Code, denied.Body.String())
	}
	invalid := multipartRequest(t, server, "/api/v1/projects/1/bugs/import.csv", "a.csv", "text/csv", "缺陷名称,负责人ID\nx,999999\n", token)
	if invalid.Code != 200 || !strings.Contains(invalid.Body.String(), `"imported_count":0`) {
		t.Fatal(invalid.Body.String())
	}
}
