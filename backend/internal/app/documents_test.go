package app_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	storepkg "project-management-system/backend/internal/store"
)

func TestDocumentUploadListDownload(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := storepkg.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("document-test"), "", nil, nil).Routes()
	token := login(t, server, "alice", "alice123")
	postJSON(t, server, "/api/v1/projects/1/documents/folders", map[string]string{"path": "project/QA"}, token)
	upload := func(path, credential string) *httptest.ResponseRecorder {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		part, _ := writer.CreateFormFile("file", "notes.txt")
		_, _ = part.Write([]byte("persisted document content"))
		_ = writer.Close()
		req := httptest.NewRequest(http.MethodPost, path, &body)
		req.Header.Set("Content-Type", writer.FormDataContentType())
		if credential != "" {
			req.Header.Set("Authorization", "Bearer "+credential)
		}
		response := httptest.NewRecorder()
		server.ServeHTTP(response, req)
		return response
	}
	if response := upload("/api/v1/projects/1/documents", ""); response.Code != http.StatusUnauthorized {
		t.Fatalf("unauth %d", response.Code)
	}
	response := upload("/api/v1/projects/1/documents?folder=project%2FQA", token)
	if response.Code != http.StatusCreated {
		t.Fatalf("upload %d %s", response.Code, response.Body.String())
	}
	var result struct {
		Attachment domain.Attachment `json:"attachment"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Attachment.DocumentPath != "project/QA" {
		t.Fatalf("folder %q", result.Attachment.DocumentPath)
	}
	// A new application instance still reads metadata and file bytes from the store.
	server = app.New(data, auth.NewTokenService("document-test"), "", nil, nil).Routes()
	list := getJSON(t, server, "/api/v1/projects/1/documents", token)
	if len(list["documents"].([]any)) != 1 {
		t.Fatalf("list %v", list)
	}
	downloaded := request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", result.Attachment.ID), nil, token)
	if downloaded.Code != 200 || downloaded.Body.String() != "persisted document content" {
		t.Fatalf("download %d %s", downloaded.Code, downloaded.Body.String())
	}
	var updateBody bytes.Buffer
	updateWriter := multipart.NewWriter(&updateBody)
	updatePart, _ := updateWriter.CreateFormFile("file", "edited.txt")
	_, _ = updatePart.Write([]byte("edited original file"))
	_ = updateWriter.Close()
	updateReq := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/projects/1/documents?replace_id=%d", result.Attachment.ID), &updateBody)
	updateReq.Header.Set("Authorization", "Bearer "+token)
	updateReq.Header.Set("Content-Type", updateWriter.FormDataContentType())
	updated := httptest.NewRecorder()
	server.ServeHTTP(updated, updateReq)
	if updated.Code != 200 {
		t.Fatalf("update %d %s", updated.Code, updated.Body.String())
	}
	replaced, _ := data.AttachmentByID(result.Attachment.ID)
	if replaced.FileName != "notes.txt" || replaced.DocumentPath != "project/QA" || replaced.UploadedBy != result.Attachment.UploadedBy {
		t.Fatalf("metadata changed: %#v", replaced)
	}
	downloaded = request(t, server, http.MethodGet, fmt.Sprintf("/api/v1/attachments/%d/download", result.Attachment.ID), nil, token)
	if downloaded.Code != 200 || downloaded.Body.String() != "edited original file" {
		t.Fatalf("updated bytes missing: %s", downloaded.Body.String())
	}
	if len(data.ListProjectAttachments(1, "document")) != 1 {
		t.Fatal("replacement created duplicate")
	}
	if err := data.ReplaceDocument(1, replaced.ID, result.Attachment.StorageKey, storepkg.CreateAttachmentInput{StorageKey: "stale"}, domain.User{ID: replaced.UploadedBy}); err == nil {
		t.Fatal("stale update accepted")
	}
	if bad := upload("/api/v1/projects/1/documents?replace_id=99999", token); bad.Code != 404 {
		t.Fatalf("unknown replacement %d", bad.Code)
	}
	renamed := request(t, server, http.MethodPatch, "/api/v1/projects/1/documents", map[string]any{"id": result.Attachment.ID, "name": "renamed.txt"}, token)
	if renamed.Code != 200 {
		t.Fatalf("rename %d %s", renamed.Code, renamed.Body.String())
	}
	moved := request(t, server, http.MethodPatch, "/api/v1/projects/1/documents", map[string]any{"folder": "project/QA", "name": "QA2"}, token)
	if moved.Code != 200 {
		t.Fatalf("folder rename %d %s", moved.Code, moved.Body.String())
	}
	item, _ := data.AttachmentByID(result.Attachment.ID)
	if item.FileName != "renamed.txt" || item.DocumentPath != "project/QA2" {
		t.Fatalf("updated %#v", item)
	}
	deleted := request(t, server, http.MethodDelete, "/api/v1/projects/1/documents", map[string]any{"folder": "project/QA2"}, token)
	if deleted.Code != 200 {
		t.Fatalf("delete %d %s", deleted.Code, deleted.Body.String())
	}
	if _, ok := data.AttachmentByID(result.Attachment.ID); ok {
		t.Fatal("deleted document still visible")
	}
	if bad := upload("/api/v1/projects/1/documents?folder=invalid", token); bad.Code != 400 {
		t.Fatalf("invalid folder %d", bad.Code)
	}
	if missing := upload("/api/v1/projects/999/documents", token); missing.Code != 404 {
		t.Fatalf("missing project %d", missing.Code)
	}
}

func TestUserIDCannotAuthenticateAnotherUsername(t *testing.T) {
	tokens := auth.NewTokenService("identity-test")
	server := app.New(storepkg.NewMemoryStore(), tokens, "", nil, nil).Routes()
	token, err := tokens.Sign(auth.Claims{UserID: 1, Username: "superadmin", CompanyRole: "super_admin"})
	if err != nil {
		t.Fatal(err)
	}
	response := request(t, server, http.MethodGet, "/api/v1/projects/1/documents", nil, token)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("mismatched identity accepted: %d", response.Code)
	}
}
