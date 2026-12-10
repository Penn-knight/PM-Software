package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestProjectCreateCapabilityMatchesAuthenticatedAccount(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	member := login(t, s, "bob", "bob123")
	for _, tc := range []struct {
		token   string
		allowed bool
	}{{admin, true}, {member, false}} {
		result := getJSON(t, s, "/api/v1/projects", tc.token)
		if result["permission_actor_id"] == nil || result["account_permissions"].(map[string]any)["project:create"] != tc.allowed {
			t.Fatalf("wrong account capability: %v", result)
		}
		status := http.StatusForbidden
		if tc.allowed {
			status = http.StatusCreated
		}
		assertProjectFieldStatus(t, request(t, s, http.MethodPost, "/api/v1/projects", map[string]any{"name": "Permission check", "code": "CREATE-CHECK"}, tc.token), status)
	}
}
