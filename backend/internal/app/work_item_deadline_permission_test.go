package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestWorkItemDateGrantOnExistingLogin(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	const permissions = "/api/v1/projects/1/permissions"
	save := func(dates, edit bool) {
		t.Helper()
		matrix := getJSON(t, s, permissions, admin)["matrix"].(map[string]any)
		changes := map[string]bool{"policy:deadline": dates, "field:update": edit}
		patchJSON(t, s, permissions, map[string]any{"expected_version": matrix["version"], "changes": map[string]any{"member": changes}}, admin)
	}

	parent := postJSON(t, s, "/api/v1/projects/1/tasks", map[string]any{"title": "Parent"}, owner)["task"].(map[string]any)
	for _, name := range []string{"task", "subtask", "bug"} {
		t.Run(name, func(t *testing.T) {
			save(true, true)
			kind := name
			data := map[string]any{"title": name, "assignee_id": 3, "start_date": "2099-08-01", "due_date": "2099-08-12"}
			if name == "subtask" {
				kind = "task"
				data["parent_task_id"] = parent["id"]
			}
			item := postJSON(t, s, "/api/v1/projects/1/"+kind+"s", data, owner)[kind].(map[string]any)
			id := itoa(int(item["id"].(float64)))
			path := "/api/v1/" + kind + "s/" + id
			editPath := path
			if kind == "task" {
				editPath += "/fields"
			}
			base := "/api/v1/date-settings/" + kind + "/" + id + "/"
			read := func(field string) map[string]any {
				t.Helper()
				return getJSON(t, s, base+field, member)["date_setting"].(map[string]any)
			}
			start := read("start_date")
			due := putDateSetting(t, s, base+"due_date", map[string]any{
				"version": read("due_date")["version"], "end_at": "2099-08-12T18:00", "remind_at": "2099-08-12T17:00",
			}, member)

			// Revoke only the date grant while a date picker holds valid versions.
			save(false, true)
			assertDateSettingError(t, s, http.MethodPut, base+"start_date", map[string]any{
				"version": start["version"], "start_at": "2099-08-02T10:00",
			}, member, http.StatusForbidden, "forbidden")
			for _, end := range []string{"2099-08-13T16:00", ""} {
				assertDateSettingError(t, s, http.MethodPut, base+"due_date", map[string]any{
					"version": due["version"], "end_at": end,
				}, member, http.StatusForbidden, "forbidden")
			}
			for _, field := range []string{"start_date", "due_date"} {
				for _, value := range []string{"2099-08-04", ""} {
					payload := map[string]any{"description": "blocked", field: value}
					if kind == "bug" {
						payload["title"] = name
					}
					assertProjectFieldStatus(t, request(t, s, http.MethodPatch, editPath, payload, member), http.StatusForbidden)
				}
			}
			if current := getJSON(t, s, path, owner)[kind].(map[string]any); current["description"] == "blocked" ||
				current["start_date"] != data["start_date"] || current["due_date"] != data["due_date"] {
				t.Fatalf("denied patch changed record: %+v", current)
			}
			payload := map[string]any{"description": "allowed", "start_date": data["start_date"], "due_date": data["due_date"]}
			if kind == "bug" {
				payload["title"] = name
			}
			patchJSON(t, s, editPath, payload, member)
			if current := read("due_date"); current["version"] != due["version"] || current["end_at"] != due["end_at"] || current["remind_at"] != due["remind_at"] {
				t.Fatalf("denied or unrelated edit altered reminder: %+v", current)
			}

			// The dedicated date editor is independent of general field editing.
			save(true, false)
			putDateSetting(t, s, base+"start_date", map[string]any{"version": start["version"], "start_at": "2099-08-02T10:00"}, member)
			putDateSetting(t, s, base+"due_date", map[string]any{"version": due["version"], "end_at": "2099-08-13T10:00"}, member)
			if current := getJSON(t, s, path, owner)[kind].(map[string]any); current["description"] != "allowed" ||
				current["start_date"] != "2099-08-02" || current["due_date"] != "2099-08-13" {
				t.Fatalf("restored edit did not persist: %+v", current)
			}
		})
	}
}
