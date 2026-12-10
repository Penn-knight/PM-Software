package app_test

import (
	"fmt"
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func assertBugListFollowers(t *testing.T, server http.Handler, token string, id any, count int) {
	t.Helper()
	for _, raw := range getJSON(t, server, "/api/v1/projects/1/bugs", token)["bugs"].([]any) {
		bug := raw.(map[string]any)
		if bug["id"] == id {
			if ids, ok := bug["follower_ids"].([]any); !ok || len(ids) != count {
				t.Fatalf("list followers: %v", bug)
			}
			return
		}
	}
	t.Fatal("bug missing from list")
}

func TestWorkItemFollowersPersistAndRespectAccess(t *testing.T) {
	server := app.NewTestServer()
	alice := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	task := postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": "关注者任务", "type": "development", "priority": "P2"}, alice)["task"].(map[string]any)
	bug := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "关注者缺陷", "severity": "major", "priority": "P2"}, alice)["bug"].(map[string]any)
	for kind, item := range map[string]map[string]any{"task": task, "bug": bug} {
		endpoint := fmt.Sprintf("/api/v1/work-item-followers?type=%s&id=%d", kind, int(item["id"].(float64)))
		if response := request(t, server, http.MethodGet, endpoint, nil, bob); response.Code != 403 {
			t.Fatalf("%s private read: %d", kind, response.Code)
		}
	}
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, alice)
	for kind, item := range map[string]map[string]any{"task": task, "bug": bug} {
		endpoint := fmt.Sprintf("/api/v1/work-item-followers?type=%s&id=%d", kind, int(item["id"].(float64)))
		before := getJSON(t, server, endpoint, alice)
		if before["can_edit"] != true {
			t.Fatal(before)
		}
		response := request(t, server, http.MethodPatch, endpoint, map[string]any{"follower_ids": []int64{3}}, alice)
		if response.Code != 200 {
			t.Fatalf("%s save: %d %s", kind, response.Code, response.Body.String())
		}
		saved := getJSON(t, server, endpoint, alice)
		if len(saved["follower_ids"].([]any)) != 2 {
			t.Fatalf("%s missing explicit/automatic: %v", kind, saved)
		}
		if kind == "bug" {
			assertBugListFollowers(t, server, alice, item["id"], 2)
		}
		if response := request(t, server, http.MethodPatch, endpoint, map[string]any{"follower_ids": []int64{}}, bob); response.Code != 403 {
			t.Fatalf("readonly write: %d", response.Code)
		}
		if response := request(t, server, http.MethodPatch, endpoint, map[string]any{"follower_ids": []int64{999999}}, alice); response.Code != 403 {
			t.Fatalf("invalid member: %d", response.Code)
		}
		if len(getJSON(t, server, endpoint, alice)["follower_ids"].([]any)) != 2 {
			t.Fatal("failed write changed followers")
		}
		response = request(t, server, http.MethodPatch, endpoint, map[string]any{"follower_ids": []int64{}}, alice)
		if response.Code != 200 {
			t.Fatal(response.Body.String())
		}
		if len(getJSON(t, server, endpoint, alice)["follower_ids"].([]any)) != 1 {
			t.Fatal("automatic follower not preserved")
		}
		if kind == "bug" {
			assertBugListFollowers(t, server, alice, item["id"], 1)
		}
	}
}

func TestWorkItemFollowersOnlyCreatorIsAutomatic(t *testing.T) {
	server := app.NewTestServer()
	alice := login(t, server, "alice", "alice123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, alice)
	for _, kind := range []string{"task", "bug"} {
		input := map[string]any{"title": "创建者自动关注", "assignee_id": 3, "priority": "P2"}
		if kind == "bug" {
			input["severity"] = "major"
		}
		item := postJSON(t, server, "/api/v1/projects/1/"+kind+"s", input, alice)[kind].(map[string]any)
		endpoint := fmt.Sprintf("/api/v1/work-item-followers?type=%s&id=%d", kind, int(item["id"].(float64)))
		result := getJSON(t, server, endpoint, alice)
		if len(result["automatic_ids"].([]any)) != 1 || len(result["follower_ids"].([]any)) != 1 || result["follower_ids"].([]any)[0] != item["created_by"] {
			t.Fatalf("%s should only follow creator: %v", kind, result)
		}
		patchJSON(t, server, endpoint, map[string]any{"follower_ids": []int64{3}}, alice)
		patchJSON(t, server, endpoint, map[string]any{"follower_ids": []int64{}}, alice)
		if len(getJSON(t, server, endpoint, alice)["follower_ids"].([]any)) != 1 {
			t.Fatal("removed assignee must not be automatically re-added")
		}
	}
}
