package app_test

import (
	"net/http"
	"os"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestDashboardLayout(t *testing.T) {
	testDashboardLayout(t, store.NewMemoryStore())
}

func TestDashboardLayoutMySQL(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_DASHBOARD_LAYOUT_TEST_DSN")
	if dsn == "" {
		t.Skip("requires a fresh disposable demo database")
	}
	s, err := store.NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	testDashboardLayout(t, s)
}

func testDashboardLayout(t *testing.T, s store.Store) {
	t.Helper()
	handler := app.New(s, auth.NewTokenService("layout-test"), "", nil, nil).Routes()
	creator := login(t, handler, "admin", "admin123")
	postJSON(t, handler, "/api/v1/users", map[string]any{"username": "layout-super", "display_name": "Layout admin", "email": "layout-super@example.local", "password": "123456", "company_role": "super_admin"}, creator)
	admin := login(t, handler, "layout-super", "123456")
	owner := login(t, handler, "alice", "alice123")
	other := login(t, handler, "bob", "bob123")
	const path = "/api/v1/projects/1/dashboard-layout"
	if r := request(t, handler, http.MethodGet, path, nil, ""); r.Code != http.StatusUnauthorized {
		t.Fatal("anonymous GET:", r.Code)
	}
	if r := request(t, handler, http.MethodGet, path, nil, other); r.Code != http.StatusForbidden {
		t.Fatal("nonmember GET:", r.Code)
	}
	if _, err := s.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}

	payload := map[string]any{
		"expected_version": 0,
		"cards":            []store.DashboardCard{{ID: "progress-1", Type: "task-progress", W: 5, H: 4}},
	}
	for _, actor := range []string{admin, owner, other} {
		r := request(t, handler, http.MethodPut, path, payload, actor)
		if r.Code != http.StatusMethodNotAllowed || r.Header().Get("Allow") != http.MethodGet {
			t.Fatalf("unexpected write response: %d Allow=%q", r.Code, r.Header().Get("Allow"))
		}
		layout := getJSON(t, handler, path, actor)
		if layout["version"] != float64(0) || layout["cards"] != nil || layout["can_edit"] != false {
			t.Fatalf("expected read-only default layout: %v", layout)
		}
	}
}
