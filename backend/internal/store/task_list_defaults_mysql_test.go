package store

import (
	"os"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestMySQLTaskListDefaultGroupsIntegration(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	setup := `CREATE TEMPORARY TABLE projects (id BIGINT PRIMARY KEY,deleted_at DATETIME NULL);
CREATE TEMPORARY TABLE task_lists (id BIGINT AUTO_INCREMENT PRIMARY KEY,project_id BIGINT,parent_id BIGINT,name VARCHAR(128),created_by BIGINT);
CREATE TEMPORARY TABLE task_groups (id BIGINT AUTO_INCREMENT PRIMARY KEY,project_id BIGINT,task_list_id BIGINT,scope_owner BIGINT,name VARCHAR(80),sort_order BIGINT,created_by BIGINT);
INSERT INTO projects VALUES (1,NULL);
INSERT INTO task_lists VALUES (71,1,0,'父清单',2);`
	for _, tc := range []struct {
		name                  string
		parent                int64
		wantLists, wantGroups string
	}{{"parent", 0, "2", "0"}, {"child", 71, "2", "5"}, {"missing-parent", 999, "1", "0"}} {
		t.Run(tc.name, func(t *testing.T) {
			query := createTaskListWithDefaultsSQL(CreateTaskListInput{ProjectID: 1, ParentID: tc.parent, Name: "New"}, domain.User{ID: 2})
			query = strings.Replace(query, "SELECT @created_task_list_id AS id", "DO @created_task_list_id", 1)
			rows, err := s.queryRows(setup + query + `SELECT (SELECT COUNT(*) FROM task_lists) AS lists,COUNT(*) AS groups_count,GROUP_CONCAT(name ORDER BY sort_order SEPARATOR ',') AS names,SUM(task_list_id=@created_task_list_id) AS linked FROM task_groups;`)
			if err != nil || len(rows) != 1 {
				t.Fatalf("create list query: %v %v", rows, err)
			}
			r := rows[0]
			if r["lists"] != tc.wantLists || r["groups_count"] != tc.wantGroups {
				t.Fatal("incorrect initialization", r)
			}
			if tc.parent == 71 && (r["linked"] != "5" || r["names"] != "待开始,进行中,已解决,延期中,已关闭") {
				t.Fatal("defaults must link to list ID, not group auto-increment ID", r)
			}
		})
	}
}
