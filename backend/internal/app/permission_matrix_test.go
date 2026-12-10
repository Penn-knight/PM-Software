package app_test

import (
	"encoding/json"
	"net/http"
	"project-management-system/backend/internal/app"
	"testing"
)

func TestPermissionMatrixHTTPRoundtrip(t *testing.T) {
	server := app.NewTestServer()
	token := login(t, server, "admin", "admin123")
	path := "/api/v1/projects/1/permissions"
	assertProjectFieldStatus(t, request(t, server, http.MethodGet, path, nil, ""), http.StatusUnauthorized)
	body := map[string]any{"expected_version": 1, "changes": map[string]any{"member": map[string]bool{"task:create": false}}}
	saved := request(t, server, http.MethodPatch, path, body, token)
	assertProjectFieldStatus(t, saved, http.StatusOK)
	read := request(t, server, http.MethodGet, path, nil, token)
	assertProjectFieldStatus(t, read, http.StatusOK)
	var result struct {
		Permissions []map[string]string
		Rules       []map[string]string
		Matrix      struct {
			Version int
			Grants  map[string]map[string]bool
		}
	}
	if err := json.Unmarshal(read.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Matrix.Version != 2 || result.Matrix.Grants["member"]["task:create"] {
		t.Fatal("saved permissions not restored")
	}
	if len(result.Rules) == 0 {
		t.Fatal("contextual permission rules missing")
	}
	for _, permission := range result.Permissions {
		if permission["code"] == "bug:verify" || permission["code"] == "project:create" {
			t.Fatalf("ineffective project toggle exposed: %v", permission)
		}
		if permission["code"] == "task:update" && permission["name"] != "删除任务" {
			t.Fatal("task deletion permission mislabeled as editing")
		}
	}
	retired := map[string]any{"expected_version": 2, "changes": map[string]any{"member": map[string]bool{"bug:verify": true}}}
	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, path, retired, token), http.StatusBadRequest)
	body["expected_version"] = 2
	body["changes"] = map[string]any{"super_admin": map[string]bool{"task:create": false}}
	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, path, body, token), http.StatusForbidden)
	memberToken := login(t, server, "bob", "bob123")
	body["changes"] = map[string]any{"member": map[string]bool{"task:create": true}}
	assertProjectFieldStatus(t, request(t, server, http.MethodPatch, path, body, memberToken), http.StatusForbidden)
}
