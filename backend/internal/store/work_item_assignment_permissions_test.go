package store

import (
	"errors"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestWorkItemAssignmentLocksAndChecksSavedGrants(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		for _, creating := range []bool{true, false} {
			base := "field:update"
			if creating {
				base = kind + ":create"
			}
			sql := assignmentGrantSQL(42, 7, kind, creating)
			assertSQLOrdered(t, sql, "FROM users au", "am.project_id=42", "ap.project_id=42",
				"au.id=7", "au.status='active'", "au.deleted_at IS NULL", "am.role='owner'",
				"am.role='observer'", "policy:project-view", base, kind+":assign", "LOCK IN SHARE MODE")
			if strings.Contains(sql, "%!") {
				t.Fatalf("invalid grant SQL: %s", sql)
			}
		}
	}
	taskGrant := assignmentGrantSQL(42, 7, "task", false)
	update := "UPDATE tasks SET assignee_id = 12 WHERE id = 3"
	assertSQLOrdered(t, taskDesktopUpdateSQL(3, update, taskGrant), "FOR UPDATE", taskGrant, update,
		"AND @assignment_allowed = 1", "ROW_COUNT()", "COMMIT", "@assignment_allowed AS assignment_allowed")
	taskSQL := strings.Join(taskAuditMutationSQL(3, update, taskGrant), "; ") + "; " + taskAuditResultSQL(3, "@desktop_affected")
	assertSQLOrdered(t, taskSQL, "FOR UPDATE", "@assignment_allowed = ", taskGrant, update, "AND @assignment_allowed = 1",
		"@desktop_affected=ROW_COUNT()", "@assignment_allowed AS assignment_allowed", "OR @assignment_allowed=0")
	task := domain.Task{ID: 3, AssigneeID: 5}
	if _, err := readTaskUpdateSnapshots(&task, []map[string]string{{"assignment_allowed": "0"}}); !errors.Is(err, ErrUnauthorized) || task.AssigneeID != 5 {
		t.Fatalf("revoked task assignment changed snapshot or returned wrong error: %+v %v", task, err)
	}
	rows := []map[string]string{{"assignment_allowed": "1", "id": "3", "assignee_id": "12"}, {"id": "3", "assignee_id": "5"}}
	if updated, err := readTaskUpdateSnapshots(&task, rows); err != nil || task.AssigneeID != 5 || updated.AssigneeID != 12 {
		t.Fatalf("permitted assignment returned wrong snapshots: %+v %+v %v", task, updated, err)
	}
	bugGrant := assignmentGrantSQL(42, 7, "bug", false)
	bug := domain.Bug{ID: 4, ProjectID: 42, AssigneeID: 5}
	_, err := executeAtomicBugUpdate(&bug, "UPDATE bugs SET assignee_id = 12 WHERE id = 4", func(sql string) ([]map[string]string, error) {
		assertSQLOrdered(t, sql, "FOR UPDATE", "@assignment_allowed = ", bugGrant, "UPDATE bugs SET assignee_id = 12", "AND @assignment_allowed = 1",
			"UPDATE date_settings", "DELETE drd", "@assignment_allowed AS assignment_allowed", "COMMIT")
		for _, statement := range bugLegacyDateSettingsSyncSQL(bug.ID) {
			if !strings.Contains(sql, statement+" AND @assignment_allowed = 1") {
				t.Fatalf("missing grant on %s", statement)
			}
		}
		return []map[string]string{{"assignment_allowed": "0"}, {}}, nil
	}, bugGrant)
	if !errors.Is(err, ErrUnauthorized) || bug.AssigneeID != 5 {
		t.Fatalf("revoked bug assignment changed snapshot or returned wrong error: %+v %v", bug, err)
	}
	assignee := int64(12)
	group := domain.BugGroup{ID: 2, ProjectID: 42}
	assertSQLOrdered(t, bugGroupTransitionSQL(bug, group, 7, &assignee), bugGrant, "IF(@assignment_allowed = 1, @bug_transition_id, NULL)",
		"UPDATE bugs SET", "assignee_id = 12", "WHERE id=@bug_transition_id", "COMMIT", "@assignment_allowed AS assignment_allowed")
	if strings.Contains(bugGroupTransitionSQL(bug, group, 7, nil), "bug:assign") {
		t.Fatal("status-only transition requires assignment grant")
	}
	plain, err := buildUpdateBugSQL(bug.ID, UpdateBugInput{Title: "unrelated", KeepAssignee: true}, domain.User{ID: 7}, "")
	if err != nil || strings.Contains(plain, "assignee_id") {
		t.Fatalf("ordinary edit could overwrite concurrent assignment: %v %s", err, plain)
	}
}

func TestWorkItemAssignmentScopeAndTestResultConversion(t *testing.T) {
	s := NewMemoryStore()
	admin, _ := s.UserByID(1)
	member, _ := s.UserByID(3)
	other, err := s.CreateProject(CreateProjectInput{Name: "Scope", Code: "SCOPE"}, admin)
	if err != nil {
		t.Fatal(err)
	}
	for _, projectID := range []int64{1, other.ID} {
		if _, err := s.AddProjectMember(AddProjectMemberInput{ProjectID: projectID, UserID: member.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
			t.Fatal(err)
		}
	}
	matrix, err := s.PermissionMatrix(1)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.SavePermissionMatrix(1, matrix.Version, map[string]map[string]bool{"member": {"task:assign": false, "bug:assign": false}}, admin); err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask(CreateTaskInput{ProjectID: other.ID, Title: "Second project task"}, member)
	if err != nil {
		t.Fatal(err)
	}
	bug, err := s.CreateBug(CreateBugInput{ProjectID: other.ID, Title: "Second project bug"}, member)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateTaskAssignee(task.ID, member.ID, member); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateBugAssignee(bug.ID, member.ID, member); err != nil {
		t.Fatal(err)
	}
	s.testRuns[44] = domain.TestRun{ID: 44, ProjectID: 1}
	s.testCases[45] = domain.TestCase{ID: 45, ProjectID: 1}
	s.testRunResults[46] = domain.TestRunResult{ID: 46, TestRunID: 44, TestCaseID: 45, ExecutorID: member.ID, Result: domain.TestResultFailed}
	if _, _, err := s.CreateBugFromTestRunResult(46, CreateBugFromTestRunResultInput{Title: "blocked", AssigneeID: member.ID}, member); !errors.Is(err, ErrUnauthorized) || s.testRunResults[46].BugID != 0 {
		t.Fatalf("conversion bypassed assignment check: %v", err)
	}
	if _, _, err := s.CreateBugFromTestRunResult(46, CreateBugFromTestRunResultInput{Title: "allowed"}, member); err != nil {
		t.Fatal(err)
	}
}
