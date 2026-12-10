package store

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestMySQLTaskListDeleteRollback(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := s.queryRows("SELECT p.id AS project_id, m.user_id, (SELECT COALESCE(MAX(id),0)+1000 FROM task_lists) AS list_id FROM projects p JOIN project_members m ON m.project_id=p.id WHERE p.deleted_at IS NULL AND m.role='owner' LIMIT 1")
	if err != nil || len(rows) != 1 {
		t.Fatalf("fixture unavailable: %v", err)
	}
	project, user, list := toInt64(rows[0]["project_id"]), toInt64(rows[0]["user_id"]), toInt64(rows[0]["list_id"])
	fixture := fmt.Sprintf(`START TRANSACTION;
INSERT INTO task_lists(id,project_id,name,created_by,owner_id) VALUES(%d,%d,CONCAT('delete-list-rollback-',UUID()),%d,%d);
INSERT INTO tasks(project_id,title,type,status,priority,task_list_id,created_by,updated_by) VALUES(%d,'list-delete-rollback-check','other','new','P2',%d,%d,%d);
SET @test_task=LAST_INSERT_ID();
INSERT INTO task_groups(project_id,task_list_id,scope_owner,name,created_by) VALUES(%d,%d,0,CONCAT('delete-group-rollback-',UUID()),%d);
`, list, project, user, user, project, list, user, user, project, list, user)
	deletion := strings.TrimPrefix(deleteTaskListSQL(project, list, user), "START TRANSACTION;")
	deletion = strings.TrimSuffix(deletion, "COMMIT;")
	checks := fmt.Sprintf(`SELECT
 (SELECT COUNT(*) FROM task_lists WHERE id=%d) AS lists_remaining,
 (SELECT COUNT(*) FROM tasks WHERE id=@test_task AND deleted_at IS NOT NULL AND task_list_id=%d) AS deleted_tasks,
 (SELECT COUNT(*) FROM task_groups WHERE task_list_id=%d) AS groups_remaining,
 (SELECT COUNT(*) FROM activity_logs WHERE target_type='task' AND target_id=@test_task AND action='deleted') AS deletion_logs;
ROLLBACK;`, list, list, list)
	rows, err = s.queryRows(fixture + deletion + checks)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0]["lists_remaining"] != "0" || rows[0]["deleted_tasks"] != "1" || rows[0]["groups_remaining"] != "0" || rows[0]["deletion_logs"] != "1" {
		t.Fatalf("incorrect cascade deletion: %v", rows)
	}
	rows, err = s.queryRows(fmt.Sprintf("SELECT id FROM task_lists WHERE id=%d", list))
	if err != nil || len(rows) != 0 {
		t.Fatalf("fixture rollback failed: %v", err)
	}
}
