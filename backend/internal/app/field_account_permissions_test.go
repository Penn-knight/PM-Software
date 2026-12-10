package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestFieldCapabilitiesFollowAccountAndProjectRole(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	membership := postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)["member"].(map[string]any)
	memberPath := "/api/v1/projects/1/members/" + itoa(int(membership["id"].(float64)))
	task := postJSON(t, s, "/api/v1/projects/1/tasks", map[string]any{"title": "Owner task", "assignee_id": 2}, owner)["task"].(map[string]any)
	bug := postJSON(t, s, "/api/v1/projects/1/bugs", map[string]any{"title": "Owner bug", "severity": "major", "priority": "P2", "assignee_id": 2}, owner)["bug"].(map[string]any)
	taskPath := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	bugPath := "/api/v1/bugs/" + itoa(int(bug["id"].(float64)))
	check := func(token string, manage, edit bool) {
		t.Helper()
		projects := getJSON(t, s, "/api/v1/projects", token)["projects"].([]any)
		for _, raw := range projects {
			p := raw.(map[string]any)
			if p["id"] != float64(1) {
				continue
			}
			grants := p["effective_permissions"].(map[string]any)
			for code, want := range map[string]bool{"field:manage": manage, "field:update": edit, "field:reorder": edit} {
				if grants[code] != want {
					t.Fatalf("%s = %v, want %v", code, grants[code], want)
				}
			}
		}
		code := http.StatusOK
		if !edit {
			code = http.StatusForbidden
		}
		assertProjectFieldStatus(t, request(t, s, http.MethodPatch, taskPath+"/fields", map[string]any{"priority": "P1"}, token), code)
		assertProjectFieldStatus(t, request(t, s, http.MethodPatch, taskPath+"/title", map[string]any{"title": "Edited task"}, token), code)
		assertProjectFieldStatus(t, request(t, s, http.MethodPatch, bugPath, map[string]any{"title": "Edited bug", "severity": "major", "priority": "P1", "assignee_id": 2}, token), code)
		assertProjectFieldStatus(t, request(t, s, http.MethodPatch, taskPath+"/assignee", map[string]any{"assignee_id": 2}, token), code)
		assertProjectFieldStatus(t, request(t, s, http.MethodPatch, bugPath+"/assignee", map[string]any{"assignee_id": 2}, token), code)
		for _, target := range []string{"task", "bug"} {
			base := "/api/v1/projects/1/field-configurations"
			cfg := findProjectFieldConfiguration(t, getJSON(t, s, base, token)["field_configurations"].([]any), target, "priority")
			want := http.StatusOK
			if !manage {
				want = http.StatusForbidden
			}
			assertProjectFieldStatus(t, request(t, s, http.MethodPatch, base+"/"+target+"/priority", map[string]any{"expected_version": cfg["version"], "options": cfg["options"]}, token), want)
		}
	}
	check(admin, true, true)
	check(owner, true, true)
	for _, role := range []string{"developer", "tester", "product", "observer"} {
		patchJSON(t, s, memberPath, map[string]any{"role": role}, owner)
		check(member, false, role != "observer")
	}
	// An existing login must see a revoked project role immediately.
	patchJSON(t, s, memberPath, map[string]any{"role": "developer"}, owner)
	check(member, false, true)
	guest := postJSON(t, s, "/api/v1/users", map[string]any{"username": "field-guest", "display_name": "External", "email": "field-guest@example.local", "password": "guest123", "company_role": "guest"}, admin)["user"].(map[string]any)
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": guest["id"], "role": "developer"}, owner)
	check(login(t, s, "field-guest", "guest123"), false, false)
	// Owners/admins can delegate definition management to members.
	permissions := getJSON(t, s, "/api/v1/projects/1/permissions", admin)
	matrix := permissions["matrix"].(map[string]any)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, "/api/v1/projects/1/permissions", map[string]any{"expected_version": matrix["version"], "changes": map[string]any{"member": map[string]bool{"field:manage": true}}}, owner), http.StatusOK)
	check(member, true, true)

}
