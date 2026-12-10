package app_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestProjectHistoryIncludesAttachmentAndCommentMetadata(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{
		"title": "附件动态", "type": "功能", "severity": "major", "priority": "P2",
	}, token)
	bugID := int(created["bug"].(map[string]any)["id"].(float64))
	base := "/api/v1/bugs/" + itoa(bugID)
	image := uploadAttachment(t, server, base+"/attachments", "截图.png", "image/png", "\x89PNG\r\n\x1a\n", token)["attachment"].(map[string]any)
	file := uploadAttachment(t, server, base+"/attachments", "复现步骤.txt", "text/plain", "steps", token)["attachment"].(map[string]any)
	response := multipartCommentRequest(t, server, base+"/comments", "请查看附件", []multipartCommentAttachment{
		{filename: "评论.png", contentType: "image/png", content: "\x89PNG\r\n\x1a\n"},
		{filename: "日志.txt", contentType: "text/plain", content: "log"},
	}, token)
	if response.Code != http.StatusCreated {
		t.Fatalf("comment: %d %s", response.Code, response.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	comment := body["comment"].(map[string]any)
	admin := login(t, server, "admin", "admin123")
	postJSON(t, server, base+"/comments", map[string]any{"content": "另一账号的项目评论"}, admin)
	wantAttachments := map[string]map[string]any{"截图.png": image, "复现步骤.txt": file}
	commentFound := false
	otherActorFound := false
	logs := getJSON(t, server, "/api/v1/dashboard/activity?project_id=1", token)["activity_logs"].([]any)
	for _, item := range logs {
		log := item.(map[string]any)
		if log["target_type"] != "bug" || int(log["target_id"].(float64)) != bugID {
			continue
		}
		switch log["action"] {
		case "attached":
			attachment, ok := log["attachment"].(map[string]any)
			if !ok {
				t.Fatalf("missing attachment: %v", log)
			}
			name := attachment["file_name"].(string)
			want := wantAttachments[name]
			if want == nil || attachment["id"] != want["id"] || attachment["content_type"] != want["content_type"] {
				t.Fatalf("unexpected attachment: %v", attachment)
			}
			delete(wantAttachments, name)
		case "commented":
			if log["new_value"] == "另一账号的项目评论" {
				otherActorFound = true
				continue
			}
			commentFound = true
			attachments, ok := log["comment_attachments"].([]any)
			if log["comment_id"] != comment["id"] || !ok || len(attachments) != 2 {
				t.Fatalf("comment metadata: %v", log)
			}
			for i, item := range attachments {
				got := item.(map[string]any)
				want := comment["attachments"].([]any)[i].(map[string]any)
				if got["id"] != want["id"] || got["file_name"] != want["file_name"] || got["content_type"] != want["content_type"] {
					t.Fatalf("comment attachment = %v, want %v", got, want)
				}
			}
		}
	}
	if len(wantAttachments) != 0 || !commentFound || !otherActorFound {
		t.Fatalf("missing activities: attachments=%v comment=%v", wantAttachments, commentFound)
	}
	for _, item := range getJSON(t, server, "/api/v1/projects/1/task-activity-logs", token)["activity_logs"].([]any) {
		if item.(map[string]any)["target_type"] == "bug" {
			t.Fatal("defect activity leaked into task activity")
		}
	}
	bob := login(t, server, "bob", "bob123")
	if response := request(t, server, http.MethodGet, "/api/v1/dashboard/activity?project_id=1", nil, bob); response.Code != http.StatusForbidden {
		t.Fatalf("private attachments exposed: %d", response.Code)
	}
}
