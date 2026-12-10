package app_test

import (
	"fmt"
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestActivityHistoryPaginationFiltersAndAuthorization(t *testing.T) {
	server := app.NewTestServer()
	alice := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	for i := 0; i < 55; i++ {
		postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{"title": fmt.Sprintf("History %d", i), "type": "development", "priority": "P2"}, alice)
	}
	first := getJSON(t, server, "/api/v1/dashboard/activity?project_id=1&type=task", alice)
	rows := first["activity_logs"].([]any)
	if len(rows) != 50 || first["has_more"] != true {
		t.Fatalf("page length=%d more=%v", len(rows), first["has_more"])
	}
	cursor := int64(first["next_cursor"].(float64))
	second := getJSON(t, server, fmt.Sprintf("/api/v1/dashboard/activity?project_id=1&type=task&before_id=%d", cursor), alice)
	if len(second["activity_logs"].([]any)) < 5 {
		t.Fatal("older history missing")
	}
	for _, row := range second["activity_logs"].([]any) {
		if int64(row.(map[string]any)["id"].(float64)) >= cursor {
			t.Fatal("duplicate page")
		}
	}
	for _, query := range []string{"type=invalid", "from=2026-15-99", "from=2026-10-22&to=2026-07-14", "before_id=-2"} {
		if response := request(t, server, http.MethodGet, "/api/v1/dashboard/activity?project_id=1&"+query, nil, alice); response.Code != 400 {
			t.Fatalf("%s: %d", query, response.Code)
		}
	}
	if response := request(t, server, http.MethodGet, "/api/v1/dashboard/activity?project_id=1", nil, bob); response.Code != 403 {
		t.Fatalf("private history: %d", response.Code)
	}
	if response := request(t, server, http.MethodGet, "/api/v1/dashboard/activity", nil, ""); response.Code != 401 {
		t.Fatalf("unauthenticated: %d", response.Code)
	}
	empty := getJSON(t, server, "/api/v1/dashboard/activity?project_id=1&from=2000-01-01&to=2000-01-01", alice)
	if len(empty["activity_logs"].([]any)) != 0 || empty["has_more"] != false {
		t.Fatal("date filter ignored")
	}
}

func TestMessageCenterRequiresExistingProject(t *testing.T) {
	server := app.NewTestServer()
	admin := login(t, server, "admin", "admin123")
	member := login(t, server, "bob", "bob123")
	postJSON(t, server, "/api/v1/projects/1/tasks", map[string]any{
		"title": "项目删除前的通知", "type": "development", "priority": "P2", "assignee_id": 1,
	}, admin)
	feeds := []struct{ path, key string }{
		{"/api/v1/dashboard/activity", "activity_logs"},
		{"/api/v1/notifications", "notifications"},
	}
	for _, feed := range feeds {
		before := getJSON(t, server, feed.path+"?project_id=1", admin)
		if len(before[feed.key].([]any)) == 0 {
			t.Fatalf("%s: expected data from the active project", feed.path)
		}
	}
	deleteJSON(t, server, "/api/v1/projects/1", admin)
	for _, feed := range feeds {
		t.Run(feed.key, func(t *testing.T) {
			for _, id := range []string{"1", "999999"} {
				path := feed.path + "?project_id=" + id
				if res := request(t, server, http.MethodGet, path, nil, admin); res.Code != http.StatusNotFound {
					t.Errorf("%s: admin got %d, want 404", path, res.Code)
				}
				if res := request(t, server, http.MethodGet, path, nil, member); res.Code != http.StatusForbidden {
					t.Errorf("%s: nonmember got %d, want 403", path, res.Code)
				}
			}
			getJSON(t, server, feed.path, admin)
		})
	}
}
