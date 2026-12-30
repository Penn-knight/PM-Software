package app_test

import (
	"testing"
	"time"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/domain"
)

func TestWorkCreationDefaultsAndExplicitClearsOverHTTP(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	location, err := domain.ChinaLocation()
	if err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			path := "/api/v1/projects/1/" + kind + "s"
			item := postJSON(t, server, path, map[string]any{"title": "默认字段"}, token)[kind].(map[string]any)
			if kind == "bug" && item["found_version_id"] != float64(0) {
				t.Fatalf("an omitted version picked a project version: %v", item["found_version_id"])
			}
			created, err := time.Parse(time.RFC3339Nano, item["created_at"].(string))
			if err != nil {
				t.Fatal(err)
			}
			day := created.In(location)
			if item["assignee_id"] != float64(2) || item["start_date"] != day.Format(time.DateOnly) || item["due_date"] != day.AddDate(0, 0, 7).Format(time.DateOnly) {
				t.Fatalf("unexpected defaults in saved %s: %v", kind, item)
			}
			draft := map[string]any{"title": "手动清空", "assignee_id": 0, "start_date": "", "due_date": ""}
			if kind == "bug" {
				draft["type"], draft["platforms"], draft["found_version_id"] = "", []string{}, 0
			}
			item = postJSON(t, server, path, draft, token)[kind].(map[string]any)
			if item["assignee_id"] != float64(0) || item["start_date"] != "" || item["due_date"] != "" {
				t.Fatalf("explicit clear overwritten on %s: %v", kind, item)
			}
			if kind == "bug" {
				platforms, _ := item["platforms"].([]any)
				if item["type"] != "" || len(platforms) != 0 || item["found_version_id"] != float64(0) {
					t.Fatalf("cleared bug options overwritten: %v", item)
				}
			}
		})
	}
}
