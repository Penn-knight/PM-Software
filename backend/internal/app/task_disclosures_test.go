package app_test

import (
	"net/http"
	"os"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/store"
)

func TestTaskDisclosuresByAccountAndProject(t *testing.T) {
	testTaskDisclosures(t, store.NewMemoryStore())
}

func TestTaskDisclosuresMySQL(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_TASK_DISCLOSURE_TEST_DSN")
	if dsn == "" {
		t.Skip("requires a disposable database with demo fixtures")
	}
	data, err := store.NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	testTaskDisclosures(t, data)
}

func testTaskDisclosures(t *testing.T, data store.Store) {
	t.Helper()
	server := app.New(data, auth.NewTokenService("disclosure-test"), "", nil, nil).Routes()
	alice := login(t, server, "alice", "alice123")
	bob := login(t, server, "bob", "bob123")
	const endpoint = "/api/v1/projects/1/task-disclosures"
	put := func(token, kind string, list, item int, expanded bool) {
		t.Helper()
		res := request(t, server, http.MethodPut, endpoint, map[string]any{"kind": kind, "list_id": list, "item_id": item, "expanded": expanded}, token)
		if res.Code != http.StatusNoContent {
			t.Fatalf("save: %d %s", res.Code, res.Body.String())
		}
	}
	check := func(token string, count int) {
		t.Helper()
		result := getJSON(t, server, endpoint, token)["expanded"].([]any)
		if len(result) != count {
			t.Fatalf("want %d expanded, got %v", count, result)
		}
	}
	check(alice, 0)
	if r := request(t, server, "GET", endpoint, nil, bob); r.Code != http.StatusForbidden {
		t.Fatal(r.Code)
	}
	postJSON(t, server, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, alice)
	put(alice, "group", 11, 3, true)
	put(alice, "group", 11, 3, true)
	put(alice, "parent", 0, 3, true)
	put(alice, "group", 12, 3, true)
	check(alice, 3)
	check(bob, 0)
	put(bob, "parent", 0, 3, false)
	put(alice, "group", 11, 3, false)
	check(login(t, server, "alice", "alice123"), 2)
	otherProject, err := data.ExpandedTaskDisclosures(2, 2)
	if err != nil || len(otherProject) != 0 {
		t.Fatalf("other project: %v %v", otherProject, err)
	}
	if r := request(t, server, "PUT", endpoint, map[string]any{"kind": "parent", "item_id": 3}, bob); r.Code != http.StatusBadRequest {
		t.Fatal(r.Code)
	}
}
