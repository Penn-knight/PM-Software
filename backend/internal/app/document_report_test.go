package app_test

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestDocumentReportEvidencePrivateAndAtomic(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	data := store.NewMemoryStore()
	server := app.New(data, auth.NewTokenService("report-evidence"), "", nil, nil).Routes()
	owner := login(t, server, "alice", "alice123")
	reporter := login(t, server, "bob", "bob123")
	outsider, err := data.CreateUser(store.CreateUserInput{Username: "report-peer", DisplayName: "其他成员", Email: "peer@example.test", Password: "private123"})
	if err != nil {
		t.Fatal(err)
	}
	for _, uid := range []int64{3, outsider.ID} {
		if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: uid, Role: domain.ProjectRoleObserver}); err != nil {
			t.Fatal(err)
		}
	}
	peer := login(t, server, outsider.Username, "private123")
	base := "/api/v1/projects/1/documents"
	source := postJSON(t, server, base+"/create", map[string]string{"name": "举报测试", "kind": "spreadsheet"}, owner)["attachment"].(map[string]any)
	url := fmt.Sprintf("%s/%d/report", base, int(source["id"].(float64)))
	grantDocumentReader(t, server, strings.TrimSuffix(url, "/report"), owner, 3)
	grantDocumentReader(t, server, strings.TrimSuffix(url, "/report"), owner, outsider.ID)
	png, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/akKRmMAAAAASUVORK5CYII=")
	submit := func(reason, description string, pictures ...[]byte) *httptest.ResponseRecorder {
		t.Helper()
		var buffer bytes.Buffer
		form := multipart.NewWriter(&buffer)
		form.WriteField("reason", reason)
		form.WriteField("description", description)
		for _, picture := range pictures {
			part, _ := form.CreateFormFile("images", "test.png")
			part.Write(picture)
		}
		form.Close()
		req := httptest.NewRequest(http.MethodPost, url, &buffer)
		req.Header.Set("Content-Type", form.FormDataContentType())
		req.Header.Set("Authorization", "Bearer "+reporter)
		w := httptest.NewRecorder()
		server.ServeHTTP(w, req)
		return w
	}
	if submit("unknown", "").Code != 400 || submit("其他", strings.Repeat("字", 201)).Code != 400 || submit("其他", "", png, []byte("invalid")).Code != 400 {
		t.Fatal("invalid report accepted")
	}
	pictures := make([][]byte, 10)
	for i := range pictures {
		pictures[i] = png
	}
	if submit("其他", "", pictures...).Code != 400 {
		t.Fatal("accepted >9 images")
	}
	if rows := getJSON(t, server, "/api/v1/notifications", owner)["notifications"].([]any); len(rows) != 0 {
		t.Fatal("partial submission sent a notification")
	}
	res := submit("其他", "说明", png)
	if res.Code != 201 {
		t.Fatal(res.Code, res.Body.String())
	}
	var saved struct{ ID int64 }
	json.Unmarshal(res.Body.Bytes(), &saved)
	report := fmt.Sprintf("/api/v1/document-reports/%d", saved.ID)
	for _, user := range []string{owner, reporter} {
		obj := getJSON(t, server, report, user)
		if obj["reason"] != "其他" || obj["description"] != "说明" || obj["image_count"] != float64(1) {
			t.Fatal(obj)
		}
		img := request(t, server, "GET", report+"/images/1", nil, user)
		if img.Code != 200 || !bytes.Equal(img.Body.Bytes(), png) || img.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("image mismatch", img.Code)
		}
		rows := getJSON(t, server, "/api/v1/notifications?project_id=1", user)["notifications"].([]any)
		if len(rows) != 1 || rows[0].(map[string]any)["target_type"] != "document_report" {
			t.Fatal(rows)
		}
	}
	if request(t, server, "GET", report, nil, peer).Code != 404 || request(t, server, "GET", report+"/images/1", nil, peer).Code != 404 || request(t, server, "GET", report+"/images/1", nil, "").Code != 401 {
		t.Fatal("report or evidence visible outside reviewer/reporter")
	}
	if docs := getJSON(t, server, base, peer)["documents"].([]any); len(docs) != 1 {
		t.Fatal("evidence leaked into library", docs)
	}
}
