package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestLibraryCaseDeleteRequiresAdminOrOwner(t *testing.T) {
	for _, actor := range []struct {
		name, password string
		allowed        bool
	}{{"admin", "admin123", true}, {"alice", "alice123", true}, {"bob", "bob123", false}} {
		t.Run(actor.name, func(t *testing.T) {
			s := app.NewTestServer()
			owner := login(t, s, "alice", "alice123")
			token := login(t, s, actor.name, actor.password)
			postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, owner)
			item := postJSON(t, s, "/api/v1/projects/1/test-cases", map[string]any{"title": "删除权限", "steps": []map[string]any{{"action": "执行", "expected_result": "通过"}}}, owner)["test_case"].(map[string]any)
			path := "/api/v1/test-cases/" + itoa(int(item["id"].(float64)))
			postJSON(t, s, path+"/submit-review", nil, owner)
			postJSON(t, s, path+"/review", map[string]any{"status": "approved"}, owner)
			postJSON(t, s, path+"/add-to-library", nil, owner)
			want := http.StatusForbidden
			status := "in_library"
			if actor.allowed {
				want = http.StatusOK
				status = "deprecated"
			}
			assertProjectFieldStatus(t, request(t, s, http.MethodDelete, path, nil, token), want)
			got := getJSON(t, s, path, owner)["test_case"].(map[string]any)["status"]
			if got != status {
				t.Fatalf("status = %v, want %s", got, status)
			}
		})
	}
}

func TestLibraryCaseBatchDeleteAtomicAndAuthorized(t *testing.T) {
	for _, name := range []string{"admin", "alice", "bob"} {
		t.Run(name, func(t *testing.T) {
			s := app.NewTestServer()
			owner := login(t, s, "alice", "alice123")
			token := login(t, s, name, name+"123")
			postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, owner)
			ids := []int{}
			for i := 0; i < 2; i++ {
				item := postJSON(t, s, "/api/v1/projects/1/test-cases", map[string]any{"title": "批量删除", "steps": []map[string]any{{"action": "执行", "expected_result": "通过"}}}, owner)["test_case"].(map[string]any)
				id := int(item["id"].(float64))
				ids = append(ids, id)
				path := "/api/v1/test-cases/" + itoa(id)
				postJSON(t, s, path+"/submit-review", nil, owner)
				postJSON(t, s, path+"/review", map[string]any{"status": "approved"}, owner)
				postJSON(t, s, path+"/add-to-library", nil, owner)
			}
			endpoint := "/api/v1/projects/1/test-cases/delete"
			assertStatus := func(want string) {
				t.Helper()
				for _, id := range ids {
					got := getJSON(t, s, "/api/v1/test-cases/"+itoa(id), owner)["test_case"].(map[string]any)["status"]
					if got != want {
						t.Fatalf("case %d status = %v, want %s", id, got, want)
					}
				}
			}
			// A missing or duplicate ID must not delete the valid first item.
			for _, invalid := range [][]int{{ids[0], 999999}, {ids[0], ids[0]}, {}} {
				response := request(t, s, http.MethodPost, endpoint, map[string]any{"ids": invalid}, token)
				if response.Code < 400 {
					t.Fatalf("invalid batch accepted: %d", response.Code)
				}
				assertStatus("in_library")
			}
			response := request(t, s, http.MethodPost, endpoint, map[string]any{"ids": ids}, token)
			if name == "bob" {
				assertProjectFieldStatus(t, response, http.StatusForbidden)
				assertStatus("in_library")
				return
			}
			assertProjectFieldStatus(t, response, http.StatusOK)
			assertStatus("deprecated")
			// Safe to retry the same selection after a lost response.
			assertProjectFieldStatus(t, request(t, s, http.MethodPost, endpoint, map[string]any{"ids": ids}, token), http.StatusOK)
		})
	}
}
