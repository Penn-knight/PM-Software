package app_test

import (
	"fmt"
	"html"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestDocumentReadReceiptTwoAccounts(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	db := store.NewMemoryStore()
	server := app.New(db, auth.NewTokenService("read-receipt-test"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	reader := login(t, server, "bob", "bob123")
	file := postJSON(t, server, "/api/v1/projects/1/documents/create", map[string]string{"name": "评审", "kind": "document"}, owner)["attachment"].(map[string]any)
	id := int(file["id"].(float64))
	base := fmt.Sprintf("/api/v1/projects/1/documents/%d", id)
	receipt := base + "/read-receipts/plan"
	blob := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, owner)
	save := func(markup string) {
		t.Helper()
		revision := getJSON(t, server, base+"/editor", owner)["revision"]
		result := request(t, server, http.MethodPut, base+"/editor", map[string]any{"revision": revision, "file_base64": blob.Body.Bytes(), "content": map[string]any{"html": markup, "read_receipts": map[string]bool{"forged": true}}}, owner)
		if result.Code != 200 {
			t.Fatalf("save %d %s", result.Code, result.Body.String())
		}
	}
	save("<div data-word-team=\"" + html.EscapeString(`{"type":"信息收集","title":"标为已读","mode":"read","receiptID":"plan"}`) + "\"></div>")
	if res := request(t, server, http.MethodPut, receipt, nil, reader); res.Code != 404 {
		t.Fatalf("nonmember %d", res.Code)
	}
	if res := request(t, server, http.MethodPut, base+"/read-receipts/forged", nil, owner); res.Code != 404 {
		t.Fatalf("forged %d", res.Code)
	}
	if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	grantDocumentReader(t, server, base, owner, 3)
	for _, token := range []string{reader, reader, owner} {
		if res := request(t, server, http.MethodPut, receipt, map[string]any{"user_id": 999}, token); res.Code != 200 {
			t.Fatalf("mark %d %s", res.Code, res.Body.String())
		}
	}
	got := getJSON(t, server, receipt, reader)
	people := got["participants"].([]any)
	if got["mine"] != true || len(people) != 2 {
		t.Fatalf("expected two authenticated participants: %v", got)
	}
	for _, p := range people {
		person := p.(map[string]any)
		if person["id"] == float64(999) || person["name"] == "" {
			t.Fatal(person)
		}
	}
	save("<p>正文</p>")
	if res := request(t, server, http.MethodGet, receipt, nil, owner); res.Code != 404 {
		t.Fatalf("deleted card %d", res.Code)
	}
}
