package app_test

import (
	"net/http"
	"reflect"
	"strings"
	"testing"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/store"
)

func TestProjectInstrumentViews(t *testing.T) {
	data := store.NewMemoryStore()
	user, _ := data.UserByID(2)
	const detail = "only visible in full detail responses"
	if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "task", Description: detail, StartDate: "2026-12-01", DueDate: "2026-12-03"}, user); err != nil {
		t.Fatal(err)
	}
	if _, err := data.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "bug", Description: detail, FoundVersionID: 1, Severity: "critical"}, user); err != nil {
		t.Fatal(err)
	}
	steps := []store.CreateTestCaseStepInput{{Action: detail, ExpectedResult: "ok"}}
	if _, _, err := data.CreateTestCase(store.CreateTestCaseInput{ProjectID: 1, Title: "case", Steps: steps, Priority: "P1", AssigneeID: user.ID}, user); err != nil {
		t.Fatal(err)
	}
	server := app.New(data, auth.NewTokenService("test"), "", nil, nil).Routes()
	token := login(t, server, "alice", "alice123")
	outsider := login(t, server, "bob", "bob123")
	for _, resource := range []string{"tasks", "bugs", "test-cases", "activity-logs"} {
		path := "/api/v1/projects/1/" + resource
		view := path + "?view=instrument"
		if got := request(t, server, http.MethodGet, view, nil, outsider); got.Code != http.StatusForbidden {
			t.Fatalf("%s outsider status %d", view, got.Code)
		}
		if got := request(t, server, http.MethodGet, view, nil, ""); got.Code != http.StatusUnauthorized {
			t.Fatalf("%s anonymous status %d", view, got.Code)
		}
		if got := request(t, server, http.MethodPut, view, nil, token); got.Code != http.StatusMethodNotAllowed {
			t.Fatalf("%s PUT status %d", view, got.Code)
		}
		key := strings.ReplaceAll(resource, "-", "_")
		res := request(t, server, http.MethodGet, view, nil, token)
		if res.Code != http.StatusOK || strings.Contains(res.Body.String(), detail) || strings.Contains(res.Body.String(), "steps_by_test_case") {
			t.Fatalf("%s returned status %d or an unexpected detail field", view, res.Code)
		}
		compact := decodeObject(t, res.Body.Bytes())[key].([]any)
		if resource == "activity-logs" {
			if len(compact) != 1 || compact[0].(map[string]any)["target_type"] != "bug" {
				t.Fatalf("trend includes unrelated history: %v", compact)
			}
			continue
		}
		full := getJSON(t, server, path, token)[key].([]any)
		if len(compact) == 0 || len(compact) != len(full) {
			t.Fatalf("%s compact=%d full=%d", path, len(compact), len(full))
		}
		for i, item := range compact {
			for field, value := range item.(map[string]any) {
				if !reflect.DeepEqual(value, full[i].(map[string]any)[field]) {
					t.Fatalf("%s row %d field %s differs", path, i, field)
				}
			}
		}
		filtered := getJSON(t, server, view+"&q=absent-search-query", token)[key].([]any)
		if len(filtered) != 0 {
			t.Fatalf("%s ignored additional filters", view)
		}
	}
}
