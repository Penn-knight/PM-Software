package app_test

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestSharedSheetLinkScopeAndRevocation(t *testing.T) {
	checkSharedSheetPermissions(t, store.NewMemoryStore())
}

func TestSharedSheetMySQLScopeAndRevocation(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_SHARED_SHEET_TEST_DSN")
	if dsn == "" {
		t.Skip("requires a freshly migrated disposable MySQL database with demo fixtures")
	}
	data, err := store.NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	checkSharedSheetPermissions(t, data)
}

func checkSharedSheetPermissions(t *testing.T, data store.Store) {
	t.Helper()
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.New(data, auth.NewTokenService("share-link-test"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	viewer := login(t, server, "bob", "bob123")
	outsiderAccount, err := data.CreateUser(store.CreateUserInput{Username: "link-outsider", DisplayName: "外部链接用户", Email: "link@example.test", Password: "outside123", CompanyRole: "member"})
	if err != nil {
		t.Fatal(err)
	}
	outsider := login(t, server, outsiderAccount.Username, "outside123")
	if !slices.ContainsFunc(data.ListProjectMembers(1), func(m domain.ProjectMember) bool { return m.UserID == 3 }) {
		if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleObserver}); err != nil {
			t.Fatal(err)
		}
	}
	makeFile := func(t *testing.T, name, kind string) domain.Attachment {
		t.Helper()
		r := request(t, server, "POST", "/api/v1/projects/1/documents/create", map[string]string{"name": name, "kind": kind}, owner)
		var result struct{ Attachment domain.Attachment }
		if err := json.Unmarshal(r.Body.Bytes(), &result); err != nil || r.Code != 201 {
			t.Fatal(r.Body.String())
		}
		return result.Attachment
	}
	for _, kind := range []string{"spreadsheet", "document"} {
		t.Run(kind, func(t *testing.T) {
			sheet := makeFile(t, "资料", kind)
			other := makeFile(t, "其他文件", kind)
			base := func(id int64) string { return fmt.Sprintf("/api/v1/projects/1/documents/%d", id) }
			link := base(sheet.ID) + "/share-link"
			const guest = "/api/v1/shared-sheets/editor"
			if r := request(t, server, "PUT", link, map[string]string{"role": "manager"}, owner); r.Code != 400 {
				t.Fatalf("invalid link role: %d", r.Code)
			}
			// Simulate a public link that was already in circulation before the ACL migration.
			oldRole := "editor"
			legacy, err := data.DocumentShareLink(1, sheet.ID, &oldRole)
			if err != nil || len(legacy.Token) != 64 {
				t.Fatalf("legacy fixture: %v", err)
			}
			for _, path := range []string{guest, "/api/v1/shared-sheets/file", "/api/v1/shared-sheets/info"} {
				for _, method := range []string{"GET", "PUT"} {
					if r := request(t, server, method, path, nil, legacy.Token); r.Code < 400 {
						t.Fatal("legacy token revealed a private file", r.Code)
					}
				}
			}
			resolve := func(account string) int {
				return request(t, server, "POST", "/api/v1/shared-sheets/resolve", map[string]string{"token": legacy.Token}, account).Code
			}
			if resolve(owner) != 200 || resolve(viewer) != 404 || resolve("") != 401 {
				t.Fatal("legacy link ignored account permissions")
			}
			if r := request(t, server, "GET", link, nil, viewer); r.Code != 404 {
				t.Fatal(r.Code)
			}
			update := func(role string) {
				t.Helper()
				r := request(t, server, "PATCH", base(sheet.ID)+"/collaborators", map[string]any{"user_id": 3, "role": role}, owner)
				if r.Code != 200 {
					t.Fatalf("set grant: %d %s", r.Code, r.Body.String())
				}
			}
			checkActivity := func(visible bool) {
				t.Helper()
				for _, endpoint := range []string{"/api/v1/projects/1/activity-logs", "/api/v1/dashboard/activity?project_id=1&type=document"} {
					var page struct {
						Logs []domain.ActivityLog `json:"activity_logs"`
					}
					r := request(t, server, "GET", endpoint, nil, viewer)
					if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &page) != nil {
						t.Fatalf("%s: %d", endpoint, r.Code)
					}
					found := slices.ContainsFunc(page.Logs, func(log domain.ActivityLog) bool {
						return log.TargetType == "document" && log.Action == "document_uploaded" && log.TargetID == sheet.ID
					})
					if found != visible {
						t.Fatalf("activity visibility at %s = %v, want %v", endpoint, found, visible)
					}
				}
			}
			checkActivity(false)
			update("reader")
			checkActivity(true)
			if status := resolve(viewer); status != 200 {
				t.Fatalf("authorized reader could not resolve old link: %d", status)
			}
			if value := getJSON(t, server, base(sheet.ID)+"/editor", viewer)["can_edit"]; value != false {
				t.Fatalf("old editor link changed effective reader role: %v", value)
			}
			if r := request(t, server, "GET", base(other.ID)+"/editor", nil, viewer); r.Code != 404 {
				t.Fatal("sibling became visible")
			}
			legacySettings := request(t, server, "GET", link, nil, viewer)
			if legacySettings.Code != 200 {
				t.Fatalf("get invited reader link settings: %d %s", legacySettings.Code, legacySettings.Body)
			}
			if strings.Contains(legacySettings.Body.String(), legacy.Token) {
				t.Fatal("legacy token was redistributed")
			}
			update("remove")
			checkActivity(false)
			if resolve(viewer) != 404 {
				t.Fatal("revoked reader opened the link")
			}
			if r := request(t, server, "PUT", link, map[string]string{"role": "off"}, owner); r.Code != 200 || resolve(owner) != 404 {
				t.Fatal("closed link still resolves")
			}
			set := func(patch map[string]string) map[string]any {
				t.Helper()
				r := request(t, server, "PUT", link, patch, owner)
				if r.Code != 200 {
					t.Fatalf("configure link: %d %s", r.Code, r.Body)
				}
				return decodeObject(t, r.Body.Bytes())
			}
			for _, weak := range []string{"12345678", "abcdefgh", "abcd123", "中文abcdef12"} {
				if request(t, server, "PUT", link, map[string]string{"role": "reader", "password": weak}, owner).Code != 400 {
					t.Fatal("weak password accepted")
				}
			}
			token := set(map[string]string{"role": "reader", "password": "share1234"})["token"].(string)
			if getJSON(t, server, link, owner)["password"] != "share1234" {
				t.Fatal("manager cannot copy password")
			}
			update("reader")
			if getJSON(t, server, link, viewer)["password"] != nil || getJSON(t, server, base(sheet.ID)+"/editor", viewer)["can_edit"] != false {
				t.Fatal("direct reader access changed")
			}
			update("remove")
			public := func(method, route, password string, data any, account ...string) *httptest.ResponseRecorder {
				t.Helper()
				var body bytes.Buffer
				if data != nil {
					if err := json.NewEncoder(&body).Encode(data); err != nil {
						t.Fatal(err)
					}
				}
				req := httptest.NewRequest(method, "/api/v1/shared-sheets/"+route, &body)
				req.Header.Set("Content-Type", "application/json")
				if len(account) > 0 {
					req.Header.Set("Authorization", "Bearer "+account[0])
				}
				req.Header.Set("X-Document-Link", token)
				req.Header.Set("X-Document-Password", base64.StdEncoding.EncodeToString([]byte(password)))
				r := httptest.NewRecorder()
				server.ServeHTTP(r, req)
				return r
			}
			if public("GET", "editor", "", nil).Code != 403 || public("GET", "file", "incorrect", nil).Code != 403 ||
				public("PUT", "editor", "share1234", nil).Code != 403 {
				t.Fatal("password or reader access ignored")
			}
			if result := public("GET", "editor", "share1234", nil); result.Code != 200 || decodeObject(t, result.Body.Bytes())["can_edit"] != false {
				t.Fatal("reader could not open")
			}
			if getJSON(t, server, link, owner)["has_password"] != true || set(map[string]string{"role": "editor"})["token"] != token {
				t.Fatal("role change lost password or token")
			}
			blob := public("GET", "file", "share1234", nil)
			if blob.Code != 200 {
				t.Fatal(blob.Body.String())
			}
			content := map[string]any{"html": "<p>链接编辑</p>"}
			if kind == "spreadsheet" {
				content = map[string]any{"sheets": map[string]any{"Sheet1": map[string]any{"cells": map[string]any{"A1": map[string]any{"v": "链接编辑"}}}}}
			}
			if public("PUT", "editor", "share1234", nil).Code != 401 {
				t.Fatal("anonymous write allowed")
			}
			saved := public("PUT", "editor", "share1234", map[string]any{"revision": sheet.StorageKey, "content": content, "file_base64": blob.Body.Bytes()}, outsider)
			if saved.Code != 200 {
				t.Fatalf("public save %d %s", saved.Code, saved.Body)
			}
			if getJSON(t, server, base(sheet.ID)+"/editor", owner)["revision"] == sheet.StorageKey {
				t.Fatal("public save lost")
			}
			if set(map[string]string{"password": ""})["role"] != "editor" || public("GET", "editor", "", nil).Code != 200 {
				t.Fatal("password removal failed")
			}
			set(map[string]string{"role": "off"})
			if public("GET", "file", "", nil).Code != 404 || request(t, server, "GET", base(sheet.ID)+"/editor", nil, viewer).Code != 404 {
				t.Fatal("revoked link or listing leaked document")
			}
			update("reader")
			if r := request(t, server, "PUT", link, map[string]string{"password": "private-123"}, owner); r.Code != 400 {
				t.Fatalf("password on invitation-only link: %d %s", r.Code, r.Body)
			}
			if getJSON(t, server, base(sheet.ID)+"/editor", viewer)["can_edit"] != false {
				t.Fatal("direct access changed")
			}
			configure := func() *httptest.ResponseRecorder {
				return request(t, server, "PUT", link, map[string]string{"role": "reader"}, viewer)
			}
			if configure().Code != 403 {
				t.Fatal("reader could enable a public link")
			}
			update("editor")
			if configure().Code != 403 {
				t.Fatal("editor could enable a public link")
			}
			update("manager")
			result := configure()
			if result.Code != 200 || decodeObject(t, result.Body.Bytes())["token"] == token {
				t.Fatal("manager did not receive a new public URL")
			}
			if public("GET", "file", "", nil).Code != 404 {
				t.Fatal("a revoked token became public")
			}
			set(map[string]string{"role": "off", "password": ""})
		})
	}
}
