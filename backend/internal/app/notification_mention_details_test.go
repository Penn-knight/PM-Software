package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestMentionDetailsAreOnlyDisclosedInVisibleProject(t *testing.T) {
	server := app.NewTestServer()
	alice := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	member := postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, alice)["member"].(map[string]any)
	const title = "核对验收条件"
	const body = "@bob 请核对以下内容：\n**原始验收条件**"
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": title, "type": "development", "priority": "P1"}, alice)["task"].(map[string]any)
	taskPath := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	postJSON(t, server, taskPath+"/comments", map[string]any{"content": body}, alice)
	const scoped = "/api/v1/notifications?project_id=1"
	const global = "/api/v1/notifications"
	rows := getJSON(t, server, scoped, bob)["notifications"].([]any)
	if len(rows) != 1 {
		t.Fatalf("scoped mentions = %#v", rows)
	}
	mention := rows[0].(map[string]any)
	if mention["target_title"] != title || mention["comment_content"] != body || mention["content"] != "你在评论中被提及" {
		t.Fatalf("scoped mention = %#v", mention)
	}
	checkRedacted := func(n any) {
		t.Helper()
		item := n.(map[string]any)
		if item["content"] != "你在评论中被提及" || item["comment_content"] != nil || item["target_title"] != nil {
			t.Fatalf("unexpected mention detail outside visible project: %#v", item)
		}
	}
	checkRedacted(getJSON(t, server, global, bob)["notifications"].([]any)[0])
	deleteJSON(t, server, taskPath, alice)
	if rows := getJSON(t, server, scoped, bob)["notifications"].([]any); len(rows) != 0 {
		t.Fatalf("deleted target still visible: %#v", rows)
	}
	deleteJSON(t, server, "/api/v1/projects/1/members/"+itoa(int(member["id"].(float64))), alice)
	if result := request(t, server, http.MethodGet, scoped, nil, bob); result.Code != http.StatusForbidden {
		t.Fatalf("removed member got %d for scoped notifications", result.Code)
	}
	marked := postJSON(t, server, global+"/"+itoa(int(mention["id"].(float64)))+"/read", map[string]any{}, bob)
	checkRedacted(marked["notification"])
	checkRedacted(marked["notifications"].([]any)[0])
}
