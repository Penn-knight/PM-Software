package app_test

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestNativeDocumentEditorCreateSaveRestore(t *testing.T) {
	for _, tc := range []struct{ kind, ext, main, oldXML, newXML string }{
		{"document", "docx", "word/document.xml", "<w:p/>", "<w:p><w:r><w:t>会议笔记</w:t></w:r></w:p>"},
		{"spreadsheet", "xlsx", "xl/worksheets/sheet1.xml", "<sheetData/>", `<sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData>`},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			t.Setenv("UPLOAD_DIR", t.TempDir())
			data := store.NewMemoryStore()
			server := app.New(data, auth.NewTokenService("document-test"), "", nil, nil).Routes()
			owner := login(t, server, "alice", "alice123")
			other := login(t, server, "bob", "bob123")
			createPath := "/api/v1/projects/1/documents/create"
			for _, folder := range []string{"shared/迭代", "shared/迭代/一"} {
				if res := request(t, server, http.MethodPost, "/api/v1/projects/1/documents/folders", map[string]string{"path": folder}, owner); res.Code != 201 {
					t.Fatal(res.Body.String())
				}
			}
			input := map[string]any{"name": "项目计划." + strings.ToUpper(tc.ext), "kind": tc.kind, "folder": "shared/迭代/一"}
			created := request(t, server, http.MethodPost, createPath, input, owner)
			if created.Code != 201 {
				t.Fatalf("create: %d %s", created.Code, created.Body.String())
			}
			var result struct{ Attachment domain.Attachment }
			if err := json.Unmarshal(created.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			item := result.Attachment
			if item.DocumentPath != "shared/迭代/一" || item.FileName != "项目计划."+tc.ext {
				t.Fatalf("wrong metadata: %#v", item)
			}
			base := fmt.Sprintf("/api/v1/projects/1/documents/%d", item.ID)
			editor := base + "/editor"
			file := fmt.Sprintf("/api/v1/attachments/%d/download", item.ID)
			meta := getJSON(t, server, editor, owner)
			if meta["can_edit"] != true || meta["kind"] != tc.kind || meta["content"] != nil || meta["revision"] != item.StorageKey {
				t.Fatalf("open %v", meta)
			}

			if res := request(t, server, http.MethodGet, editor, nil, other); res.Code != 404 {
				t.Fatalf("nonmember read %d", res.Code)
			}
			if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
				t.Fatal(err)
			}
			if res := request(t, server, http.MethodPatch, base+"/collaborators", map[string]any{"role": "reader", "user_id": 3}, owner); res.Code != 200 {
				t.Fatal(res.Body.String())
			}
			if meta := getJSON(t, server, editor, other); meta["can_edit"] != false {
				t.Fatal("viewer can edit")
			}
			if res := request(t, server, http.MethodPost, createPath, map[string]string{"name": "根目录", "kind": tc.kind}, other); res.Code != 403 {
				t.Fatalf("observer create %d", res.Code)
			}
			if res := request(t, server, http.MethodPut, editor, nil, other); res.Code != 403 {
				t.Fatalf("observer save %d", res.Code)
			}

			blank := request(t, server, http.MethodGet, file, nil, owner)
			if blank.Code != 200 || int64(blank.Body.Len()) != item.FileSize {
				t.Fatal("incorrect blank file")
			}
			edited := editOfficePart(t, blank.Body.Bytes(), tc.main, tc.oldXML, tc.newXML)
			native := map[string]any{"sheetOrText": "Test ' & \\n 会议笔记\t"}
			save := func(revision string, office []byte) *httptest.ResponseRecorder {
				return request(t, server, http.MethodPut, editor, map[string]any{
					"revision": revision, "file_base64": office, "content": native,
				}, owner)
			}
			bad := save(item.StorageKey, []byte("wrong file"))
			if bad.Code != 400 {
				t.Fatalf("invalid Office accepted %d", bad.Code)
			}
			saved := save(item.StorageKey, edited)
			if saved.Code != 200 {
				t.Fatalf("save: %d %s", saved.Code, saved.Body.String())
			}
			next := getJSON(t, server, editor, owner)
			firstRevision := next["revision"].(string)
			poll := getJSON(t, server, editor+"?since_revision="+url.QueryEscape(firstRevision), other)
			if _, hasContent := poll["content"]; hasContent || poll["unchanged"] != true || poll["can_edit"] != false {
				t.Fatalf("unchanged poll returned content or incorrect permissions: %v", poll)
			}
			poll = getJSON(t, server, editor+"?since_revision="+url.QueryEscape(item.StorageKey), owner)
			if poll["revision"] != firstRevision || poll["content"] == nil {
				t.Fatalf("new revision missing after polling: %v", poll)
			}
			if firstRevision == item.StorageKey || next["content"].(map[string]any)["sheetOrText"] != native["sheetOrText"] {
				t.Fatalf("edited state %v", next)
			}
			if got := request(t, server, http.MethodGet, file, nil, owner); !bytes.Equal(got.Body.Bytes(), edited) {
				t.Fatal("download does not match saved Office file")
			}
			conflict := save(item.StorageKey, blank.Body.Bytes())
			if conflict.Code != 409 {
				t.Fatalf("stale save %d", conflict.Code)
			}

			// Restoring an imported/original version switches back to parsing the file,
			// while restoring an edited version also restores the matching native state.
			versions := getJSON(t, server, base+"/versions", owner)["versions"].([]any)
			if len(versions) != 1 {
				t.Fatalf("history after one save and stale retry %v", versions)
			}
			handle := func(idx int, rev string) string {
				versionID := int(versions[idx].(map[string]any)["id"].(float64))
				res := request(t, server, http.MethodPost, fmt.Sprintf("%s/versions/%d/restore", base, versionID), map[string]any{"revision": rev}, owner)
				if res.Code != 200 {
					t.Fatalf("restore %d %s", res.Code, res.Body.String())
				}
				var body struct{ Revision string }
				if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
					t.Fatal(err)
				}
				return body.Revision
			}
			originalRestored := handle(0, firstRevision)
			if originalRestored == item.StorageKey || getJSON(t, server, editor, owner)["content"] != nil ||
				!bytes.Equal(request(t, server, http.MethodGet, file, nil, owner).Body.Bytes(), blank.Body.Bytes()) {
				t.Fatal("original lost or old revision reused")
			}
			versions = getJSON(t, server, base+"/versions", owner)["versions"].([]any)
			editedRestored := handle(0, originalRestored)
			if editedRestored == firstRevision || getJSON(t, server, editor, owner)["content"].(map[string]any)["sheetOrText"] != native["sheetOrText"] ||
				!bytes.Equal(request(t, server, http.MethodGet, file, nil, owner).Body.Bytes(), edited) {
				t.Fatal("restored bytes and edit state are inconsistent")
			}
			ready := make(chan struct{})
			results := make(chan int, 2)
			for range 2 {
				go func() {
					<-ready
					results <- save(editedRestored, edited).Code
				}()
			}
			close(ready)
			codes := map[int]int{}
			codes[<-results]++
			codes[<-results]++
			if codes[200] != 1 || codes[409] != 1 {
				t.Fatalf("competing edits should commit exactly once: %v", codes)
			}
		})
	}
}

func editOfficePart(t *testing.T, data []byte, part, oldXML, newXML string) []byte {
	t.Helper()
	src, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	var buffer bytes.Buffer
	dst := zip.NewWriter(&buffer)
	changed := false
	for _, entry := range src.File {
		reader, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(reader)
		reader.Close()
		if err != nil {
			t.Fatal(err)
		}
		if entry.Name == part && bytes.Contains(body, []byte(oldXML)) {
			body = bytes.Replace(body, []byte(oldXML), []byte(newXML), 1)
			changed = true
		}
		w, err := dst.Create(entry.Name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = w.Write(body); err != nil {
			t.Fatal(err)
		}
	}
	if !changed {
		t.Fatal("expected OOXML part missing")
	}
	if err := dst.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}
