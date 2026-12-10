package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestBugVersionPatchWithExistingReversedDates(t *testing.T) {
	server := app.NewTestServer() // In-process handler; no listening port.
	owner := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	created := postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "历史日期不应阻止版本修改"}, owner)["bug"].(map[string]any)
	id := itoa(int(created["id"].(float64)))
	path := "/api/v1/bugs/" + id
	// Reproduce existing data written through independent date settings.
	putDateSetting(t, server, "/api/v1/date-settings/bug/"+id+"/start_date", map[string]any{"start_at": "2025-11-05T00:00:00+08:00", "version": 0}, owner)
	putDateSetting(t, server, "/api/v1/date-settings/bug/"+id+"/due_date", map[string]any{"end_at": "2025-10-31T00:00:00+08:00", "version": 0}, owner)
	for _, payload := range []map[string]any{
		{"found_version_id": 1},
		{"found_version_id": 0},
		{"found_version_id": 1, "start_date": "2025-11-05", "due_date": "2025-10-31"},
		{"priority": "P1"},
	} {
		updated := patchJSON(t, server, path, payload, owner)["bug"].(map[string]any)
		if version, ok := payload["found_version_id"]; ok && updated["found_version_id"] != float64(version.(int)) {
			t.Fatalf("version was not saved: %v", updated)
		}
		if updated["start_date"] != "2025-11-05" || updated["due_date"] != "2025-10-31" {
			t.Fatalf("unrelated update changed dates: %v", updated)
		}
	}
	denied := request(t, server, http.MethodPatch, path, map[string]any{"found_version_id": 0}, outsider)
	if denied.Code != http.StatusForbidden {
		t.Fatalf("outsider update = %d: %s", denied.Code, denied.Body.String())
	}
	invalid := request(t, server, http.MethodPatch, path, map[string]any{"due_date": "2025-10-30"}, owner)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid changed date = %d: %s", invalid.Code, invalid.Body.String())
	}
	updated := patchJSON(t, server, path, map[string]any{"due_date": "2025-11-06"}, owner)["bug"].(map[string]any)
	if updated["due_date"] != "2025-11-06" {
		t.Fatalf("owner cannot correct dates: %v", updated)
	}
}
