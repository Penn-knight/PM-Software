package store

import (
	"fmt"
	"os"
	"testing"
)

func TestMySQLTaskGroupsRollback(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := s.queryRows("SELECT p.id AS project_id,m.user_id FROM projects p JOIN project_members m ON m.project_id=p.id WHERE p.deleted_at IS NULL AND m.role='owner' LIMIT 1")
	if err != nil || len(rows) != 1 {
		t.Fatalf("fixture unavailable: %v", err)
	}
	project, user := toInt64(rows[0]["project_id"]), toInt64(rows[0]["user_id"])
	rows, err = s.queryRows(fmt.Sprintf(`START TRANSACTION;
 INSERT INTO task_groups(project_id,task_list_id,scope_owner,name,created_by) VALUES(%d,0,%d,CONCAT('rollback-',UUID()),%d);
 SET @test_group=LAST_INSERT_ID();
 UPDATE task_groups SET name=CONCAT('renamed-',UUID()),sort_order=5 WHERE id=@test_group;
 INSERT INTO tasks(project_id,title,type,status,priority,assignee_id,task_group_id,created_by,updated_by)
 SELECT %d,'group-rollback-check','other','new','P2',%d,@test_group,%d,%d FROM projects WHERE id=%d AND deleted_at IS NULL AND EXISTS(SELECT id FROM task_groups WHERE id=@test_group AND project_id=%d LOCK IN SHARE MODE);
 SET @test_task=LAST_INSERT_ID();
 DELETE FROM task_groups WHERE id=@test_group AND NOT EXISTS(SELECT 1 FROM tasks WHERE task_group_id=@test_group AND deleted_at IS NULL);
 SET @blocked=ROW_COUNT();
 SELECT sort_order INTO @saved_order FROM task_groups WHERE id=@test_group;
 DELETE FROM tasks WHERE id=@test_task;
 DELETE FROM task_groups WHERE id=@test_group AND NOT EXISTS(SELECT 1 FROM tasks WHERE task_group_id=@test_group AND deleted_at IS NULL);
 SET @empty_deleted=ROW_COUNT();
 SELECT @blocked AS blocked,@empty_deleted AS empty_deleted,@saved_order AS sort_order,@test_task AS task_id,@test_group AS group_id;
 ROLLBACK;`, project, user, user, project, user, user, user, project, project))
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0]["blocked"] != "0" || rows[0]["empty_deleted"] != "1" || rows[0]["sort_order"] != "5" {
		t.Fatalf("group persistence/guard failed: %v", rows)
	}
	remains, err := s.queryRows("SELECT id FROM task_groups WHERE id=" + rows[0]["group_id"])
	if err != nil || len(remains) != 0 {
		t.Fatalf("rollback failed: %v", err)
	}
}
