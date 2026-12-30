package store

import (
	"os"
	"strings"
	"testing"
)

// Temporary tables shadow the business tables only in this connection.
// Exercise the actual MySQL output and parser without touching project data.
func TestMySQLTaskDeleteResultIntegration(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	setup := `CREATE TEMPORARY TABLE tasks (id BIGINT PRIMARY KEY, project_id BIGINT, assignee_id BIGINT, title VARCHAR(100), deleted_at DATETIME NULL, updated_by BIGINT, updated_at DATETIME NULL);
CREATE TEMPORARY TABLE users (id BIGINT PRIMARY KEY, company_role VARCHAR(32), status VARCHAR(32), deleted_at DATETIME NULL);
CREATE TEMPORARY TABLE project_members (project_id BIGINT, user_id BIGINT, role VARCHAR(32));
CREATE TEMPORARY TABLE project_permission_matrices (project_id BIGINT PRIMARY KEY, grants_json JSON);
CREATE TEMPORARY TABLE activity_logs (project_id BIGINT, actor_id BIGINT, target_type VARCHAR(32), target_id BIGINT, action VARCHAR(32), old_value TEXT, new_value TEXT);
CREATE TEMPORARY TABLE date_settings (id BIGINT PRIMARY KEY, entity_type VARCHAR(32), entity_id BIGINT);
CREATE TEMPORARY TABLE date_reminder_deliveries (id BIGINT PRIMARY KEY, date_setting_id BIGINT, status VARCHAR(32));
INSERT INTO users VALUES (2,'member','active',NULL);
INSERT INTO project_members VALUES (1,2,'developer');
INSERT INTO tasks VALUES (41,1,2,'Assigned task',NULL,2,NULL);
INSERT INTO date_settings VALUES (51,'task',41);
INSERT INTO date_reminder_deliveries VALUES (61,51,'pending'),(62,51,'displayed');`
	deleteSQL := softDeleteTaskWithRemindersSQL(41, 2)
	beforeResult, _, ok := strings.Cut(deleteSQL, "SELECT @task_affected AS affected")
	if !ok {
		t.Fatal("missing delete result")
	}
	deleteWithoutResult := beforeResult + "COMMIT;"
	revoke := `INSERT INTO project_permission_matrices VALUES (1,'{"member":{"task:update":false,"field:update":true}}');`
	for _, tc := range []struct {
		name    string
		query   string
		want    int64
		wantErr error
	}{
		{"existing", deleteSQL, 1, nil},
		{"missing", softDeleteTaskWithRemindersSQL(99, 2), 0, ErrNotFound},
		{"repeated", deleteWithoutResult + deleteSQL, 0, ErrNotFound},
		{"revoked", revoke + deleteSQL, 0, ErrUnauthorized},
		{"unassigned", "UPDATE tasks SET assignee_id=3;" + deleteSQL, 0, ErrUnauthorized},
		{"removed", "DELETE FROM project_members;" + deleteSQL, 0, ErrUnauthorized},
		{"observer", "UPDATE project_members SET role='observer';" + deleteSQL, 0, ErrUnauthorized},
		{"restored", revoke + `UPDATE project_permission_matrices SET grants_json='{"member":{"task:update":true}}';` + deleteSQL, 1, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rows, err := s.queryRows(setup + tc.query)
			if err != nil {
				t.Fatal(err)
			}
			affected, err := taskDeleteAffectedRows(rows)
			if err != nil || affected != tc.want {
				t.Fatalf("delete result: affected=%d err=%v rows=%v", affected, err, rows)
			}
			if err := checkDeleteTaskResult(rows); err != tc.wantErr {
				t.Fatalf("delete error %v, want %v", err, tc.wantErr)
			}
		})
	}
	for _, tc := range []struct{ setup, visible, logs string }{{"", "0", "1"}, {revoke, "1", "0"}} {
		rows, err := s.queryRows(setup + tc.setup + deleteWithoutResult + `SELECT (SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL) AS visible_tasks, (SELECT COUNT(*) FROM activity_logs) AS logs, SUM(status='pending') AS pending, SUM(status='displayed') AS displayed FROM date_reminder_deliveries;`)
		if err != nil || len(rows) != 1 || rows[0]["visible_tasks"] != tc.visible || rows[0]["logs"] != tc.logs || rows[0]["pending"] != tc.visible || rows[0]["displayed"] != "1" {
			t.Fatalf("delete/reminder persistence: rows=%v err=%v", rows, err)
		}
	}
}
