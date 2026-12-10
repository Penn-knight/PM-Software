package app_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestSheetVersionSummaryPersistsOnTheRevisionThatWasEdited(t *testing.T) {
	checkSheetRevisionSummary(t, store.NewMemoryStore())
}

func TestSheetVersionSummaryMySQL(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_SHEET_VERSION_TEST_DSN")
	if dsn == "" {
		t.Skip("requires a freshly migrated disposable MySQL database with demo fixtures")
	}
	data, err := store.NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	checkSheetRevisionSummary(t, data)
}

func checkSheetRevisionSummary(t *testing.T, db store.Store) {
	t.Helper()
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.New(db, auth.NewTokenService("sheet-version-summaries"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	item := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": "排期", "kind": "spreadsheet"}, owner)["attachment"].(map[string]any)
	id := int(item["id"].(float64))
	base := fmt.Sprintf("/api/v1/projects/1/documents/%d", id)
	file := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, owner).Body.Bytes()
	revision := getJSON(t, server, base+"/editor", owner)["revision"]
	save := func(actor string, model string, imported any) {
		t.Helper()
		res := request(t, server, http.MethodPut, base+"/editor", map[string]any{"revision": revision, "content": json.RawMessage(model), "file_base64": file, "imported_sheets": imported}, actor)
		var body struct{ Revision string }
		if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &body) != nil {
			t.Fatalf("save: %d %s", res.Code, res.Body.String())
		}
		revision = body.Revision
	}
	read := func() map[string]any { return getJSON(t, server, base+"/versions", owner) }
	first := `{"order":["a","b","c"],"sheets":{"a":{"name":"总览","cells":{}},"b":{"name":"设计","cells":{"A1":{"v":"示例","t":"s"}}},"c":{"name":"旧表","cells":{}}}}`
	second := `{"order":["b","d","a"],"sheets":{"a":{"name":"总览","cells":{"B1":{"v":2,"t":"n"}}},"b":{"name":"研发","cells":{"A1":{"t":"s","v":"示例"}}},"d":{"name":"检查","cells":{}}}}`
	save(owner, first, []map[string]any{{"id": "a", "name": "总览", "edited": true}, {"id": "b", "name": "设计"}, {"id": "c", "name": "旧表"}})
	history := read()
	initial := history["changes"].([]any)
	if len(initial) != 1 || initial[0].(map[string]any)["sheet"] != "总览" || history["change_author_id"] != item["uploaded_by"] {
		t.Fatal(history)
	}
	if prior := history["versions"].([]any)[0].(map[string]any); prior["changes"] != nil {
		t.Fatal(prior)
	}
	collaborator := login(t, server, "bob", "bob123")
	if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	if granted := request(t, server, http.MethodPatch, base+"/collaborators", map[string]any{"user_id": 3, "role": "editor"}, owner); granted.Code != 200 {
		t.Fatal(granted.Body.String())
	}
	save(collaborator, second, nil)
	history = read()
	now := history["changes"].([]any)
	summaries := map[string]string{}
	for _, row := range now {
		v := row.(map[string]any)
		if v["sheet"] == "研发" && v["sheet_id"] != "b" {
			t.Fatalf("renamed sheet lost its identity: %v", v)
		}
		summaries[v["sheet"].(string)] = v["text"].(string)
	}
	if len(summaries) != 4 || summaries["研发"] != "从「设计」重命名为「研发」，移动至第 1 位" || summaries["总览"] != "移动至第 3 位，编辑工作表内容或设置" || summaries["检查"] != "新建工作表" || summaries["旧表"] != "删除工作表" {
		t.Fatal(summaries)
	}
	archived := history["versions"].([]any)[0].(map[string]any)
	if len(archived["changes"].([]any)) != 1 || archived["change_author_id"] != item["uploaded_by"] || archived["archived_by"] != float64(3) || history["change_author_id"] != float64(3) {
		t.Fatal(archived)
	}
	save(owner, second, nil)
	if changes := read()["changes"]; changes == nil || len(changes.([]any)) != 0 {
		t.Fatalf("unchanged summary: %v", changes)
	}
}

func TestSheetNamedVersionAndReport(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("sheet-file-actions"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	reader := login(t, server, "bob", "bob123")
	_, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver})
	if err != nil {
		t.Fatal(err)
	}
	file := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": "排期", "kind": "spreadsheet"}, owner)["attachment"].(map[string]any)
	base := fmt.Sprintf("/api/v1/projects/1/documents/%d", int(file["id"].(float64)))
	revision := getJSON(t, server, base+"/editor", owner)["revision"]
	name := map[string]any{"revision": revision, "label": "排期评审"}
	check := func(method, url, token string, body any, status int) {
		t.Helper()
		r := request(t, server, method, url, body, token)
		if r.Code != status {
			t.Fatalf("%s %s: %d %s", method, url, r.Code, r.Body.String())
		}
	}
	nextName := func(want int) {
		t.Helper()
		result := getJSON(t, server, base+"/versions/next-name", owner)
		if result["number"] != float64(want) {
			t.Fatalf("next named version = %v, want %d", result["number"], want)
		}
	}
	nextName(1)
	check(http.MethodPatch, base+"/collaborators", owner, map[string]any{"user_id": 3, "role": "reader"}, 200)
	check(http.MethodPost, base+"/versions", reader, name, 403)
	check(http.MethodPost, base+"/versions", owner, name, 201)
	check(http.MethodPost, base+"/versions", owner, map[string]string{"revision": "stale", "label": "过期"}, 409)
	nextName(2)
	rows := getJSON(t, server, base+"/versions", reader)["versions"].([]any)
	if len(rows) != 1 || rows[0].(map[string]any)["label"] != "排期评审" {
		t.Fatal(rows)
	}
	check(http.MethodGet, base+"/versions/1/download", reader, nil, 200)
	check(http.MethodPost, base+"/versions", owner, name, 201)
	nextName(3)
	check(http.MethodPost, base+"/report", "", map[string]string{"reason": "违规内容"}, 401)
	check(http.MethodPost, base+"/report", reader, map[string]string{"reason": "请审核"}, 201)
	notices := getJSON(t, server, "/api/v1/notifications", owner)["notifications"].([]any)
	if len(notices) != 1 || notices[0].(map[string]any)["title"] != "文档举报" {
		t.Fatal(notices)
	}
}
