package app_test

import (
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestAccountActionsFollowSavedPermissionsAndRealActor(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	permissions := "/api/v1/projects/1/permissions"
	save := func(changes map[string]bool) {
		t.Helper()
		matrix := getJSON(t, s, permissions, admin)["matrix"].(map[string]any)
		patchJSON(t, s, permissions, map[string]any{"expected_version": matrix["version"], "changes": map[string]any{"member": changes}}, admin)
	}
	save(map[string]bool{"task:create": false, "task:assign": false, "bug:assign": false, "project:update": false, "project:delete": false})
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{"title": "denied"}, member), http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, "/api/v1/projects/1", map[string]any{"name": "denied", "code": "DENIED", "status": "active"}, member), http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, s, http.MethodDelete, "/api/v1/projects/1", nil, member), http.StatusForbidden)
	for _, token := range []string{owner, member} {
		projects := getJSON(t, s, "/api/v1/projects", token)["projects"].([]any)
		for _, item := range projects {
			project := item.(map[string]any)
			if project["id"] != float64(1) {
				continue
			}
			wantID, wantGrant := float64(2), true
			if token == member {
				wantID, wantGrant = 3, false
			}
			if project["permission_actor_id"] != wantID || project["effective_permissions"].(map[string]any)["project:update"] != wantGrant {
				t.Fatalf("wrong account permissions: %v", project)
			}
		}
	}
	// Existing login tokens pick up grants and revocations without another login.
	save(map[string]bool{"task:create": true, "project:update": true})
	patchJSON(t, s, "/api/v1/projects/1", map[string]any{"name": "Allowed edit", "code": "ALLOWED", "status": "active"}, member)
	task := postJSON(t, s, "/api/v1/projects/1/tasks", map[string]any{"title": "Member task"}, member)["task"].(map[string]any)
	path := "/api/v1/tasks/" + itoa(int(task["id"].(float64)))
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, "/api/v1/projects/1/tasks", map[string]any{"title": "Assignment bypass", "assignee_id": 2}, member), http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path+"/assignee", map[string]any{"assignee_id": 2}, member), http.StatusForbidden)
	save(map[string]bool{"task:assign": true})
	patchJSON(t, s, path+"/assignee", map[string]any{"assignee_id": 2}, member)
	notifications := getJSON(t, s, "/api/v1/notifications?project_id=1", owner)["notifications"].([]any)
	found := false
	for _, item := range notifications {
		n := item.(map[string]any)
		if n["target_type"] == "task" && n["target_id"] == task["id"] {
			found = true
			if n["actor_id"] != float64(3) || n["actor"].(map[string]any)["id"] != float64(3) {
				t.Fatalf("receiver was mistaken for actor: %v", n)
			}
		}
	}
	if !found {
		t.Fatal("assignment notification missing")
	}
	activity := getJSON(t, s, "/api/v1/dashboard/activity?project_id=1&type=task", owner)["activity_logs"].([]any)
	found = false
	for _, item := range activity {
		log := item.(map[string]any)
		if log["target_id"] == task["id"] && log["action"] == "assignee_changed" {
			found = true
			if log["actor_id"] != float64(3) {
				t.Fatalf("incorrect activity actor: %v", log)
			}
		}
	}
	if !found {
		t.Fatal("assignment activity missing")
	}
	save(map[string]bool{"task:assign": false})
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path+"/assignee", map[string]any{"assignee_id": 3}, member), http.StatusForbidden)
}

func TestWorkItemAssignmentGrantsOnExistingLogin(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)
	const permissions = "/api/v1/projects/1/permissions"
	save := func(t *testing.T, changes map[string]bool) {
		t.Helper()
		matrix := getJSON(t, s, permissions, admin)["matrix"].(map[string]any)
		patchJSON(t, s, permissions, map[string]any{"expected_version": matrix["version"], "changes": map[string]any{"member": changes}}, admin)
	}
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			create := func(kind string) string {
				data := postJSON(t, s, "/api/v1/projects/1/"+kind+"s", map[string]any{"title": "original", "assignee_id": 3}, owner)[kind].(map[string]any)
				return "/api/v1/" + kind + "s/" + itoa(int(data["id"].(float64)))
			}
			other, composite := "bug", "/fields"
			if kind == "bug" {
				other, composite = "task", "/status"
			}
			path, otherPath := create(kind), create(other)
			save(t, map[string]bool{kind + ":assign": false})
			deny := func(method, suffix string, data map[string]any) {
				t.Helper()
				assertProjectFieldStatus(t, request(t, s, method, path+suffix, data, member), http.StatusForbidden)
			}
			for _, id := range []int{0, 2} {
				deny(http.MethodPatch, "/assignee", map[string]any{"assignee_id": id})
				deny(http.MethodPost, "/assign", map[string]any{"assignee_id": id})
				deny(http.MethodPatch, "", map[string]any{"title": "blocked", "assignee_id": id})
				combined := map[string]any{"assignee_id": id}
				if kind == "task" {
					combined["description"] = "blocked"
				} else {
					combined["status"] = "assigned"
				}
				deny(http.MethodPatch, composite, combined)
			}
			deny(http.MethodPatch, "", map[string]any{"title": "blocked", "assignee_id": nil})
			before := getJSON(t, s, path, member)[kind].(map[string]any)
			if before["assignee_id"] != float64(3) || before["title"] != "original" || before["description"] == "blocked" || before["status"] == "assigned" {
				t.Fatalf("partial mutation despite denial: %v", before)
			}
			for _, data := range []map[string]any{{"title": "omitted"}, {"title": "unchanged", "assignee_id": 3}} {
				updated := patchJSON(t, s, path, data, member)[kind].(map[string]any)
				if updated["assignee_id"] != float64(3) || updated["title"] != data["title"] {
					t.Fatalf("unrelated edit changed assignment: %v", updated)
				}
			}
			patchJSON(t, s, otherPath+"/assignee", map[string]any{"assignee_id": 2}, member)
			save(t, map[string]bool{kind + ":assign": true, "field:update": false})
			deny(http.MethodPatch, "/assignee", map[string]any{"assignee_id": 2})
			deny(http.MethodPatch, "", map[string]any{"title": "blocked", "assignee_id": 2})
			save(t, map[string]bool{"field:update": true})
			patchJSON(t, s, path+"/assignee", map[string]any{"assignee_id": 0}, member)
			updated := patchJSON(t, s, path, map[string]any{"title": "restored", "assignee_id": 2}, member)[kind].(map[string]any)
			if updated["assignee_id"] != float64(2) || updated["title"] != "restored" {
				t.Fatalf("restored assignment failed: %v", updated)
			}
		})
	}
}
