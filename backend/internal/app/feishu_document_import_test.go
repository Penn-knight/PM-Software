package app_test

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

const documentUploadPath = "/api/v1/projects/1/documents"
const docShortcut = "[InternetShortcut]\r\nURL=https://demo.feishu.cn/docx/docToken?from=folder#anchor\r\n"

func feishuImportApp(t *testing.T) (*app.App, *store.MemoryStore) {
	t.Helper()
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	keys := auth.NewTokenService("fixture-integration-key")
	secret, err := keys.SealIntegrationSecret("1/fs_app_secret", "fixture-secret")
	if err != nil {
		t.Fatal(err)
	}
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_app_id": "cli_test", "fs_app_secret": secret}); err != nil {
		t.Fatal(err)
	}
	instance := app.New(data, keys, "", nil, nil)
	instance.StubFeishuExport(t, func() []byte {
		t.Fatal("unexpected export")
		return nil
	})
	return instance, data
}

func TestFeishuDocumentImportAndLocalEdit(t *testing.T) {
	for _, tc := range []struct{ route, kind, ext, part, blank, exported, before, after string }{
		{"docx", "document", ".docx", "word/document.xml", "<w:p/>", "<w:p><w:r><w:t>导入内容</w:t></w:r></w:p>", "导入内容", "本地修改"},
		{"sheets", "spreadsheet", ".xlsx", "xl/worksheets/sheet1.xml", "<sheetData/>", `<sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData>`, "<v>42</v>", "<v>77</v>"},
	} {
		t.Run(tc.route, func(t *testing.T) {
			instance, data := feishuImportApp(t)
			server := instance.Routes()
			owner := login(t, server, "alice", "alice123")
			created := postJSON(t, server, documentUploadPath+"/create", map[string]string{"name": "模板", "kind": tc.kind}, owner)
			blankID := int64(created["attachment"].(map[string]any)["id"].(float64))
			blank, _ := data.AttachmentByID(blankID)
			download := func(id int64) []byte {
				res := request(t, server, "GET", fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, owner)
				if res.Code != 200 {
					t.Fatalf("download: %s", res.Body.String())
				}
				return res.Body.Bytes()
			}
			export := editOfficePart(t, download(blankID), tc.part, tc.blank, tc.exported)
			imports := 0
			instance.StubFeishuExport(t, func() []byte { imports++; return export })
			postJSON(t, server, documentUploadPath+"/folders", map[string]string{"path": "project/QA"}, owner)
			content := strings.Replace(docShortcut, "/docx/", "/"+tc.route+"/", 1)
			if tc.route == "sheets" {
				units := utf16.Encode([]rune("\ufeff" + content))
				buf := new(bytes.Buffer)
				if err := binary.Write(buf, binary.LittleEndian, units); err != nil {
					t.Fatal(err)
				}
				content = buf.String()
			}
			res := multipartRequest(t, server, documentUploadPath+"?folder=project%2FQA", "项目计划.URL", "application/octet-stream", content, owner)
			var result struct {
				Attachment domain.Attachment
				From       string `json:"imported_from"`
			}
			if res.Code != http.StatusCreated || json.Unmarshal(res.Body.Bytes(), &result) != nil || result.From != "feishu" {
				t.Fatalf("import: %d %s", res.Code, res.Body.String())
			}
			item := result.Attachment
			if item.FileName != "项目计划"+tc.ext || item.ContentType != blank.ContentType || item.DocumentPath != "project/QA" || !bytes.Equal(download(item.ID), export) {
				t.Fatalf("incorrect imported document: %+v", item)
			}
			editor := fmt.Sprintf("%s/%d/editor", documentUploadPath, item.ID)
			meta := getJSON(t, server, editor, owner)
			if meta["kind"] != tc.kind || meta["can_edit"] != true || meta["content"] != nil {
				t.Fatalf("expected local file import, got %v", meta)
			}
			edited := editOfficePart(t, export, tc.part, tc.before, tc.after)
			saved := request(t, server, "PUT", editor, map[string]any{
				"revision": meta["revision"], "content": map[string]string{"value": tc.after}, "file_base64": edited,
			}, owner)
			if saved.Code != 200 || getJSON(t, server, editor, owner)["content"].(map[string]any)["value"] != tc.after || !bytes.Equal(download(item.ID), edited) || imports != 1 {
				t.Fatalf("unexpected local save or re-export: %d %s", saved.Code, saved.Body.String())
			}
		})
	}
}

func TestFeishuImportShortcutHistory(t *testing.T) {
	instance, data := feishuImportApp(t)
	server := instance.Routes()
	owner := login(t, server, "alice", "alice123")
	actor, _ := data.UserByID(2)
	item, err := data.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetID: 1, TargetType: "document", DocumentPath: "project", StorageKey: "legacy-shortcut",
		FileName: "讨论.url", FileSize: int64(len(docShortcut)), ContentType: "text/plain",
	}, actor)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(os.Getenv("UPLOAD_DIR"), item.StorageKey), []byte(docShortcut), 0600); err != nil {
		t.Fatal(err)
	}
	base := fmt.Sprintf("%s/%d", documentUploadPath, item.ID)
	convert := func() int { return request(t, server, "POST", base+"/import-feishu", nil, owner).Code }
	instance.StubFeishuExport(t, func() []byte { return []byte("PK\x03\x04broken") })
	if convert() != http.StatusBadGateway {
		t.Fatal("corrupt export should fail")
	}
	if same, _ := data.AttachmentByID(item.ID); same.StorageKey != item.StorageKey {
		t.Fatal("failed export changed original")
	}
	created := postJSON(t, server, documentUploadPath+"/create", map[string]string{"name": "模板", "kind": "document"}, owner)
	blankID := int64(created["attachment"].(map[string]any)["id"].(float64))
	blank := request(t, server, "GET", fmt.Sprintf("/api/v1/attachments/%d/download", blankID), nil, owner)
	instance.StubFeishuExport(t, func() []byte { return blank.Body.Bytes() })
	if convert() != 200 || convert() != http.StatusConflict {
		t.Fatal("expected one successful conversion")
	}
	updated, _ := data.AttachmentByID(item.ID)
	versions, err := data.ListDocumentVersions(1, item.ID, 0, 10)
	if err != nil || updated.FileName != "讨论.docx" || len(versions) != 1 || versions[0].FileName != item.FileName {
		t.Fatalf("bad conversion: %+v, versions %+v, %v", updated, versions, err)
	}
	history := fmt.Sprintf("%s/versions/%d", base, versions[0].ID)
	if request(t, server, "GET", history+"/download", nil, owner).Body.String() != docShortcut {
		t.Fatal("original shortcut unavailable")
	}
	if request(t, server, "POST", history+"/restore", map[string]string{"revision": updated.StorageKey}, owner).Code != 409 {
		t.Fatal("must not replace office content with a shortcut")
	}
}

func TestShortcutReplacementWithLocalOfficeFile(t *testing.T) {
	instance, data := feishuImportApp(t)
	server := instance.Routes()
	if getJSON(t, server, "/api/v1/health", "")["capabilities"].(map[string]any)["feishu_document_import"] != true {
		t.Fatal("the running backend must advertise the Feishu import route")
	}
	owner := login(t, server, "alice", "alice123")
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_app_secret": ""}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ kind, ext string }{{"document", ".docx"}, {"spreadsheet", ".xlsx"}} {
		t.Run(tc.kind, func(t *testing.T) {
			raw := multipartRequest(t, server, documentUploadPath, "业务文件.url", "text/plain", "[InternetShortcut]\nURL=https://example.org/", owner)
			var original struct{ Attachment domain.Attachment }
			if raw.Code != 201 || json.Unmarshal(raw.Body.Bytes(), &original) != nil {
				t.Fatalf("fixture: %d %s", raw.Code, raw.Body.String())
			}
			id := original.Attachment.ID
			path := fmt.Sprintf("%s?replace_id=%d", documentUploadPath, id)
			bad := multipartRequest(t, server, path, "下载文件"+tc.ext, "application/octet-stream", docShortcut, owner)
			if item, _ := data.AttachmentByID(id); bad.Code != 400 || item.StorageKey != original.Attachment.StorageKey {
				t.Fatal("renamed shortcut accepted as an Office document")
			}
			source := postJSON(t, server, documentUploadPath+"/create", map[string]string{"name": "导出文件", "kind": tc.kind}, owner)
			sourceID := int64(source["attachment"].(map[string]any)["id"].(float64))
			office := request(t, server, "GET", fmt.Sprintf("/api/v1/attachments/%d/download", sourceID), nil, owner)
			result := multipartRequest(t, server, path, "下载文件"+tc.ext, "application/octet-stream", office.Body.String(), owner)
			if result.Code != 200 || !strings.Contains(result.Body.String(), `"imported_from":"office"`) {
				t.Fatalf("replace: %d %s", result.Code, result.Body.String())
			}
			item, _ := data.AttachmentByID(id)
			editor := getJSON(t, server, fmt.Sprintf("%s/%d/editor", documentUploadPath, id), owner)
			if item.FileName != "业务文件"+tc.ext || editor["kind"] != tc.kind || editor["can_edit"] != true {
				t.Fatal("replacement must open in the existing file's local editor")
			}
		})
	}
}

func TestFeishuImportPermissionsAndFallback(t *testing.T) {
	instance, data := feishuImportApp(t)
	server := instance.Routes()
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	owner := login(t, server, "alice", "alice123")
	member := login(t, server, "bob", "bob123")
	upload := func(token, shortcut string, want int) string {
		t.Helper()
		res := multipartRequest(t, server, documentUploadPath, "文件.url", "text/plain", shortcut, token)
		if res.Code != want || strings.Contains(res.Body.String(), "docToken") || strings.Contains(res.Body.String(), "fixture-secret") {
			t.Fatalf("status %d want %d: %s", res.Code, want, res.Body.String())
		}
		var result struct{ Code string }
		if err := json.Unmarshal(res.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result.Code
	}
	if code := upload(member, docShortcut, 403); code != "feishu_import_forbidden" {
		t.Fatalf("wrong project permission error: %q", code)
	}
	upload(owner, strings.Replace(docShortcut, "/docx/", "/slides/", 1), 400)
	upload(owner, strings.Replace(docShortcut, "/docx/", "/docx/../", 1), 400)
	upload(owner, strings.Replace(docShortcut, "https://", "https://user@", 1), 400)
	if err := data.PatchProjectAPISettings(1, map[string]string{"fs_app_secret": ""}); err != nil {
		t.Fatal(err)
	}
	if code := upload(owner, docShortcut, 409); code != "feishu_not_configured" {
		t.Fatalf("wrong missing configuration error: %q", code)
	}
	if len(data.ListProjectAttachments(1, "document")) != 0 {
		t.Fatal("failed import left documents")
	}
	upload(member, strings.Replace(docShortcut, "feishu.cn", "feishu.cn.example.org", 1), 201)
	items := data.ListProjectAttachments(1, "document")
	if len(items) != 1 || items[0].FileName != "文件.url" {
		t.Fatal("ordinary website shortcut lost")
	}
}

func TestFeishuImportRevokedDuringExport(t *testing.T) {
	instance, data := feishuImportApp(t)
	server := instance.Routes()
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	owner := login(t, server, "alice", "alice123")
	member := login(t, server, "bob", "bob123")
	created := postJSON(t, server, documentUploadPath+"/create", map[string]string{"name": "模板", "kind": "document"}, owner)
	id := int64(created["attachment"].(map[string]any)["id"].(float64))
	blank := request(t, server, "GET", fmt.Sprintf("/api/v1/attachments/%d/download", id), nil, owner)
	setGrant := func(version int, enabled bool) {
		t.Helper()
		res := request(t, server, "PATCH", "/api/v1/projects/1/permissions", map[string]any{
			"expected_version": version, "changes": map[string]map[string]bool{"member": {"document:feishu_import": enabled}},
		}, owner)
		if res.Code != 200 {
			t.Fatalf("change grant: %d %s", res.Code, res.Body.String())
		}
	}
	setGrant(1, true)
	for _, expected := range []int{403, 409} {
		requested := false
		instance.StubFeishuExport(t, func() []byte {
			requested = true
			if expected == 403 {
				setGrant(2, false)
			} else if err := data.PatchProjectAPISettings(1, map[string]string{"fs_app_id": ""}); err != nil {
				t.Fatal(err)
			}
			return blank.Body.Bytes()
		})
		res := multipartRequest(t, server, documentUploadPath, "导入.url", "text/plain", docShortcut, member)
		if !requested || res.Code != expected || len(data.ListProjectAttachments(1, "document")) != 1 {
			t.Fatalf("export after revocation: %d %s", res.Code, res.Body.String())
		}
		if expected == 403 {
			if !strings.Contains(res.Body.String(), `"code":"feishu_import_forbidden"`) {
				t.Fatalf("wrong permission change error: %s", res.Body.String())
			}
			setGrant(3, true)
		}
	}
}
