package store

import (
	"errors"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestAssignedMemberDeleteGrantsFollowCurrentProjectAndKind(t *testing.T) {
	s := NewMemoryStore()
	admin, ok := s.Authenticate("admin", "admin123")
	if !ok {
		t.Fatal("missing admin fixture")
	}
	actor, ok := s.Authenticate("bob", "bob123")
	if !ok {
		t.Fatal("missing member fixture")
	}
	other, err := s.CreateProject(CreateProjectInput{Name: "Other", Code: "OTHER"}, admin)
	if err != nil {
		t.Fatal(err)
	}
	for _, projectID := range []int64{1, other.ID} {
		if _, err := s.AddProjectMember(AddProjectMemberInput{ProjectID: projectID, UserID: actor.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
			t.Fatal(err)
		}
	}
	set := func(t *testing.T, code string, allow bool) {
		t.Helper()
		matrix, err := s.PermissionMatrix(1)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.SavePermissionMatrix(1, matrix.Version, map[string]map[string]bool{"member": {code: allow}}, admin); err != nil {
			t.Fatal(err)
		}
		if !s.HasProjectPermission(actor, 1, "field:update") {
			t.Fatal("deletion grant changed field editing")
		}
	}
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			code, id := "task:update", int64(501)
			if kind == "bug" {
				code, id = "policy:bug-delete", 601
			}
			for _, projectID := range []int64{1, other.ID} {
				itemID := id + projectID
				s.tasks[itemID] = domain.Task{ID: itemID, ProjectID: projectID, AssigneeID: actor.ID}
				s.bugs[itemID] = domain.Bug{ID: itemID, ProjectID: projectID, AssigneeID: actor.ID}
			}
			remove := func(projectID int64) error {
				if kind == "task" {
					_, err := s.DeleteTask(id+projectID, actor)
					return err
				}
				_, err := s.DeleteBug(id+projectID, actor)
				return err
			}
			set(t, code, false)
			if err := remove(1); !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("revoked deletion returned %v", err)
			}
			if err := remove(other.ID); err != nil {
				t.Fatalf("another project's grant changed: %v", err)
			}
			var err error
			if kind == "task" {
				_, err = s.DeleteBug(id+1, actor)
			} else {
				_, err = s.DeleteTask(id+1, actor)
			}
			if err != nil {
				t.Fatalf("independent delete grant changed: %v", err)
			}
			set(t, code, true)
			if err := remove(1); err != nil {
				t.Fatalf("restored deletion failed: %v", err)
			}
		})
	}
}

func TestWorkItemDeleteRechecksGrantsInMutationTransaction(t *testing.T) {
	for _, tc := range []struct{ kind, query, code string }{
		{"task", softDeleteTaskWithRemindersSQL(41, 7), "task:update"},
		{"bug", buildDeleteBugSQL(42, domain.User{ID: 7, CompanyRole: domain.CompanyRoleMember}), "policy:bug-delete"},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			assertSQLOrdered(t, tc.query, "START TRANSACTION", "FROM "+tc.kind+"s", "deleted_at IS NULL FOR UPDATE",
				"FROM project_members WHERE project_id = @delete_"+tc.kind+"_project_id AND user_id = 7",
				"FROM users WHERE id = 7 AND status = 'active' AND deleted_at IS NULL FOR UPDATE",
				"FROM project_permission_matrices WHERE project_id = @delete_"+tc.kind+"_project_id FOR UPDATE",
				"policy:project-view", tc.code, "AND @delete_grant_ok", "UPDATE "+tc.kind+"s", "@delete_"+tc.kind+"_permission_ok = 1",
				"INSERT INTO activity_logs", "AS permission_ok", "COMMIT")
			if strings.Contains(tc.query, "field:update") {
				t.Fatal("row deletion must depend on its own grant")
			}
		})
	}
	sql := softDeleteTaskWithRemindersSQL(41, 7)
	assertSQLOrdered(t, sql, "@delete_task_member_role = 'owner'", "@delete_task_assignee_id = 7", "SET @task_affected = ROW_COUNT()",
		"DELETE drd", "AND @task_affected = 1;", "INSERT INTO activity_logs", "WHERE @task_affected = 1")
}

func TestTaskDeleteResultDistinguishesRevocationFromMissing(t *testing.T) {
	for _, tc := range []struct {
		exists, allowed, affected string
		want                      error
	}{
		{"1", "1", "1", nil},
		{"1", "0", "0", ErrUnauthorized},
		{"0", "0", "0", ErrNotFound},
	} {
		got := checkDeleteTaskResult([]map[string]string{{"entity_exists": tc.exists, "permission_ok": tc.allowed, "affected": tc.affected}})
		if got != tc.want {
			t.Fatalf("result %+v returned %v", tc, got)
		}
	}
	for _, row := range []map[string]string{
		{"affected": "1"},
		{"entity_exists": "1", "permission_ok": "0", "affected": "1"},
		{"entity_exists": "1", "permission_ok": "1", "affected": "0"},
	} {
		if checkDeleteTaskResult([]map[string]string{row}) == nil {
			t.Fatalf("accepted invalid row %v", row)
		}
	}
}
