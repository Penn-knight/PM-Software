package app_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestProjectFieldConfigurationHTTPContract(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	ownerToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	path := "/api/v1/projects/1/field-configurations"
	guest := postJSON(t, server, "/api/v1/users", map[string]any{
		"username": "guest-field", "display_name": "Guest", "email": "guest-field@example.local", "password": "guest123", "company_role": "guest",
	}, adminToken)["user"].(map[string]any)
	guestToken := login(t, server, "guest-field", "guest123")

	unauthenticated := request(t, server, http.MethodGet, path, nil, "")
	assertProjectFieldStatus(t, unauthenticated, http.StatusUnauthorized)
	outsider := request(t, server, http.MethodGet, path, nil, bobToken)
	assertProjectFieldStatus(t, outsider, http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, server, http.MethodGet, path, nil, guestToken), http.StatusForbidden)
	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, path+"/task/priority", map[string]any{"expected_version": 1, "options": []any{}}, guestToken), http.StatusForbidden)
	if guest["company_role"] != "guest" {
		t.Fatalf("guest setup = %#v", guest)
	}

	member := postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "product"}, ownerToken)["member"].(map[string]any)
	memberID := int(member["id"].(float64))
	listed := request(t, server, http.MethodGet, path, nil, bobToken)
	assertProjectFieldStatus(t, listed, http.StatusOK)
	if got := listed.Header().Get("Content-Type"); got != "application/json; charset=utf-8" {
		t.Fatalf("Content-Type = %q", got)
	}
	var listEnvelope map[string]any
	if err := json.Unmarshal(listed.Body.Bytes(), &listEnvelope); err != nil {
		t.Fatal(err)
	}
	configurations := listEnvelope["field_configurations"].([]any)
	if len(configurations) != 8 {
		t.Fatalf("field configurations = %d, want 8", len(configurations))
	}
	priority := findProjectFieldConfiguration(t, configurations, "task", "priority")
	options := append([]any(nil), priority["options"].([]any)...)
	options = append(options, map[string]any{"id": "", "label": "Custom", "color": "pink", "position": len(options), "active": true, "built_in": false})

	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, path+"/task/priority", map[string]any{"expected_version": 1, "options": options}, bobToken), http.StatusForbidden)
	updatedResponse := request(t, server, http.MethodPatch, path+"/task/priority", map[string]any{"expected_version": 1, "options": options}, ownerToken)
	assertProjectFieldStatus(t, updatedResponse, http.StatusOK)
	var updatedEnvelope map[string]any
	if err := json.Unmarshal(updatedResponse.Body.Bytes(), &updatedEnvelope); err != nil {
		t.Fatal(err)
	}
	updated := updatedEnvelope["field_configuration"].(map[string]any)
	if updated["version"] != float64(2) {
		t.Fatalf("version = %v, want 2", updated["version"])
	}
	generatedID := updated["options"].([]any)[len(options)-1].(map[string]any)["id"]
	if generatedID == "" {
		t.Fatal("custom option id was not generated")
	}

	stale := request(t, server, http.MethodPatch, path+"/task/priority", map[string]any{"expected_version": 1, "options": options}, adminToken)
	assertProjectFieldStatus(t, stale, http.StatusConflict)
	var conflict map[string]any
	if err := json.Unmarshal(stale.Body.Bytes(), &conflict); err != nil {
		t.Fatal(err)
	}
	if conflict["error"] != "version conflict" || !reflect.DeepEqual(conflict["field_configuration"], updated) {
		t.Fatalf("conflict payload = %#v, want current %#v", conflict, updated)
	}
	conflictCurrent := conflict["field_configuration"].(map[string]any)
	conflictCurrent["options"].([]any)[len(options)-1].(map[string]any)["label"] = "mutated response"
	persisted := findProjectFieldConfiguration(t, getJSON(t, server, path, ownerToken)["field_configurations"].([]any), "task", "priority")
	if persisted["options"].([]any)[len(options)-1].(map[string]any)["label"] != "Custom" {
		t.Fatalf("mutating response changed persisted configuration: %#v", persisted)
	}

	for _, role := range []string{"developer", "tester", "observer"} {
		patchJSON(t, server, "/api/v1/projects/1/members/"+itoa(memberID), map[string]any{"role": role}, ownerToken)
		denied := request(t, server, http.MethodPatch, path+"/task/priority", map[string]any{"expected_version": 2, "options": updated["options"]}, bobToken)
		assertProjectFieldStatus(t, denied, http.StatusForbidden)
		assertProjectFieldStatus(t, request(t, server, http.MethodGet, path, nil, bobToken), http.StatusOK)
	}

	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, path+"/task/priority", map[string]any{"expected_version": 2, "options": updated["options"]}, ownerToken), http.StatusOK)
	latest := getJSON(t, server, path, ownerToken)["field_configurations"].([]any)
	latestPriority := findProjectFieldConfiguration(t, latest, "task", "priority")
	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, path+"/task/priority", map[string]any{"expected_version": latestPriority["version"], "options": latestPriority["options"]}, adminToken), http.StatusOK)

	assertProjectFieldStatus(t, request(t, server, http.MethodGet, "/api/v1/projects/999/field-configurations", nil, adminToken), http.StatusNotFound)
	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, "/api/v1/projects/999/field-configurations/task/priority", map[string]any{"expected_version": 1, "options": priority["options"]}, adminToken), http.StatusNotFound)
	second := postJSON(t, server, "/api/v1/projects", map[string]any{"name": "Field isolation", "code": "FIELDISO"}, adminToken)["project"].(map[string]any)
	secondID := int(second["id"].(float64))
	secondConfigurations := getJSON(t, server, "/api/v1/projects/"+itoa(secondID)+"/field-configurations", adminToken)["field_configurations"].([]any)
	secondPriority := findProjectFieldConfiguration(t, secondConfigurations, "task", "priority")
	if secondPriority["version"] != float64(1) || len(secondPriority["options"].([]any)) != len(priority["options"].([]any)) {
		t.Fatalf("second project leaked first project settings: %#v", secondPriority)
	}
	assertProjectFieldStatus(t, request(t, server, http.MethodGet, "/api/v1/projects/"+itoa(secondID)+"/field-configurations", nil, bobToken), http.StatusForbidden)
}

func TestProjectFieldConfigurationRejectsInvalidRequests(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "alice", "alice123")
	base := "/api/v1/projects/1/field-configurations"
	current := findProjectFieldConfiguration(t, getJSON(t, server, base, token)["field_configurations"].([]any), "task", "priority")
	validOptions := current["options"]

	invalidBodies := []string{
		`{"expected_version":1,"options":[],"unknown":true}`,
		`{"expected_version":1,"options":[]} {}`,
		`{"options":[]}`,
		`{"expected_version":null,"options":[]}`,
		`{"expected_version":-1,"options":[]}`,
		`{"expected_version":1}`,
		`{"expected_version":1,"options":null}`,
		`{"expected_version":"1","options":[]}`,
	}
	for _, body := range invalidBodies {
		req := httptest.NewRequest(http.MethodPatch, base+"/task/priority", bytes.NewBufferString(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		resp := httptest.NewRecorder()
		server.ServeHTTP(resp, req)
		assertProjectFieldStatus(t, resp, http.StatusBadRequest)
	}

	for _, custom := range []map[string]any{
		{"id": "", "label": "", "color": "pink", "position": len(validOptions.([]any)), "active": true, "built_in": false},
		{"id": "", "label": "Invalid color", "color": "#fff", "position": len(validOptions.([]any)), "active": true, "built_in": false},
	} {
		badOptions := append([]any(nil), validOptions.([]any)...)
		badOptions = append(badOptions, custom)
		assertProjectFieldStatus(t, request(t, server, http.MethodPatch, base+"/task/priority", map[string]any{"expected_version": 1, "options": badOptions}, token), http.StatusBadRequest)
	}

	for _, path := range []string{
		base + "/TASK/priority",
		base + "/task/unknown",
		base + "/unknown/priority",
		base + "/task",
		base + "/task/priority/extra",
		base + "/task/priority/",
		base + "/task%2Fbug/priority",
	} {
		assertProjectFieldStatus(t, request(t, server, http.MethodPatch, path, map[string]any{"expected_version": 1, "options": validOptions}, token), http.StatusBadRequest)
	}
	assertProjectFieldStatus(t, request(t, server, http.MethodGet, base+"/", nil, token), http.StatusBadRequest)

	for _, tc := range []struct{ method, path, allow string }{
		{http.MethodPost, base, http.MethodGet},
		{http.MethodGet, base + "/task/priority", http.MethodPatch},
	} {
		resp := request(t, server, tc.method, tc.path, nil, token)
		assertProjectFieldStatus(t, resp, http.StatusMethodNotAllowed)
		if resp.Header().Get("Allow") != tc.allow {
			t.Fatalf("Allow = %q, want %q", resp.Header().Get("Allow"), tc.allow)
		}
	}

	validBody, err := json.Marshal(map[string]any{"expected_version": 1, "options": validOptions})
	if err != nil {
		t.Fatal(err)
	}
	oversized := string(validBody) + strings.Repeat(" ", 300*1024)
	oversizedRequest := httptest.NewRequest(http.MethodPatch, base+"/task/priority", strings.NewReader(oversized))
	oversizedRequest.Header.Set("Authorization", "Bearer "+token)
	oversizedResponse := httptest.NewRecorder()
	server.ServeHTTP(oversizedResponse, oversizedRequest)
	assertProjectFieldStatus(t, oversizedResponse, http.StatusBadRequest)

	maximumOptions := append([]any(nil), validOptions.([]any)...)
	for index := len(maximumOptions); index < 100; index++ {
		maximumOptions = append(maximumOptions, map[string]any{
			"id": "", "label": "自定义-" + itoa(index), "color": "pink", "position": index, "active": true,
		})
	}
	maximum := request(t, server, http.MethodPatch, base+"/task/priority", map[string]any{"expected_version": 1, "options": maximumOptions}, token)
	assertProjectFieldStatus(t, maximum, http.StatusOK)
}

func TestProjectFieldConfigurationRejectsEncodedSlashAliases(t *testing.T) {
	for _, escapedSlash := range []string{"%2F", "%2f"} {
		t.Run(escapedSlash, func(t *testing.T) {
			server := app.NewTestServer()
			token := login(t, server, "alice", "alice123")
			base := "/api/v1/projects/1/field-configurations"
			priority := findProjectFieldConfiguration(t, getJSON(t, server, base, token)["field_configurations"].([]any), "task", "priority")
			response := request(t, server, http.MethodPatch, base+"/task"+escapedSlash+"priority", map[string]any{
				"expected_version": 1,
				"options":          priority["options"],
			}, token)
			assertProjectFieldStatus(t, response, http.StatusBadRequest)
			unchanged := findProjectFieldConfiguration(t, getJSON(t, server, base, token)["field_configurations"].([]any), "task", "priority")
			if unchanged["version"] != float64(1) {
				t.Fatalf("encoded slash updated version to %v", unchanged["version"])
			}
			assertProjectFieldStatus(t, request(t, server, http.MethodPatch, base+"/task/priority", map[string]any{
				"expected_version": 1,
				"options":          priority["options"],
			}, token), http.StatusOK)
		})
	}
}

func TestProjectFieldConfigurationRejectsDisabledActors(t *testing.T) {
	server := app.NewTestServer()
	adminToken := login(t, server, "admin", "admin123")
	ownerToken := login(t, server, "alice", "alice123")
	bobToken := login(t, server, "bob", "bob123")
	secondAdmin := postJSON(t, server, "/api/v1/users", map[string]any{
		"username": "field-admin-2", "display_name": "Field Admin 2", "email": "field-admin-2@example.local", "password": "admin2123", "company_role": "admin",
	}, adminToken)["user"].(map[string]any)
	secondAdminToken := login(t, server, "field-admin-2", "admin2123")
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "product"}, ownerToken)
	base := "/api/v1/projects/1/field-configurations"
	priority := findProjectFieldConfiguration(t, getJSON(t, server, base, secondAdminToken)["field_configurations"].([]any), "task", "priority")
	assertProjectFieldStatus(t, request(t, server, http.MethodGet, base, nil, ownerToken), http.StatusOK)
	assertProjectFieldStatus(t, request(t, server, http.MethodGet, base, nil, bobToken), http.StatusOK)

	for _, actor := range []struct {
		id    int
		token string
	}{
		{id: 1, token: adminToken},
		{id: 2, token: ownerToken},
		{id: 3, token: bobToken},
	} {
		patchJSON(t, server, "/api/v1/users/"+itoa(actor.id)+"/status", map[string]any{"status": "disabled"}, secondAdminToken)
		assertProjectFieldStatus(t, request(t, server, http.MethodGet, base, nil, actor.token), http.StatusUnauthorized)
		assertProjectFieldStatus(t, request(t, server, http.MethodPatch, base+"/task/priority", map[string]any{
			"expected_version": 1,
			"options":          priority["options"],
		}, actor.token), http.StatusUnauthorized)
	}

	if secondAdmin["status"] != "active" {
		t.Fatalf("second admin setup = %#v", secondAdmin)
	}
	unchanged := findProjectFieldConfiguration(t, getJSON(t, server, base, secondAdminToken)["field_configurations"].([]any), "task", "priority")
	if unchanged["version"] != float64(1) {
		t.Fatalf("disabled actor changed version to %v", unchanged["version"])
	}
}

func findProjectFieldConfiguration(t *testing.T, configurations []any, target, key string) map[string]any {
	t.Helper()
	for _, raw := range configurations {
		configuration := raw.(map[string]any)
		if configuration["target"] == target && configuration["field_key"] == key {
			return configuration
		}
	}
	t.Fatalf("missing %s/%s configuration", target, key)
	return nil
}

func assertProjectFieldStatus(t *testing.T, response *httptest.ResponseRecorder, want int) {
	t.Helper()
	if response.Code != want {
		t.Fatalf("status = %d, want %d; body = %s", response.Code, want, response.Body.String())
	}
}
