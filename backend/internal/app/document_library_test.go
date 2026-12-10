package app_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestDocumentPersonalLibraryAndTemplates(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("document-library"), "", nil, nil).Routes()
	owner, peer := login(t, server, "alice", "alice123"), login(t, server, "bob", "bob123")
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	base := "/api/v1/projects/1/documents"
	postJSON(t, server, base+"/folders", map[string]string{"path": "shared/QA"}, owner)
	res := request(t, server, http.MethodPost, base+"/create", map[string]any{"kind": "spreadsheet", "name": "Sheet"}, owner)
	var doc struct{ Attachment domain.Attachment }
	if err := json.Unmarshal(res.Body.Bytes(), &doc); err != nil || res.Code != 201 {
		t.Fatal(res.Body.String())
	}
	cmd := func(kind, folder, token string, enable bool) int {
		return request(t, server, http.MethodPatch, fmt.Sprintf("%s/%d/library", base, doc.Attachment.ID), map[string]any{"kind": kind, "folder": folder, "enabled": enable}, token).Code
	}
	for _, kind := range []string{"pin", "favorite", "shortcut"} {
		if cmd(kind, "shared/QA", owner, true) != 200 || cmd(kind, "shared/QA", owner, true) != 200 {
			t.Fatal(kind)
		}
	}
	if marks := getJSON(t, server, base+"?library=1", owner)["marks"].([]any); len(marks) != 3 {
		t.Fatalf("duplicate or missing marks %v", marks)
	}
	if marks := getJSON(t, server, base+"?library=1", peer)["marks"]; marks != nil && len(marks.([]any)) != 0 {
		t.Fatal("another account can see private marks")
	}
	if response := request(t, server, http.MethodPatch, base, map[string]any{"folder": "shared/QA", "name": "归档"}, owner); response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	marks, err := data.DocumentMarks(1, doc.Attachment.UploadedBy)
	if err != nil {
		t.Fatal(err)
	}
	for _, mark := range marks {
		if mark.Kind == "shortcut" && mark.Folder != "shared/归档" {
			t.Fatal("shortcut failed to follow renamed folder", mark)
		}
	}
	if response := request(t, server, http.MethodDelete, base, map[string]any{"folder": "shared/归档"}, owner); response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	if marks, _ := data.DocumentMarks(1, doc.Attachment.UploadedBy); len(marks) != 2 {
		t.Fatal("removing shortcut folder affected another mark", marks)
	}
	postJSON(t, server, base+"/folders", map[string]string{"path": "shared/QA"}, owner)
	if cmd("move", "shared/QA", peer, true) != 404 || cmd("move", "bad", owner, true) != 400 || cmd("move", "shared/QA", owner, true) != 200 || cmd("shortcut", "shared/QA", owner, false) != 200 {
		t.Fatal("move or shortcut removal failed")
	}
	updated, _ := data.AttachmentByID(doc.Attachment.ID)
	if updated.DocumentPath != "shared/QA" || updated.StorageKey != doc.Attachment.StorageKey {
		t.Fatal("move changed file identity or failed")
	}
	blank := request(t, server, "GET", fmt.Sprintf("/api/v1/attachments/%d/download", doc.Attachment.ID), nil, owner)
	snapshot := editOfficePart(t, blank.Body.Bytes(), "xl/worksheets/sheet1.xml", "<sheetData/>", `<sheetData><row r="1"><c r="A1"><v>55</v></c></row></sheetData>`)
	save := func(token string) int {
		return multipartRequest(t, server, base+"/templates", "模板.xlsx", "application/octet-stream", string(snapshot), token).Code
	}
	if save(peer) != 403 || save(owner) != 201 {
		t.Fatal("template save policy or valid file rejected")
	}
	list := getJSON(t, server, base+"/templates", owner)["templates"].([]any)
	if len(list) != 1 || len(getJSON(t, server, base+"/templates", peer)["templates"].([]any)) != 0 {
		t.Fatal("template listing not private")
	}
	id := int64(list[0].(map[string]any)["id"].(float64))
	if res := request(t, server, "DELETE", base, map[string]any{"id": doc.Attachment.ID}, owner); res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	url := fmt.Sprintf("%s/templates/%d", base, id)
	blob := request(t, server, "GET", url, nil, owner)
	if !bytes.Equal(blob.Body.Bytes(), snapshot) || request(t, server, "GET", url, nil, peer).Code != 404 {
		t.Fatal("incorrect or unprotected snapshot after removal of source")
	}
	newFile := multipartRequest(t, server, base+"?folder=shared", "由模板创建.xlsx", "application/octet-stream", blob.Body.String(), owner)
	if newFile.Code != 201 {
		t.Fatal(newFile.Body.String())
	}
}
