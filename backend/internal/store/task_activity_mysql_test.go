package store

import (
	"os"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestMySQLTaskManagementActivityPersistsWithDeletion(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	activityTable := `CREATE TEMPORARY TABLE activity_logs(id BIGINT AUTO_INCREMENT PRIMARY KEY,project_id BIGINT,actor_id BIGINT,target_type VARCHAR(64),target_id BIGINT,action VARCHAR(64),old_value TEXT,new_value TEXT,created_at DATETIME DEFAULT CURRENT_TIMESTAMP);`
	t.Run("field-delete-idempotent", func(t *testing.T) {
		setup := activityTable + `CREATE TEMPORARY TABLE projects(id BIGINT PRIMARY KEY,deleted_at DATETIME NULL);
CREATE TEMPORARY TABLE project_members(project_id BIGINT,user_id BIGINT,role VARCHAR(32));
CREATE TEMPORARY TABLE task_custom_field_definitions(id BIGINT PRIMARY KEY,project_id BIGINT,field_id VARCHAR(128),title VARCHAR(128),deleted_at DATETIME NULL,updated_at DATETIME NULL);
INSERT INTO projects VALUES(1,NULL); INSERT INTO project_members VALUES(1,2,'owner');
INSERT INTO task_custom_field_definitions VALUES(8,1,'version','历史版本',NULL,NULL);`
		query, err := buildDeleteTaskCustomFieldDefinitionSQL(1, "version", domain.User{ID: 2})
		if err != nil {
			t.Fatal(err)
		}
		query = query[:strings.Index(query, "SELECT d.id,")] + "COMMIT;"
		rows, err := s.queryRows(setup + query + query + `SELECT COUNT(*) AS count,MAX(old_value) AS title,MAX(actor_id) AS actor FROM activity_logs WHERE target_type='task_field' AND action='deleted';`)
		if err != nil || len(rows) != 1 {
			t.Fatalf("delete field: %v %v", rows, err)
		}
		last := rows[len(rows)-1]
		if last["count"] != "1" || last["title"] != "历史版本" || last["actor"] != "2" {
			t.Fatal(last)
		}
	})
	t.Run("list-and-task-delete", func(t *testing.T) {
		setup := activityTable + `CREATE TEMPORARY TABLE task_lists(id BIGINT PRIMARY KEY,project_id BIGINT,parent_id BIGINT,created_by BIGINT,owner_id BIGINT,name VARCHAR(128));
CREATE TEMPORARY TABLE tasks(id BIGINT PRIMARY KEY,project_id BIGINT,task_list_id BIGINT,title VARCHAR(128),deleted_at DATETIME NULL,updated_at DATETIME NULL,updated_by BIGINT);
CREATE TEMPORARY TABLE date_settings(id BIGINT PRIMARY KEY,entity_id BIGINT,entity_type VARCHAR(32));
CREATE TEMPORARY TABLE date_reminder_deliveries(id BIGINT PRIMARY KEY,date_setting_id BIGINT,status VARCHAR(32));
CREATE TEMPORARY TABLE task_groups(id BIGINT PRIMARY KEY,project_id BIGINT,task_list_id BIGINT);
CREATE TEMPORARY TABLE task_list_collaborators(task_list_id BIGINT);
INSERT INTO task_lists VALUES(7,1,0,2,2,'历史清单'); INSERT INTO tasks VALUES(9,1,7,'历史任务',NULL,NULL,2);`
		rows, err := s.queryRows(setup + deleteTaskListSQL(1, 7, 2) + `SELECT target_type,old_value,actor_id FROM activity_logs ORDER BY id;`)
		if err != nil || len(rows) != 2 {
			t.Fatalf("delete list: %v %v", rows, err)
		}
		if rows[0]["old_value"] != "历史任务" || rows[1]["old_value"] != "历史清单" || rows[1]["target_type"] != "task_list" {
			t.Fatal(rows)
		}
	})
}
