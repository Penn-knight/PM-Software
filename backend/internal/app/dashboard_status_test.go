package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type dashboardStatusStore struct {
	store.Store
	reads []int64
}

func (s *dashboardStatusStore) ListVisibleProjects(domain.User) []domain.Project {
	return []domain.Project{{ID: 1}, {ID: 2}, {ID: 3}}
}

func (s *dashboardStatusStore) ListTasks(projectID int64) []domain.Task {
	switch projectID {
	case 1:
		return []domain.Task{
			{ID: 1, ProjectID: 1, AssigneeID: 2, TaskListID: 7, TaskGroupID: 8, Status: "closed"},
			{ID: 2, ProjectID: 1, AssigneeID: 2, TaskListID: 7, TaskGroupID: 8, Status: "new"},
			{ID: 3, ProjectID: 1, AssigneeID: 2, TaskListID: 7, TaskGroupID: 9, Status: "new"},
			{ID: 4, ProjectID: 1, AssigneeID: 2, TaskListID: 6, TaskGroupID: 9, Status: "new"},
			{ID: 5, ProjectID: 1, AssigneeID: 3, TaskListID: 7, TaskGroupID: 10, Status: "new"},
			{ID: 6, ProjectID: 1, AssigneeID: 2, Status: "cancelled"},
		}
	case 2:
		return []domain.Task{{ID: 7, ProjectID: 2, AssigneeID: 2, TaskListID: 7, TaskGroupID: 8, Status: "done"}}
	default:
		return nil
	}
}

func (s *dashboardStatusStore) ListBugs(projectID int64) []domain.Bug {
	if projectID != 1 {
		return nil
	}
	return []domain.Bug{
		{ID: 1, ProjectID: 1, AssigneeID: 3, CreatedBy: 2, BugListID: 7, BugGroupID: 8, Status: "new"},
		{ID: 2, ProjectID: 1, AssigneeID: 2, CreatedBy: 2, BugListID: 7, BugGroupID: 9, Status: "fixed"},
		{ID: 3, ProjectID: 1, AssigneeID: 2, CreatedBy: 3, Status: "verified"},
		{ID: 4, ProjectID: 1, AssigneeID: 2, CreatedBy: 3, Status: "done"},
		{ID: 5, ProjectID: 1, AssigneeID: 2, CreatedBy: 2, Status: "fixed"},
	}
}

func (s *dashboardStatusStore) DashboardGroupsContext(_ context.Context, projectID int64) ([]domain.TaskGroup, []domain.BugGroup, error) {
	s.reads = append(s.reads, projectID)
	return []domain.TaskGroup{
			{ProjectID: 1, TaskListID: 7, ID: 8, Name: "待开始"},
			{ProjectID: 1, TaskListID: 7, ID: 9, Name: "已关闭"},
			{ProjectID: 1, TaskListID: 7, ID: 10, Name: "其他成员的事项"},
			{ProjectID: 2, TaskListID: 7, ID: 8, Name: "已关闭待复核"},
		}, []domain.BugGroup{
			{ProjectID: 1, BugListID: 7, ID: 8, Name: "已解决"},
			{ProjectID: 1, BugListID: 7, ID: 9, Name: "已验收"},
		}, nil
}

func TestMyWorkDashboardCurrentGroupsAndVerification(t *testing.T) {
	data := &dashboardStatusStore{Store: store.NewMemoryStore()}
	tokens := auth.NewTokenService("test")
	token, err := tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
	if err != nil {
		t.Fatal(err)
	}
	handler := New(data, tokens, "", nil, nil).Routes()
	request := httptest.NewRequest(http.MethodGet, "/api/v1/dashboard/my-work", nil)
	request.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, request)
	if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("status=%d headers=%v", w.Code, w.Header())
	}
	var result struct {
		Tasks      []domain.Task
		Bugs       []domain.Bug
		Verify     []domain.Bug       `json:"verify_bugs"`
		TaskGroups []domain.TaskGroup `json:"task_groups"`
		BugGroups  []domain.BugGroup  `json:"bug_groups"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(data.reads, []int64{1, 2}) {
		t.Fatalf("expected one read per project with grouped candidates, got %v", data.reads)
	}
	got := make(map[int64]string)
	for _, item := range result.Tasks {
		got[item.ID] = item.Status
	}
	if !reflect.DeepEqual(got, map[int64]string{1: "closed", 2: "new", 4: "new", 7: "done"}) {
		t.Fatalf("wrong task membership or mutated workflow codes: %v", got)
	}
	if len(result.TaskGroups) != 2 || result.TaskGroups[0].Name != "待开始" || result.TaskGroups[1].ProjectID != 2 || result.TaskGroups[1].Name != "已关闭待复核" {
		t.Fatalf("unexpected task groups: %+v", result.TaskGroups)
	}
	verify := make(map[int64]string)
	for _, item := range result.Verify {
		verify[item.ID] = item.Status
	}
	if len(result.Bugs) != 1 || result.Bugs[0].ID != 5 || !reflect.DeepEqual(verify, map[int64]string{1: "new", 5: "fixed"}) ||
		len(result.BugGroups) != 1 || result.BugGroups[0].Name != "已解决" {
		t.Fatalf("wrong assignee or verifier scope: %+v", result)
	}
}

func TestDashboardLiveViewsDoNotCacheSnapshots(t *testing.T) {
	tokens := auth.NewTokenService("test")
	token, err := tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
	if err != nil {
		t.Fatal(err)
	}
	handler := New(store.NewMemoryStore(), tokens, "", nil, nil).Routes()
	for _, path := range []string{
		"/dashboard/my-work?project_id=1", "/notifications?project_id=1", "/dashboard/activity?project_id=1",
		"/projects/1/tasks?view=instrument", "/projects/1/bugs?view=instrument", "/projects/1/report",
	} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1"+path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("%s status=%d headers=%v", path, w.Code, w.Header())
		}
		if path == "/dashboard/my-work?project_id=1" {
			var result map[string]json.RawMessage
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || string(result["task_groups"]) != "[]" || string(result["bug_groups"]) != "[]" {
				t.Fatalf("expected empty group arrays: %s", w.Body)
			}
		}
	}
}

func TestProjectReportUsesCurrentGroupAndOriginalFieldMeaning(t *testing.T) {
	stats := domain.ProjectStats{
		ProjectID: 1, TasksTotal: 6, BugsTotal: 5,
		TaskReportStatuses: map[domain.ReportStatus]int{
			{ListID: 7, GroupID: 8, Status: "new"}:  2,
			{ListID: 6, GroupID: 8, Status: "new"}:  1,
			{ListID: 7, GroupID: 9, Status: "done"}: 1,
			{Status: "cancelled"}:                   1,
			{Status: "custom_open"}:                 1,
		},
		BugReportStatuses: map[domain.ReportStatus]int{
			{ListID: 7, GroupID: 8, Status: "verified"}: 1,
			{ListID: 7, GroupID: 9, Status: "new"}:      1,
			{Status: "verified"}:                        1,
			{Status: "fixed"}:                           1,
			{Status: "deferred"}:                        1,
		},
	}
	configs := []domain.ProjectFieldConfiguration{
		{Target: "task", FieldKey: "status", Options: []domain.ProjectFieldOption{
			{ID: "new", Label: "新建"}, {ID: "custom_open", Label: "已关闭", Semantic: "in_progress"},
		}},
		{Target: "bug", FieldKey: "status", Options: []domain.ProjectFieldOption{
			{ID: "verified", Label: "已验证"}, {ID: "fixed", Label: "已修复"}, {ID: "deferred", Label: "已延期"},
		}},
	}
	report := buildProjectReport(stats, configs, []domain.TaskGroup{
		{ProjectID: 1, TaskListID: 7, ID: 8, Name: "已关闭"},
		{ProjectID: 1, TaskListID: 7, ID: 9, Name: "已关闭待复核"},
		{ProjectID: 2, TaskListID: 6, ID: 8, Name: "其他项目"},
	}, []domain.BugGroup{
		{ProjectID: 1, BugListID: 7, ID: 8, Name: "已修复"},
		{ProjectID: 1, BugListID: 7, ID: 9, Name: "已完成"},
	})
	if report.TaskDoneRate != 50 || report.BugCloseRate != 40 || report.OpenWorkItems != 6 ||
		report.Summary.TasksDone != 3 || report.Summary.BugsClosed != 2 ||
		report.Summary.TaskStatusDistribution["closed"] != 2 || report.Summary.BugStatusDistribution["verified"] != 1 {
		t.Fatalf("inconsistent rates or summary: %+v", report)
	}
	for index, want := range []map[string]int{
		{"已关闭": 3, "已关闭待复核": 1, "待开始": 1, "已取消": 1},
		{"已修复": 1, "已完成": 1, "已验收": 1, "已解决": 1, "延期中": 1},
	} {
		got := make(map[string]int)
		for _, item := range report.Sections[index].Items {
			got[item.Label] = item.Count
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("section %d=%v, want %v", index, got, want)
		}
	}
}
