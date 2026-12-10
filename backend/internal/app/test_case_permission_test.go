package app_test

import (
	"net/http"
	"reflect"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestCasePermissionsFollowSavedMatrix(t *testing.T) {
	s := app.NewTestServer()
	admin := login(t, s, "admin", "admin123")
	owner := login(t, s, "alice", "alice123")
	member := login(t, s, "bob", "bob123")
	membership := postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "tester"}, owner)["member"].(map[string]any)
	created := postJSON(t, s, "/api/v1/projects/1/test-cases", map[string]any{"title": "权限回归", "steps": []map[string]any{{"action": "执行", "expected_result": "通过"}}}, owner)["test_case"].(map[string]any)
	path := "/api/v1/test-cases/" + itoa(int(created["id"].(float64)))
	postJSON(t, s, path+"/submit-review", nil, owner)
	postJSON(t, s, path+"/review", map[string]any{"status": "approved"}, owner)
	postJSON(t, s, path+"/add-to-library", nil, owner)
	original := getJSON(t, s, path, owner)
	permissions := "/api/v1/projects/1/permissions"
	assertGrant := func(token, code string, want bool) {
		t.Helper()
		grants := getJSON(t, s, permissions, token)["effective_permissions"].(map[string]any)
		if grants[code] != want {
			t.Fatalf("%s = %v, want %v", code, grants[code], want)
		}
	}
	save := func(code string, value bool) {
		t.Helper()
		matrix := getJSON(t, s, permissions, admin)["matrix"].(map[string]any)
		patchJSON(t, s, permissions, map[string]any{"expected_version": matrix["version"], "changes": map[string]any{"member": map[string]bool{code: value}}}, admin)
	}
	assign := func(want int) {
		t.Helper()
		response := request(t, s, http.MethodPost, path+"/assign", map[string]any{"assignee_id": 3}, member)
		assertProjectFieldStatus(t, response, want)
	}
	assertGrant(member, "testcase:assign", false)
	assertGrant(owner, "testcase:assign", true)
	assign(http.StatusForbidden)
	save("testcase:assign", true)
	assertGrant(member, "testcase:assign", true)
	copy := postJSON(t, s, path+"/assign", map[string]any{"assignee_id": 3}, member)["test_case"].(map[string]any)
	save("testcase:assign", false)
	assertGrant(member, "testcase:assign", false)
	assign(http.StatusForbidden)
	copyPath := "/api/v1/test-cases/" + itoa(int(copy["id"].(float64))) + "/complete"
	save("testcase:execute", false)
	assertGrant(member, "testcase:execute", false)
	assertProjectFieldStatus(t, request(t, s, http.MethodPost, copyPath, map[string]any{"result": "passed"}, member), http.StatusForbidden)
	save("testcase:execute", true)
	postJSON(t, s, copyPath, map[string]any{"result": "passed"}, member)
	if !reflect.DeepEqual(original, getJSON(t, s, path, owner)) {
		t.Fatal("permission changes mutated original case")
	}
	// Downgrading membership revokes grants even while the session token remains valid.
	patchJSON(t, s, "/api/v1/projects/1/members/"+itoa(int(membership["id"].(float64))), map[string]any{"role": "observer"}, owner)
	assertGrant(member, "testcase:execute", false)
}
