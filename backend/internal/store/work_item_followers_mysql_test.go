package store

import (
	"fmt"
	"os"
	"project-management-system/backend/internal/domain"
	"strings"
	"testing"
)

// All writes use connection-local temporary tables, never application records.
func TestWorkItemFollowersMySQL(t *testing.T) {
	if os.Getenv("PM_FOLLOWERS_MYSQL_TEST") != "1" {
		t.Skip("optional MySQL temporary-table integration test")
	}
	database, err := NewMySQLCLIStore(os.Getenv("DATABASE_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	for _, task := range []bool{false, true} {
		entity, followers, key := "bugs", "bug_followers", "bug_id"
		if task {
			entity, followers, key = "tasks", "task_followers", "task_id"
		}
		for _, scenario := range []struct {
			name     string
			actor    int64
			ids      []int64
			expected string
		}{
			{"add and retain former member", 1, []int64{2, 3, 4}, "1,2,3,4"},
			{"remove assignee and preserve creator", 1, []int64{}, "1"},
			{"reject foreign user atomically", 1, []int64{999}, "1,2,4"},
			{"reject readonly actor", 3, []int64{}, "1,2,4"},
		} {
			t.Run(entity+"/"+scenario.name, func(t *testing.T) {
				setup := fmt.Sprintf(`CREATE TEMPORARY TABLE %s (id BIGINT PRIMARY KEY, project_id BIGINT, created_by BIGINT, assignee_id BIGINT, deleted_at DATETIME);
CREATE TEMPORARY TABLE users (id BIGINT PRIMARY KEY, company_role VARCHAR(32), status VARCHAR(32), deleted_at DATETIME);
CREATE TEMPORARY TABLE activity_logs (project_id BIGINT,actor_id BIGINT,target_type VARCHAR(32),target_id BIGINT,action VARCHAR(64),old_value TEXT,new_value TEXT);
CREATE TEMPORARY TABLE project_members (project_id BIGINT, user_id BIGINT, role VARCHAR(32));
CREATE TEMPORARY TABLE %s (%s BIGINT, user_id BIGINT, PRIMARY KEY (%s,user_id));
INSERT INTO %s VALUES (10,20,1,2,NULL);
INSERT INTO users VALUES (1,'admin','active',NULL),(2,'member','active',NULL),(3,'member','active',NULL),(4,'member','active',NULL);
INSERT INTO project_members VALUES (20,2,'developer'),(20,3,'tester');
INSERT INTO %s VALUES (10,1),(10,2),(10,4);`, entity, followers, key, key, entity, followers)
				sql := setup + buildWorkItemFollowersSQL(task, 10, scenario.ids, domain.User{ID: scenario.actor}) + fmt.Sprintf("SELECT CONCAT('followers:',GROUP_CONCAT(user_id ORDER BY user_id)) FROM %s WHERE %s=10;", followers, key)
				output, err := database.command(sql).CombinedOutput()
				if err != nil {
					t.Fatalf("SQL failed: %v %s", err, output)
				}
				if !strings.HasSuffix(strings.TrimSpace(string(output)), "followers:"+scenario.expected) {
					t.Fatalf("unexpected result: %s", output)
				}
			})
		}
	}
}
