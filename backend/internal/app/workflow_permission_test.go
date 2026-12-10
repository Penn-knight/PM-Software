package app_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestWorkflowPermissionRolesAndPersistence(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	owner := login(t, s, "alice", "alice123")
	product := login(t, s, "bob", "bob123")
	postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "product"}, owner)
	postJSON(t, s, "/api/v1/users", map[string]any{"username": "workflow-super", "display_name": "Workflow administrator", "email": "workflow-super@example.local", "password": "123456", "company_role": "super_admin"}, admin)
	super := login(t, s, "workflow-super", "123456")
	base := "/api/v1/projects/1/field-configurations"
	for _, actor := range []struct {
		name, token string
		allowed     bool
	}{{"enterprise administrator", super, true}, {"admin", admin, true}, {"project owner", owner, true}, {"product member", product, false}} {
		t.Run(actor.name, func(t *testing.T) {
			listed := getJSON(t, s, base, actor.token)
			if listed["can_manage_workflow"] != actor.allowed {
				t.Fatalf("capability = %v", listed["can_manage_workflow"])
			}
			for _, target := range []string{"task", "bug"} {
				listed = getJSON(t, s, base, actor.token)
				config := findProjectFieldConfiguration(t, listed["field_configurations"].([]any), target, "status")
				original, err := json.Marshal(config)
				if err != nil {
					t.Fatal(err)
				}
				options := config["options"].([]any)
				first := options[0].(map[string]any)
				// Toggle between an explicit empty rule and self-only rule so every
				// actor submits a real change, including the unauthorized actor.
				if rules, ok := first["allowed_transitions"].([]any); ok && len(rules) == 0 {
					first["allowed_transitions"] = []any{first["id"]}
				} else {
					first["allowed_transitions"] = []any{}
				}
				body := map[string]any{"expected_version": config["version"], "options": options}
				want := http.StatusForbidden
				// Status definitions follow list groups and are read-only for every role.
				assertProjectFieldStatus(t, request(t, s, http.MethodPatch, base+"/"+target+"/status", body, actor.token), want)
				fresh := findProjectFieldConfiguration(t, getJSON(t, s, base, owner)["field_configurations"].([]any), target, "status")
				version := config["version"].(float64)

				if fresh["version"] != version {
					t.Fatalf("saved version = %v, want %v", fresh["version"], version)
				}
				unchanged, err := json.Marshal(fresh)
				if err != nil {
					t.Fatal(err)
				}
				if string(unchanged) != string(original) {
					t.Fatal("rejected status edit changed stored configuration")
				}
			}
		})
	}
	// A member also cannot rename the read-only status definition.
	config := findProjectFieldConfiguration(t, getJSON(t, s, base, product)["field_configurations"].([]any), "task", "status")
	options := config["options"].([]any)
	options[0].(map[string]any)["label"] = "新的待办名称"
	assertProjectFieldStatus(t, request(t, s, http.MethodPatch, base+"/task/status", map[string]any{"expected_version": config["version"], "options": options}, product), http.StatusForbidden)
	permissions := getJSON(t, s, "/api/v1/projects/1/permissions", owner)
	grants := permissions["matrix"].(map[string]any)["grants"].(map[string]any)
	for _, role := range []string{"super_admin", "admin", "project_admin", "member", "guest"} {
		if grants[role].(map[string]any)["admin:workflow"] != (role == "super_admin" || role == "admin") {
			t.Fatalf("wrong workflow grant for %s", role)
		}
	}
}
