package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestListManagementRequiresProjectOwnerOrCompanyAdmin(t *testing.T) {
	s := app.NewTestServer()
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	admin := login(t, s, "admin", "admin123")
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			base := "/api/v1/projects/1/" + kind + "-lists"
			parent := postJSON(t, s, base, map[string]any{"name": "权限父清单", "parent_id": 0}, owner)[kind+"_list"].(map[string]any)
			child := postJSON(t, s, base, map[string]any{"name": "权限子清单", "parent_id": parent["id"]}, admin)[kind+"_list"].(map[string]any)
			for _, parentID := range []any{0, parent["id"]} {
				assertProjectFieldStatus(t, request(t, s, http.MethodPost, base, map[string]any{"name": "成员不能创建", "parent_id": parentID}, member), http.StatusForbidden)
			}
			for _, item := range []map[string]any{parent, child} {
				path := base + "/" + itoa(int(item["id"].(float64)))
				assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path, map[string]any{"name": "成员不能改名"}, member), http.StatusForbidden)
				for index, token := range []string{owner, admin} {
					name := "重命名" + itoa(int(item["id"].(float64))) + itoa(index)
					renamed := patchJSON(t, s, path, map[string]any{"name": name}, token)[kind+"_list"].(map[string]any)
					if renamed["name"] != name || renamed["parent_id"] != item["parent_id"] {
						t.Fatalf("rename must preserve hierarchy: %v", renamed)
					}
				}
			}
			assertProjectFieldStatus(t, request(t, s, http.MethodGet, base, nil, member), http.StatusOK)
			// Creating work items stays available to ordinary members.
			input := map[string]any{"title": "成员仍可以创建工作项", kind + "_list_id": child["id"]}
			assertProjectFieldStatus(t, request(t, s, http.MethodPost, "/api/v1/projects/1/"+kind+"s", input, member), http.StatusCreated)
		})
	}
}
