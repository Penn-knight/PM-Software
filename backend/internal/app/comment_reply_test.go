package app_test

import (
	"project-management-system/backend/internal/app"
	"testing"
)

func TestWorkItemListCommentCountsTrackThreads(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			listPath := "/api/v1/projects/1/" + kind + "s"
			create := func(fields map[string]any) int {
				item := postJSON(t, server, listPath, fields, token)[kind].(map[string]any)
				return int(item["id"].(float64))
			}
			otherID := create(map[string]any{"title": "另一条事项"})
			fields := map[string]any{"title": "讨论中的事项"}
			if kind == "task" {
				fields["parent_task_id"] = otherID
			}
			id := create(fields)
			detailPath := "/api/v1/" + kind + "s/" + itoa(id)
			commentsPath := detailPath + "/comments"
			check := func(want int) {
				t.Helper()
				detail := getJSON(t, server, detailPath, token)
				assertNumber(t, detail[kind].(map[string]any)["comment_count"], want)
				if got := len(detail["comments"].([]any)); got != want {
					t.Fatalf("detail returned %d comments, want %d", got, want)
				}
				found := map[int]bool{}
				for _, raw := range getJSON(t, server, listPath, token)[kind+"s"].([]any) {
					item := raw.(map[string]any)
					itemID := int(item["id"].(float64))
					switch itemID {
					case id:
						assertNumber(t, item["comment_count"], want)
					case otherID:
						assertNumber(t, item["comment_count"], 0)
					default:
						continue
					}
					found[itemID] = true
				}
				if !found[id] || !found[otherID] {
					t.Fatal("list missing a work item")
				}
			}
			check(0)
			comment := postJSON(t, server, commentsPath, map[string]any{"content": "新评论"}, token)["comment"].(map[string]any)
			check(1)
			reply := postJSON(t, server, commentsPath, map[string]any{"content": "回复", "parent_id": comment["id"]}, token)["comment"].(map[string]any)
			check(2)
			path := detailPath
			status := "assigned"
			if kind == "task" {
				path += "/title"
				status = "in_progress"
			}
			updated := patchJSON(t, server, path, map[string]any{"title": "已更新"}, token)[kind].(map[string]any)
			assertNumber(t, updated["comment_count"], 2)
			moved := patchJSON(t, server, detailPath+"/status", map[string]any{"status": status}, token)[kind].(map[string]any)
			assertNumber(t, moved["comment_count"], 2)
			var card map[string]any
			for _, rawColumn := range getJSON(t, server, listPath+"/board", token)["columns"].([]any) {
				for _, rawCard := range rawColumn.(map[string]any)[kind+"s"].([]any) {
					candidate := rawCard.(map[string]any)
					if candidate["id"] == moved["id"] {
						card = candidate
					}
				}
			}
			if card == nil || card["status"] != moved["status"] {
				t.Fatalf("missing board item or mismatched status: item %v, board card %v", moved, card)
			}
			assertNumber(t, card["comment_count"], 2)
			if kind == "task" {
				assertNumber(t, card["parent_task_id"], otherID)
			}
			deleteJSON(t, server, commentsPath+"/"+itoa(int(reply["id"].(float64))), token)
			check(1)
			deleteJSON(t, server, commentsPath+"/"+itoa(int(comment["id"].(float64))), token)
			check(0)
		})
	}
}

func TestBugCommentReplyHTTP(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "thread"}, token)["bug"].(map[string]any)
	path := "/api/v1/bugs/" + itoa(int(bug["id"].(float64)))
	parent := postJSON(t, server, path+"/comments", map[string]any{"content": "parent"}, token)["comment"].(map[string]any)
	reply := postJSON(t, server, path+"/comments", map[string]any{"content": "reply", "parent_id": parent["id"]}, token)["comment"].(map[string]any)
	if reply["parent_id"] != parent["id"] {
		t.Fatalf("missing reply relationship: %v", reply)
	}
	detail := getJSON(t, server, path, token)
	found := false
	for _, raw := range detail["comments"].([]any) {
		c := raw.(map[string]any)
		if c["id"] == reply["id"] && c["parent_id"] == parent["id"] {
			found = true
		}
	}
	if !found {
		t.Fatal("reply not retained on reload")
	}
}

func TestTaskCommentReplyHTTP(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	bug := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "thread"}, token)["task"].(map[string]any)
	path := "/api/v1/tasks/" + itoa(int(bug["id"].(float64)))
	parent := postJSON(t, server, path+"/comments", map[string]any{"content": "parent"}, token)["comment"].(map[string]any)
	reply := postJSON(t, server, path+"/comments", map[string]any{"content": "reply", "parent_id": parent["id"]}, token)["comment"].(map[string]any)
	if reply["parent_id"] != parent["id"] {
		t.Fatalf("missing reply relationship: %v", reply)
	}
	detail := getJSON(t, server, path, token)
	found := false
	for _, raw := range detail["comments"].([]any) {
		c := raw.(map[string]any)
		if c["id"] == reply["id"] && c["parent_id"] == parent["id"] {
			found = true
		}
	}
	if !found {
		t.Fatal("reply not retained on reload")
	}
}

func TestTaskCommentEditDeleteHTTP(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "comment-edit"}, token)["task"].(map[string]any)
	path := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	comment := postJSON(t, server, path+"/comments", map[string]any{"content": "original"}, token)["comment"].(map[string]any)
	item := path + "/comments/" + itoa(int(comment["id"].(float64)))
	updated := patchJSON(t, server, item, map[string]any{"content": "edited"}, token)["comment"].(map[string]any)
	if updated["content"] != "edited" {
		t.Fatal("comment edit was not saved")
	}
	deleteJSON(t, server, item, token)
	detail := getJSON(t, server, path, token)
	for _, raw := range detail["comments"].([]any) {
		if raw.(map[string]any)["id"] == comment["id"] {
			t.Fatal("deleted comment remained")
		}
	}
}
