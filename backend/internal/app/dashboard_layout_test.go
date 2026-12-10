package app_test

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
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
	card := store.DashboardCard{ID: "progress-1", Type: "task-progress", W: 5, H: 4}
	second := store.DashboardCard{ID: "progress-2", Type: "task-progress", X: 5, W: 7, H: 4}
	save := func(actor string, expected int, cards []store.DashboardCard, status int) {
		t.Helper()
		response := request(t, handler, http.MethodPut, path, map[string]any{"expected_version": expected, "cards": cards}, actor)
		if response.Code != status {
			t.Fatalf("save got %d want %d: %s", response.Code, status, response.Body.String())
		}
	}
	for _, token := range []string{admin, owner} {
		initial := getJSON(t, handler, path, token)
		if initial["version"] != float64(0) || initial["cards"] != nil || initial["can_edit"] != true {
			t.Fatalf("unexpected default: %v", initial)
		}
	}
	if r := request(t, handler, http.MethodGet, path, nil, ""); r.Code != http.StatusUnauthorized {
		t.Fatal("anonymous GET:", r.Code)
	}
	if r := request(t, handler, http.MethodGet, path, nil, other); r.Code != http.StatusForbidden {
		t.Fatal("nonmember GET:", r.Code)
	}
	save(other, 0, []store.DashboardCard{card}, http.StatusForbidden)
	member, err := s.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: 3, Role: domain.ProjectRoleDeveloper})
	if err != nil {
		t.Fatal(err)
	}
	save(owner, 0, []store.DashboardCard{card, second}, http.StatusOK)
	page := getJSON(t, handler, path, other)
	if page["can_edit"] != false || page["version"] != float64(1) || len(page["cards"].([]any)) != 2 {
		t.Fatalf("member read: %v", page)
	}
	save(other, 1, []store.DashboardCard{}, http.StatusForbidden)
	bob, _ := s.UserByID(3)
	_, err = s.UpdateUser(3, store.UpdateUserInput{Username: bob.Username, DisplayName: bob.DisplayName, Email: bob.Email, CompanyRole: domain.CompanyRoleProjectAdmin})
	if err != nil {
		t.Fatal(err)
	}
	save(other, 1, []store.DashboardCard{}, http.StatusForbidden)
	save(admin, 0, []store.DashboardCard{}, http.StatusConflict)
	save(admin, 1, []store.DashboardCard{card, card}, http.StatusBadRequest)
	second.X = 4
	save(admin, 1, []store.DashboardCard{card, second}, http.StatusBadRequest)
	second.X = 9
	save(admin, 1, []store.DashboardCard{second}, http.StatusBadRequest)
	second.Type = "unknown"
	second.X = 0
	save(admin, 1, []store.DashboardCard{second}, http.StatusBadRequest)
	save(admin, 1, nil, http.StatusBadRequest)
	if r := request(t, handler, http.MethodPut, path, map[string]any{"cards": []any{}}, admin); r.Code != http.StatusBadRequest {
		t.Fatal("missing version:", r.Code)
	}
	save(admin, 1, []store.DashboardCard{}, http.StatusOK)
	empty := getJSON(t, handler, path, owner)
	if empty["version"] != float64(2) || len(empty["cards"].([]any)) != 0 {
		t.Fatalf("saved empty layout: %v", empty)
	}
	if _, err := s.UpdateProjectMemberRole(1, member.ID, domain.ProjectRoleOwner); err != nil {
		t.Fatal(err)
	}
	save(other, 2, []store.DashboardCard{card}, http.StatusOK)
	if _, err := s.UpdateProjectMemberRole(1, member.ID, domain.ProjectRoleDeveloper); err != nil {
		t.Fatal(err)
	}
	save(other, 3, []store.DashboardCard{}, http.StatusForbidden)
	// A project owner account may view other projects. Ownership of this
	// particular project is required to change its shared cards.
	_, err = s.UpdateUser(bob.ID, store.UpdateUserInput{Username: bob.Username, DisplayName: bob.DisplayName, Email: bob.Email, CompanyRole: domain.CompanyRoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	if getJSON(t, handler, path, other)["can_edit"] != false {
		t.Fatal("unrelated project owner received layout edit permission")
	}
	save(other, 3, []store.DashboardCard{}, http.StatusForbidden)
	t.Run("metric titles belong to individual shared card instances", func(t *testing.T) {
		title := strings.Repeat("📊", 80)
		first := store.DashboardCard{ID: "risk-1", Type: "risk", W: 3, H: 2, Title: " " + title + " "}
		second := store.DashboardCard{ID: "risk-2", Type: "risk", X: 3, W: 3, H: 2}
		cards := []store.DashboardCard{first, second}
		save(owner, 3, cards, http.StatusOK)
		cards[0].Title = title + "项"
		save(owner, 4, cards, http.StatusBadRequest)
		cards[0].Title = "过期修改"
		save(admin, 3, cards, http.StatusConflict)
		save(other, 4, cards, http.StatusForbidden)
		result := getJSON(t, handler, path, other)
		saved := result["cards"].([]any)
		if result["version"] != float64(4) || saved[0].(map[string]any)["title"] != title || saved[1].(map[string]any)["title"] != nil {
			t.Fatalf("read metric titles: %v", result)
		}
		cards[0].Title = "  "
		save(admin, 4, cards, http.StatusOK)
		item := getJSON(t, handler, path, owner)["cards"].([]any)[0].(map[string]any)
		if _, exists := item["title"]; exists {
			t.Fatalf("cleared title should use the default: %v", item)
		}
	})
	adminUser, _ := s.UserByID(1)
	project, err := s.CreateProject(store.CreateProjectInput{Name: "Layout isolation", Code: "LAYOUT_ISOLATION"}, adminUser)
	if err != nil {
		t.Fatal(err)
	}
	another, err := s.DashboardLayout(context.Background(), project.ID, 1)
	if err != nil || another.Version != 0 || another.Cards != nil {
		t.Fatalf("other project: %v %v", another, err)
	}
	// Two editors racing to initialize a project cannot overwrite one another.
	results := make(chan error, 2)
	for range 2 {
		go func() {
			_, err := s.SaveDashboardLayout(context.Background(), project.ID, 1, 0, []store.DashboardCard{card})
			results <- err
		}()
	}
	first, last := <-results, <-results
	if !(first == nil && errors.Is(last, store.ErrVersionConflict) || last == nil && errors.Is(first, store.ErrVersionConflict)) {
		t.Fatalf("concurrent first saves: %v, %v", first, last)
	}
}
