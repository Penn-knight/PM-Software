package app_test

import (
	"project-management-system/backend/internal/app"
	"testing"
)

func TestEnterpriseInvitationRegistration(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	invite := postJSON(t, s, "/api/v1/enterprise/invitations", map[string]any{}, admin)
	created := postJSON(t, s, "/api/v1/enterprise/register", map[string]any{"token": invite["token"], "username": "invited", "display_name": "Invited", "email": "invited@example.local", "password": "123456", "company_role": "super_admin"}, "")["user"].(map[string]any)
	if created["company_role"] != "member" {
		t.Fatal("invitation escalated role")
	}
	login(t, s, "invited", "123456")
}
