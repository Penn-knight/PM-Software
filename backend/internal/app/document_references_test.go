package app_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestDocumentReferencesTrackCurrentVersionsAndProjectPermissions(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	db := store.NewMemoryStore()
	server := app.New(db, auth.NewTokenService("document-references"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	newFile := func(name, kind string) domain.Attachment {
		r := request(t, server, http.MethodPost, "/api/v1/projects/1/documents/create", map[string]any{"name": name, "kind": kind}, owner)
		var data struct{ Attachment domain.Attachment }
		if r.Code != 201 || json.Unmarshal(r.Body.Bytes(), &data) != nil {
			t.Fatal(r.Code, r.Body.String())
		}
		return data.Attachment
	}
	source := newFile("需求", "document")
	target := newFile("计划", "document")
	sheet := newFile("清单", "spreadsheet")
	route := func(id int64) string { return fmt.Sprintf("/api/v1/projects/1/documents/%d", id) }
	save := func(file domain.Attachment, model any) {
		url := route(file.ID) + "/editor"
		revision := getJSON(t, server, url, owner)["revision"]
		blank := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", file.ID), nil, owner)
		r := request(t, server, http.MethodPut, url, map[string]any{"revision": revision, "content": model, "file_base64": blank.Body.Bytes()}, owner)
		if r.Code != 200 {
			t.Fatal("save", r.Code, r.Body.String())
		}
	}
	cloud := fmt.Sprintf(`<span data-word-team='{"type":"云文档","projectID":1,"id":%d,"title":"计划"}'>计划</span>`, target.ID)
	save(source, map[string]any{"html": cloud + cloud + fmt.Sprintf(`<a href="/?documentProject=1&amp;document=%d">自身</a>`, source.ID)})
	cellLink := func(url string) any { return map[string]any{"l": map[string]any{"Target": url}} }
	save(sheet, map[string]any{"sheets": map[string]any{"s1": map[string]any{"cells": map[string]any{
		"A1": cellLink(fmt.Sprintf("/?documentProject=1&document=%d", target.ID)),
		"A2": cellLink(fmt.Sprintf("https://external.test/?documentProject=1&document=%d", source.ID)),
		"A3": cellLink(fmt.Sprintf("/?documentProject=2&document=%d", source.ID)),
	}}}})
	read := func(id int64) store.DocumentReferenceList {
		r := request(t, server, http.MethodGet, route(id)+"/references", nil, owner)
		var list store.DocumentReferenceList
		if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &list) != nil {
			t.Fatal("references", r.Code, r.Body.String())
		}
		if list.Outgoing == nil || list.References == nil {
			t.Fatal("missing list", r.Body.String())
		}
		return list
	}
	if got := read(target.ID); len(got.References) != 2 || got.References[0].ID != source.ID || got.References[1].FileName != sheet.FileName || len(got.Outgoing) != 0 {
		t.Fatal(got)
	}
	if got := read(source.ID); len(got.References) != 0 || len(got.Outgoing) != 1 || got.Outgoing[0].FileName != target.FileName {
		t.Fatal(got)
	}
	if _, err := db.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	if r := request(t, server, "GET", route(target.ID)+"/references", nil, outsider); r.Code != 404 {
		t.Fatal(r.Code)
	}
	grantDocumentReader(t, server, route(source.ID), owner, 3)
	visible := func(id int64, key string) []any {
		t.Helper()
		return getJSON(t, server, route(id)+"/references", outsider)[key].([]any)
	}
	if refs := visible(source.ID, "outgoing"); len(refs) != 0 {
		t.Fatalf("private target in outgoing links: %v", refs)
	}
	grantDocumentReader(t, server, route(target.ID), owner, 3)
	if refs := visible(target.ID, "references"); len(refs) != 1 || refs[0].(map[string]any)["id"] != float64(source.ID) {
		t.Fatalf("private source in incoming links: %v", refs)
	}
	save(source, map[string]any{"html": "<p>移除引用</p>"})
	if got := read(target.ID); len(got.References) != 1 || got.References[0].ID != sheet.ID {
		t.Fatal("obsolete version leaked", got)
	}
	save(sheet, map[string]any{"sheets": map[string]any{}})
	if got := read(target.ID); len(got.References) != 0 {
		t.Fatal(got)
	}
	if got := request(t, server, http.MethodGet, route(999999)+"/references", nil, owner); got.Code != 404 {
		t.Fatal(got.Code)
	}
}
