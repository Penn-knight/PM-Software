package app_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestAttachmentRangeDownloadKeepsAuthenticationAndSupportsSeeking(t *testing.T) {
	t.Setenv("UPLOAD_DIR", t.TempDir())
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "range download", "priority": "P1"}, token)
	id := int(task["task"].(map[string]any)["id"].(float64))
	attachment := uploadAttachment(t, server, "/api/v1/tasks/"+itoa(id)+"/attachments", "clip.mp4", "video/mp4", "0123456789", token)["attachment"].(map[string]any)
	path := "/api/v1/attachments/" + itoa(int(attachment["id"].(float64))) + "/download"
	for _, tc := range []struct {
		token, byteRange, body, contentRange string
		status                               int
	}{
		{token, "", "0123456789", "", 200},
		{token, "bytes=2-5", "2345", "bytes 2-5/10", 206},
		{token, "bytes=-3", "789", "bytes 7-9/10", 206},
		{token, "bytes=20-30", "", "bytes */10", 416},
		{"", "bytes=2-5", "", "", 401},
		{outsider, "bytes=2-5", "", "", 403},
	} {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		if tc.token != "" {
			r.Header.Set("Authorization", "Bearer "+tc.token)
		}
		r.Header.Set("Range", tc.byteRange)
		w := httptest.NewRecorder()
		server.ServeHTTP(w, r)
		if w.Code != tc.status || w.Header().Get("Content-Range") != tc.contentRange {
			t.Fatalf("range %s: status=%d range=%q body=%s", tc.byteRange, w.Code, w.Header().Get("Content-Range"), w.Body.String())
		}
		if tc.body != "" && w.Body.String() != tc.body {
			t.Fatalf("range %s: %q", tc.byteRange, w.Body.String())
		}
		if tc.status < 300 && (w.Header().Get("Content-Type") != attachment["content_type"] || w.Header().Get("Content-Disposition") == "") {
			t.Fatal("download metadata lost")
		}
	}
	// A stale If-Range validator must return the whole representation.
	r := httptest.NewRequest(http.MethodGet, path, nil)
	r.Header.Set("Authorization", "Bearer "+token)
	r.Header.Set("Range", "bytes=2-5")
	r.Header.Set("If-Range", `"stale-revision"`)
	w := httptest.NewRecorder()
	server.ServeHTTP(w, r)
	if w.Code != http.StatusOK || w.Body.String() != "0123456789" || w.Header().Get("Content-Range") != "" {
		t.Fatalf("stale If-Range response = %d %s", w.Code, w.Body.String())
	}
}
