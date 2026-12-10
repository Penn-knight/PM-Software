package app_test

import (
	"net/http"
	"strconv"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestProjectAdminRoleCreateEditAndLogin(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	payload := map[string]any{"username": "projectmanager", "display_name": "项目管理员", "email": "pm@example.local", "password": "123456", "company_role": "project_admin"}
	created := postJSON(t, s, "/api/v1/users", payload, admin)["user"].(map[string]any)
	if created["company_role"] != "project_admin" {
		t.Fatal("project admin role was not saved")
	}
	token := login(t, s, "projectmanager", "123456")
	if response := request(t, s, http.MethodGet, "/api/v1/users", nil, token); response.Code != http.StatusForbidden {
		t.Fatalf("project administrator unexpectedly has company admin access: %d", response.Code)
	}
	path := "/api/v1/users/" + strconv.Itoa(int(created["id"].(float64)))
	delete(payload, "password")
	for _, role := range []string{"member", "project_admin"} {
		payload["company_role"] = role
		updated := patchJSON(t, s, path, payload, admin)["user"].(map[string]any)
		if updated["company_role"] != role {
			t.Fatalf("updated role = %v, want %s", updated["company_role"], role)
		}
	}
}
