package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type todoViewStore struct {
	store.Store
	reads atomic.Int32
	fail  string
}

func (s *todoViewStore) InstrumentItems(_ context.Context, projectID int64, collection string) ([]store.InstrumentItem, error) {
	s.reads.Add(1)
	if collection == s.fail || projectID != 1 {
		return nil, errors.New("projection unavailable")
	}
	switch collection {
	case "tasks":
		return []store.InstrumentItem{
			{ID: 1, ProjectID: 1, AssigneeID: 2, Status: "done", TaskListID: 7, TaskGroupID: 8, Title: "复核任务", Priority: "P1", DueDate: "2026-12-20"},
			{ID: 2, ProjectID: 1, AssigneeID: 2, Status: "new", TaskListID: 7, TaskGroupID: 9},
			{ID: 3, ProjectID: 1, AssigneeID: 3, Status: "new"},
			{ID: 4, ProjectID: 2, AssigneeID: 2, Status: "new"},
		}, nil
	case "bugs":
		return []store.InstrumentItem{
			{ID: 5, ProjectID: 1, AssigneeID: 3, CreatedBy: 2, Status: "new", BugListID: 7, BugGroupID: 8, BugCode: "100005"},
			{ID: 6, ProjectID: 1, AssigneeID: 2, CreatedBy: 2, Status: "fixed", BugListID: 7, BugGroupID: 9},
			{ID: 7, ProjectID: 1, AssigneeID: 2, CreatedBy: 3, Status: "in_progress"},
		}, nil
	case "test_cases":
		return []store.InstrumentItem{
			{ID: 8, ProjectID: 1, AssigneeID: 2, Status: "pending_review", CaseCode: "TC8"},
			{ID: 9, ProjectID: 1, AssigneeID: 2, Status: "approved"},
			{ID: 10, ProjectID: 1, AssigneeID: 3, Status: "pending_review"},
			{ID: 11, ProjectID: 2, AssigneeID: 2, Status: "pending_review"},
		}, nil
	}
	return nil, errors.New("unexpected projection")
}

func (s *todoViewStore) DashboardGroupsContext(_ context.Context, projectID int64) ([]domain.TaskGroup, []domain.BugGroup, error) {
	s.reads.Add(1)
	if s.fail == "groups" {
		return nil, nil, errors.New("groups unavailable")
	}
	return []domain.TaskGroup{
			{ID: 8, ProjectID: projectID, TaskListID: 7, Name: "进行中"},
			{ID: 9, ProjectID: projectID, TaskListID: 7, Name: "已关闭"},
		}, []domain.BugGroup{
			{ID: 8, ProjectID: projectID, BugListID: 7, Name: "已解决"},
			{ID: 9, ProjectID: projectID, BugListID: 7, Name: "已验收"},
		}, nil
}

func TestMyWorkDashboardTodoView(t *testing.T) {
	data := &todoViewStore{Store: store.NewMemoryStore()}
	tokens := auth.NewTokenService("test")
	token, err := tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
	if err != nil {
		t.Fatal(err)
	}
	handler := New(data, tokens, "", nil, nil).Routes()
	read := func(query string, want int) map[string]any {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/dashboard/my-work"+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != want || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("%s: status=%d, headers=%v, body=%s", query, w.Code, w.Header(), w.Body)
		}
		var result map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	read("?project_id=99999&view=todo", http.StatusForbidden)
	for _, query := range []string{"?project_id=1", "?view=todo"} {
		if read(query, http.StatusOK)["activity_logs"] == nil {
			t.Fatalf("%s must still return full dashboard data", query)
		}
	}
	if n := data.reads.Load(); n != 0 {
		t.Fatalf("unexpected projection reads: %d", n)
	}
	const query = "?project_id=1&view=todo"
	result := read(query, http.StatusOK)
	if n := data.reads.Load(); n != 4 || result["notifications"] != nil || result["activity_logs"] != nil {
		t.Fatalf("unexpected work done for compact view: %d, %v", n, result)
	}
	for field, expected := range map[string]map[string]any{
		"tasks":       {"id": float64(1), "title": "复核任务", "priority": "P1", "due_date": "2026-12-20", "status": "done"},
		"bugs":        {"id": float64(7)},
		"verify_bugs": {"id": float64(5), "bug_code": "100005"},
		"test_cases":  {"id": float64(8), "case_code": "TC8"},
		"task_groups": {"name": "进行中"},
		"bug_groups":  {"name": "已解决"},
	} {
		rows, ok := result[field].([]any)
		if !ok || len(rows) != 1 {
			t.Fatalf("%s=%v, want one row", field, result[field])
		}
		row := rows[0].(map[string]any)
		for key, want := range expected {
			if row[key] != want {
				t.Fatalf("%s.%s=%v, want %v", field, key, row[key], want)
			}
		}
		for _, key := range []string{"description", "created_by", "attachments", "precondition"} {
			if _, exists := row[key]; exists {
				t.Fatalf("%s leaked %s", field, key)
			}
		}
	}
	for _, key := range []string{"assigned_task_count", "assigned_bug_count", "verify_bug_count", "assigned_test_case_count", "visible_project_count"} {
		if result[key] != float64(1) {
			t.Fatalf("%s=%v, want 1", key, result[key])
		}
	}
	for _, collection := range []string{"tasks", "bugs", "test_cases", "groups"} {
		data.fail = collection
		status := http.StatusServiceUnavailable
		if collection == "groups" {
			status = http.StatusInternalServerError
		}
		if read(query, status)["tasks"] != nil {
			t.Fatalf("%s failure returned a partial todo list", collection)
		}
	}
}
