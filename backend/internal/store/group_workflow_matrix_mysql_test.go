package store

import (
	"os"
	"reflect"
	"testing"
)

func TestMySQLGroupWorkflowMatrix(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := s.queryRows(`SELECT p.id,pm.user_id FROM projects p
		JOIN project_members pm ON pm.project_id=p.id AND pm.role='owner'
		JOIN users u ON u.id=pm.user_id AND u.status='active' AND u.deleted_at IS NULL
		WHERE p.deleted_at IS NULL LIMIT 1`)
	if err != nil || len(rows) == 0 {
		t.Fatalf("missing project owner fixture: %v", err)
	}
	projectID := toInt64(rows[0]["id"])
	owner, ok, err := s.AuthenticationUserByID(toInt64(rows[0]["user_id"]))
	if !ok || err != nil {
		t.Fatalf("missing owner: %v", err)
	}
	for _, target := range []string{"task", "bug"} {
		// Task list and group names can use different utf8mb4 collations after migrations.
		matrix, err := s.GroupWorkflowMatrix(projectID, target, owner)
		if err != nil {
			t.Fatal(err)
		}
		rules, err := s.GroupWorkflow(projectID, target, owner)
		if err != nil || !reflect.DeepEqual(rules, matrix.Workflow) ||
			matrix.CanManage != s.HasProjectPermission(owner, projectID, "admin:workflow") {
			t.Fatalf("%s matrix rules or permission changed: %v, %v", target, matrix, err)
		}
	}
}
