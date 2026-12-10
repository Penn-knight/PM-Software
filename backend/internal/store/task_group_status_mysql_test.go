package store

import (
	"fmt"
	"os"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

// Temporary tables isolate these writes from the running application's data.
func TestMySQLTaskGroupStatusIntegration(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	setup := `CREATE TEMPORARY TABLE projects(id BIGINT PRIMARY KEY,deleted_at DATETIME NULL);
CREATE TEMPORARY TABLE project_group_workflows(project_id BIGINT,target VARCHAR(16),blocked JSON);
INSERT INTO projects VALUES(1,NULL);
CREATE TEMPORARY TABLE tasks (id BIGINT PRIMARY KEY, project_id BIGINT, task_list_id BIGINT, task_group_id BIGINT, status VARCHAR(40), completed_at DATETIME NULL, deleted_at DATETIME NULL, updated_by BIGINT, updated_at DATETIME NULL);
CREATE TEMPORARY TABLE task_groups (id BIGINT PRIMARY KEY, project_id BIGINT, task_list_id BIGINT, name VARCHAR(80));
CREATE TEMPORARY TABLE date_settings (id BIGINT PRIMARY KEY, entity_type VARCHAR(32), entity_id BIGINT);
CREATE TEMPORARY TABLE date_reminder_deliveries (id BIGINT PRIMARY KEY, date_setting_id BIGINT, status VARCHAR(32));
INSERT INTO tasks VALUES (41,1,7,11,'new',NULL,NULL,1,NULL);
INSERT INTO task_groups VALUES (11,1,7,'待开始'),(12,1,7,'进行中'),(13,1,7,'已关闭'),(14,1,7,'联调'),(15,1,8,'其他清单'),(16,2,7,'其他项目');
INSERT INTO date_settings VALUES (51,'task',41);
INSERT INTO date_reminder_deliveries VALUES (61,51,'pending'),(62,51,'displayed');`
	task := domain.Task{ID: 41, ProjectID: 1, TaskListID: 7, TaskGroupID: 11, Status: "new"}
	for _, tc := range []struct {
		name                  string
		id                    int64
		label, before, status string
		accepted, complete    bool
	}{
		{"blocked", 12, "进行中", "INSERT INTO project_group_workflows VALUES(1,'task','[{\"from\":11,\"to\":12}]');", "new", false, false},
		{"different-target", 12, "进行中", "INSERT INTO project_group_workflows VALUES(1,'bug','[{\"from\":11,\"to\":12}]');", "in_progress", true, false},
		{"move", 12, "进行中", "", "in_progress", true, false},
		{"same", 11, "待开始", "", "new", true, false},
		{"custom", 14, "联调", "", "group:14", true, false},
		{"complete", 13, "已关闭", "", "closed", true, true},
		{"cross-list", 15, "其他清单", "", "new", false, false},
		{"cross-project", 16, "其他项目", "", "new", false, false},
		{"deleted", 12, "进行中", "UPDATE tasks SET deleted_at=NOW();", "new", false, false},
		{"renamed", 12, "旧名字", "", "new", false, false},
		{"missing", 99, "不存在", "", "new", false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			group := domain.TaskGroup{ID: tc.id, ProjectID: 1, TaskListID: 7, Name: tc.label}
			transition, _, _ := strings.Cut(taskGroupTransitionSQL(task, group, 2), "SELECT @group_transition_affected AS affected")
			rows, err := s.queryRows(setup + tc.before + transition + `SELECT task_group_id,status,completed_at IS NOT NULL AS complete,@group_transition_affected AS affected,(SELECT COUNT(*) FROM date_reminder_deliveries WHERE status='pending') AS pending FROM tasks WHERE id=41;`)
			if err != nil || len(rows) != 1 {
				t.Fatalf("transition query: %v %v", rows, err)
			}
			wantGroup, wantAffected := int64(11), "0"
			if tc.accepted {
				wantGroup, wantAffected = tc.id, "1"
			}
			wantComplete, wantPending := "0", "1"
			if tc.complete {
				wantComplete, wantPending = "1", "0"
			}
			r := rows[0]
			if r["task_group_id"] != fmt.Sprint(wantGroup) || r["status"] != tc.status || r["affected"] != wantAffected || r["complete"] != wantComplete || r["pending"] != wantPending {
				t.Fatalf("unexpected persisted transition: %v", r)
			}
		})
	}
}
