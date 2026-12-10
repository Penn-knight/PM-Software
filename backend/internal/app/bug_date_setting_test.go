package app_test

import (
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestBugSharedDateSettingHTTP(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "Bug shared date", "assignee_id": 2, "start_date": "2099-09-01", "due_date": "2099-09-30"}, owner)["bug"].(map[string]any)
	id := itoa(int(created["id"].(float64)))
	path := "/api/v1/date-settings/bug/" + id + "/due_date"
	legacy := getJSON(t, server, path, owner)["date_setting"].(map[string]any)
	if legacy["end_at"] != "2099-09-30T00:00:00+08:00" {
		t.Fatalf("legacy: %v", legacy)
	}
	saved := putDateSetting(t, server, path, map[string]any{"end_at": "2099-09-12T18:30", "remind_at": "2099-09-12T09:00", "version": 0}, owner)
	if saved["end_at"] != "2099-09-12T18:30:00+08:00" || saved["version"] != float64(1) {
		t.Fatalf("save: %v", saved)
	}
	got := getJSON(t, server, "/api/v1/bugs/"+id, owner)["bug"].(map[string]any)
	if got["due_date"] != "2099-09-12" {
		t.Fatalf("business date: %v", got)
	}
	assertDateSettingError(t, server, http.MethodPut, path, map[string]any{"version": 0}, owner, http.StatusConflict, "date_setting_conflict")
	assertDateSettingError(t, server, http.MethodPut, path, map[string]any{"version": 1}, outsider, http.StatusForbidden, "forbidden")
	putDateSetting(t, server, "/api/v1/date-settings/bug/"+id+"/start_date", map[string]any{"start_at": "2099-09-13T09:00", "version": 0}, owner)
	cleared := putDateSetting(t, server, path, map[string]any{"version": 1}, owner)
	if cleared["end_at"] != "" || cleared["remind_at"] != "" {
		t.Fatalf("clear: %v", cleared)
	}
}

func TestBugCompletionDateHTTP(t *testing.T) {
	server := app.NewTestServer()
	owner := login(t, server, "alice", "alice123")
	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "Completion HTTP", "assignee_id": 2}, owner)["bug"].(map[string]any)
	id := itoa(int(created["id"].(float64)))
	path := "/api/v1/date-settings/bug/" + id + "/closed_at"
	getJSON(t, server, path, owner)
	saved := putDateSetting(t, server, path, map[string]any{"end_at": "2099-09-12T18:30", "version": 0}, owner)
	if saved["end_at"] != "2099-09-12T18:30:00+08:00" {
		t.Fatalf("save: %v", saved)
	}
	got := getJSON(t, server, "/api/v1/bugs/"+id, owner)["bug"].(map[string]any)
	if got["closed_at"] != saved["end_at"] {
		t.Fatalf("detail: %v", got)
	}
	getJSON(t, server, path, owner)
	cleared := putDateSetting(t, server, path, map[string]any{"version": 1}, owner)
	if cleared["end_at"] != "" {
		t.Fatalf("clear: %v", cleared)
	}
}
