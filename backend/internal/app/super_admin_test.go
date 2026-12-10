package app_test

import (
	"net/http/httptest"
	"project-management-system/backend/internal/app"
	"strings"
	"testing"
)

func TestSuperAdminAccessAndDefaultMembership(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	created := postJSON(t, s, "/api/v1/users", map[string]any{"username": "superadmin", "display_name": "超级管理员", "email": "superadmin@example.local", "password": "123456", "company_role": "super_admin"}, admin)["user"].(map[string]any)
	token := login(t, s, "superadmin", "123456")
	projects := getJSON(t, s, "/api/v1/projects", token)["projects"].([]any)
	if len(projects) == 0 {
		t.Fatal("no projects")
	}
	for _, raw := range projects {
		p := raw.(map[string]any)
		id := itoa(int(p["id"].(float64)))
		getJSON(t, s, "/api/v1/projects/"+id+"/tasks", token)
		getJSON(t, s, "/api/v1/projects/"+id+"/bugs", token)
		members := getJSON(t, s, "/api/v1/projects/"+id+"/members", token)["members"].([]any)
		if members[0].(map[string]any)["user_id"] != created["id"] {
			t.Fatal("superadmin must be first member")
		}
		summaries := p["members"].([]any)
		if summaries[0].(map[string]any)["user_id"] != created["id"] {
			t.Fatal("superadmin avatar must be first")
		}
		count := 0
		for _, m := range members {
			if m.(map[string]any)["user_id"] == created["id"] {
				count++
			}
		}
		if count != 1 {
			t.Fatalf("superadmin membership count %d", count)
		}
	}
}

func TestSuperAdminProtectedActions(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	created := postJSON(t, s, "/api/v1/users", map[string]any{"username": "protected-super", "display_name": "超级管理员", "email": "protected@example.local", "password": "123456", "company_role": "super_admin"}, admin)["user"].(map[string]any)
	token := login(t, s, "protected-super", "123456")
	path := "/api/v1/users/" + itoa(int(created["id"].(float64)))
	for _, c := range []struct {
		method, token string
		want          int
	}{{"PATCH", admin, 403}, {"DELETE", admin, 403}, {"DELETE", token, 403}, {"PATCH", token, 200}} {
		req := httptest.NewRequest(c.method, path, strings.NewReader(`{"username":"protected-super","display_name":"更新资料","email":"protected@example.local","company_role":"super_admin"}`))
		req.Header.Set("Authorization", "Bearer "+c.token)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		if w.Code != c.want {
			t.Fatalf("%s got %d want %d: %s", c.method, w.Code, c.want, w.Body.String())
		}
	}
}
