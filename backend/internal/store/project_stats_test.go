package store

import (
	"reflect"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestProjectStatsSingleQueryMatchesMemory(t *testing.T) {
	const id = 42
	memory := &MemoryStore{
		tasks: map[int64]domain.Task{
			1: {ProjectID: id, Status: "done", TaskListID: 8, TaskGroupID: 9},
			2: {ProjectID: id, Status: "done", TaskListID: 8, TaskGroupID: 9},
			3: {ProjectID: id, Status: "Done"},
			4: {ProjectID: id, Status: "closed"},
		},
		bugs: map[int64]domain.Bug{
			1: {ProjectID: id, Status: "new", Severity: "critical", BugListID: 5, BugGroupID: 7},
			2: {ProjectID: id, Status: "new", Severity: "critical", BugListID: 5, BugGroupID: 7},
			3: {ProjectID: id, Status: "closed", Severity: "blocker"},
		},
		testCases: map[int64]domain.TestCase{
			1: {ProjectID: id, Status: "in_library"},
			2: {ProjectID: id, SourceCaseID: 1, Status: executionPending},
			3: {ProjectID: id, SourceCaseID: 1, Status: executionCompleted, ExecutionResult: "passed"},
			4: {ProjectID: id, SourceCaseID: 1, Status: executionCompleted, ExecutionResult: "passed"},
			5: {ProjectID: id, Status: executionCompleted, ExecutionResult: "failed"},
		},
		testRuns: make(map[int64]domain.TestRun),
		testRunResults: map[int64]domain.TestRunResult{
			1: {TestRunID: 1, Result: "passed"},
			2: {TestRunID: 2, Result: "skipped"},
			3: {TestRunID: 2, Result: "blocked"},
			4: {TestRunID: 3, Result: "blocked"},
			5: {TestRunID: 200, Result: "failed"},
		},
		taskWorkLogs: map[int64]domain.TaskWorkLog{1: {ProjectID: id, Minutes: 90}},
	}
	for i := int64(1); i <= 100; i++ {
		memory.testRuns[i] = domain.TestRun{ID: i, ProjectID: id}
	}
	memory.testRuns[200] = domain.TestRun{ID: 200, ProjectID: 1}
	reads := 0
	got, err := readProjectStats(id, func(sql string) ([]map[string]string, error) {
		reads++
		for _, part := range []string{
			"FROM tasks WHERE project_id IN (42) AND deleted_at IS NULL",
			"FROM bugs WHERE project_id IN (42) AND deleted_at IS NULL",
			"FROM test_cases WHERE project_id = 42 AND deleted_at IS NULL",
			"FROM test_runs WHERE project_id = 42 AND deleted_at IS NULL",
			"JOIN test_run_results rr ON rr.test_run_id = r.id",
			"r.project_id = 42 AND r.deleted_at IS NULL",
			"FROM task_work_logs WHERE project_id = 42",
		} {
			if !strings.Contains(sql, part) {
				t.Fatalf("missing scope %q in %s", part, sql)
			}
		}
		return []map[string]string{
			{"kind": "task", "list_id": "8", "group_id": "9", "state_code": "done", "amount": "2"},
			{"kind": "task", "state_code": "Done", "amount": "1"},
			{"kind": "task", "state_code": "closed", "amount": "1"},
			{"kind": "bug", "list_id": "5", "group_id": "7", "state_code": "new", "detail": "critical", "amount": "2"},
			{"kind": "bug", "state_code": "closed", "detail": "blocker", "amount": "1"},
			{"kind": "case", "state_code": "in_library", "amount": "1"},
			{"kind": "case", "has_source": "1", "state_code": executionPending, "amount": "1"},
			{"kind": "case", "has_source": "1", "state_code": executionCompleted, "detail": "passed", "amount": "2"},
			{"kind": "case", "state_code": executionCompleted, "detail": "failed", "amount": "1"},
			{"kind": "run", "amount": "100"},
			{"kind": "result", "state_code": "passed", "amount": "1"},
			{"kind": "result", "state_code": "skipped", "amount": "1"},
			{"kind": "result", "state_code": "blocked", "amount": "2"},
			{"kind": "minutes", "amount": "90"},
		}, nil
	})
	if err != nil || reads != 1 {
		t.Fatalf("reads=%d err=%v", reads, err)
	}
	if want := memory.ProjectStats(id); !reflect.DeepEqual(got, want) {
		t.Fatalf("grouped=%+v memory=%+v", got, want)
	}
}

func TestProjectGroupStatsUseOnlyVisibleProjectsInOneRead(t *testing.T) {
	group := domain.ProjectGroup{ID: 1}
	projects := []domain.Project{{ID: 5, Status: domain.ProjectStatusActive}, {ID: 12}}
	reads := 0
	query := func(sql string) ([]map[string]string, error) {
		reads++
		if strings.Count(sql, "project_id IN (5,12) AND deleted_at IS NULL") != 2 || strings.Contains(sql, "test_") {
			t.Fatalf("unexpected project group scope: %s", sql)
		}
		return []map[string]string{
			{"kind": "task", "state_code": "done", "amount": "8"},
			{"kind": "task", "state_code": "pending", "amount": "5"},
			{"kind": "bug", "state_code": "new", "detail": "minor", "amount": "3"},
			{"kind": "bug", "state_code": "closed", "detail": "critical", "amount": "2"},
		}, nil
	}
	got, err := summarizeVisibleProjects(group, projects, query)
	if err != nil || reads != 1 || got.ID != 1 || got.ProjectCount != 2 || got.ActiveProjectCount != 1 || got.OpenTaskCount != 5 || got.OpenBugCount != 3 || got.CriticalBugCount != 2 {
		t.Fatalf("summary=%+v reads=%d err=%v", got, reads, err)
	}
	if empty, err := summarizeVisibleProjects(group, nil, query); err != nil || reads != 1 || empty.ProjectCount != 0 {
		t.Fatalf("empty summary=%+v reads=%d err=%v", empty, reads, err)
	}
}

func TestListVisibleProjectGroupsOneScopedRead(t *testing.T) {
	for _, role := range []string{domain.CompanyRoleMember, domain.CompanyRoleAdmin, domain.CompanyRoleSuperAdmin} {
		t.Run(role, func(t *testing.T) {
			user := domain.User{ID: 91, CompanyRole: role}
			reads := 0
			groups := listVisibleProjectGroupsWithQuery(user, func(sql string) ([]map[string]string, error) {
				reads++
				for _, fragment := range []string{
					"g.id = pgp.project_group_id AND g.deleted_at IS NULL",
					"p.id = pgp.project_id AND p.deleted_at IS NULL",
					"SELECT DISTINCT project_id FROM visible_projects",
					"project_ids v JOIN tasks t ON t.project_id = v.project_id",
					"project_ids v JOIN bugs b ON b.project_id = v.project_id",
					"t.deleted_at IS NULL", "b.deleted_at IS NULL",
					"CAST(t.status AS BINARY) NOT IN ('done', 'closed')",
					"CAST(b.status AS BINARY) <> 'closed'",
					"CAST(b.severity AS BINARY) IN ('blocker', 'critical')",
					"CAST(v.status AS BINARY) = 'active'",
					"WHERE g.deleted_at IS NULL ORDER BY g.id",
				} {
					if !strings.Contains(sql, fragment) {
						t.Fatalf("missing %q in %s", fragment, sql)
					}
				}
				rows := []map[string]string{
					{"id": "2", "name": "Alpha", "projects": "4", "active_projects": "3", "open_tasks": "7", "open_bugs": "8", "critical_bugs": "2"},
					{"id": "5", "name": "Beta", "projects": "1"},
				}
				if role == domain.CompanyRoleMember {
					if !strings.Contains(sql, "JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = 91") ||
						!strings.Contains(sql, "FROM project_groups g JOIN group_totals") {
						t.Fatalf("member scope missing: %s", sql)
					}
					return rows, nil
				}
				if strings.Contains(sql, "project_members") || !strings.Contains(sql, "FROM project_groups g LEFT JOIN group_totals") {
					t.Fatalf("admin scope missing: %s", sql)
				}
				return append(rows, map[string]string{"id": "9", "name": "Empty"}), nil
			})
			want := []domain.ProjectGroupSummary{
				{ProjectGroup: domain.ProjectGroup{ID: 2, Name: "Alpha"}, ProjectCount: 4, ActiveProjectCount: 3, OpenTaskCount: 7, OpenBugCount: 8, CriticalBugCount: 2},
				{ProjectGroup: domain.ProjectGroup{ID: 5, Name: "Beta"}, ProjectCount: 1},
			}
			if role != domain.CompanyRoleMember {
				want = append(want, domain.ProjectGroupSummary{ProjectGroup: domain.ProjectGroup{ID: 9, Name: "Empty"}})
			}
			if reads != 1 || !reflect.DeepEqual(groups, want) {
				t.Fatalf("reads=%d got=%+v want=%+v", reads, groups, want)
			}
		})
	}
}
