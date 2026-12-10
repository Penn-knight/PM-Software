package app_test

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestSheetVisitsRespectAccountPrivacyAndCapabilities(t *testing.T) {
	checkSheetVisitsRespectAccountPrivacy(t, store.NewMemoryStore())
}

func TestSheetVisitsMySQLRespectAccountPrivacyAndCapabilities(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_SHEET_INFO_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable MySQL database with demo fixtures")
	}
	data, err := store.NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	checkSheetVisitsRespectAccountPrivacy(t, data)
}

func checkSheetVisitsRespectAccountPrivacy(t *testing.T, data store.Store) {
	t.Helper()
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.New(data, auth.NewTokenService("sheet-info-test"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	reader := login(t, server, "bob", "bob123")
	file := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": "资料", "kind": "spreadsheet"}, owner)["attachment"].(map[string]any)
	base := fmt.Sprintf("/api/v1/projects/1/documents/%.0f", file["id"])
	if r := request(t, server, "GET", base+"/info", nil, reader); r.Code != 404 {
		t.Fatal(r.Code)
	}
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	grantDocumentReader(t, server, base, owner, 3)
	api := func(method, path, token string, input any) map[string]any {
		t.Helper()
		r := request(t, server, method, path, input, token)
		var body map[string]any
		if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &body) != nil {
			t.Fatalf("%s %s: %d %s", method, path, r.Code, r.Body.String())
		}
		return body
	}
	oldRole := "reader"
	legacy, err := data.DocumentShareLink(1, int64(file["id"].(float64)), &oldRole)
	if err != nil {
		t.Fatal(err)
	}
	visit := func(path, token string, open int) {
		t.Helper()
		api("POST", path+"/visits", token, map[string]string{"open_id": fmt.Sprintf("00000000-0000-4000-a000-%012d", open), "visitor": "01230000-0000-4000-a000-987654321012"})
	}
	checkStats := func(people, hits int) {
		t.Helper()
		body := api("GET", base+"/info", owner, nil)
		stats := body["visits"].(map[string]any)
		if stats["people"] != float64(people) || stats["new_people"] != float64(people) || stats["visits"] != float64(hits) || stats["today_visits"] != float64(hits) {
			t.Fatal(body)
		}
	}
	visit(base, reader, 1)
	visit(base, reader, 1)
	visit(base, reader, 2)
	checkStats(1, 2)
	presence := map[string]string{"open_id": "00000000-0000-4000-a000-000000000009"}
	api("PUT", base+"/visitors", reader, presence)
	if rows := api("GET", base+"/visitors", owner, nil)["visitors"].([]any); len(rows) != 1 {
		t.Fatal(rows)
	}
	api("PATCH", base+"/visit-privacy", reader, map[string]bool{"show_avatar": false})
	if rows := api("GET", base+"/visitors", owner, nil)["visitors"].([]any); len(rows) != 0 {
		t.Fatal(rows)
	}
	api("PATCH", base+"/visit-privacy", reader, map[string]bool{"record_visits": false})
	api("PATCH", base+"/visit-privacy", reader, map[string]bool{"show_avatar": true})
	api("PUT", base+"/visitors", reader, presence)
	if rows := api("GET", base+"/visitors", owner, nil)["visitors"].([]any); len(rows) != 1 {
		t.Fatal(rows)
	}
	api("DELETE", base+"/visitors", reader, presence)
	if rows := api("GET", base+"/visitors", owner, nil)["visitors"].([]any); len(rows) != 0 {
		t.Fatal(rows)
	}
	visit(base, reader, 3)
	checkStats(1, 2)
	api("PATCH", base+"/visit-privacy", owner, map[string]bool{"record_visits": false})
	visit(base, owner, 4)
	checkStats(1, 2)
	api("PATCH", base+"/visit-privacy", owner, map[string]bool{"record_visits": true})
	visit(base, owner, 5)
	visit(base, owner, 6)
	checkStats(2, 4)
	for _, legacyAction := range []struct{ method, path string }{{"GET", "info"}, {"GET", "visitors"}, {"PATCH", "visit-privacy"}, {"POST", "visits"}} {
		if r := request(t, server, legacyAction.method, "/api/v1/shared-sheets/"+legacyAction.path, nil, legacy.Token); r.Code != 401 {
			t.Fatalf("anonymous sheet %s: %d", legacyAction.path, r.Code)
		}
	}
	checkStats(2, 4)
}
