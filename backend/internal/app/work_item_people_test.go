package app_test

import (
	"fmt"
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestWorkItemPublicPeopleForOrdinaryMember(t *testing.T) {
	server := app.NewTestServer()
	alice := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	if response := request(t, server, http.MethodGet, "/api/v1/users", nil, bob); response.Code != 403 {
		t.Fatal("ordinary members must not read admin directory")
	}
	const avatar = "data:image/png;base64,YXZhdGFyLW9uZQ=="
	patchJSON(t, server, "/api/v1/auth/me/avatar", map[string]any{"avatar_url": avatar}, alice)
	for _, kind := range []string{"task", "bug"} {
		input := map[string]any{"title": "真实人员资料", "priority": "P2"}
		if kind == "bug" {
			input["severity"] = "major"
		}
		item := postJSON(t, server, "/api/v1/projects/1/"+kind+"s", input, alice)[kind].(map[string]any)
		id := int(item["id"].(float64))
		endpoint := fmt.Sprintf("/api/v1/%ss/%d", kind, id)
		postJSON(t, server, endpoint+"/comments", map[string]any{"content": "评论作者资料"}, alice)
		if response := request(t, server, http.MethodGet, endpoint, nil, bob); response.Code != 403 {
			t.Fatalf("private %s exposed: %d", kind, response.Code)
		}
	}
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, alice)
	for _, kind := range []string{"task", "bug"} {
		items := getJSON(t, server, "/api/v1/projects/1/"+kind+"s", bob)[kind+"s"].([]any)
		var item map[string]any
		for _, row := range items {
			if row.(map[string]any)["title"] == "真实人员资料" {
				item = row.(map[string]any)
			}
		}
		id := int(item["id"].(float64))
		for _, endpoint := range []string{fmt.Sprintf("/api/v1/%ss/%d", kind, id), fmt.Sprintf("/api/v1/work-item-followers?type=%s&id=%d", kind, id)} {
			result := getJSON(t, server, endpoint, bob)
			found := false
			for _, raw := range result["users"].([]any) {
				person := raw.(map[string]any)
				for key := range person {
					if key != "id" && key != "username" && key != "display_name" && key != "avatar_url" {
						t.Fatalf("private user field %s exposed", key)
					}
				}
				if person["id"] == item["created_by"] {
					found = true
					if person["username"] != "alice" || person["avatar_url"] != avatar {
						t.Fatalf("wrong person: %v", person)
					}
				}
			}
			if !found {
				t.Fatalf("missing author in %s", endpoint)
			}
		}
	}
}
