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
	setup := `CREATE TEMPORARY TABLE tasks (id BIGINT PRIMARY KEY, deleted_at DATETIME NULL, updated_by BIGINT, updated_at DATETIME NULL);
CREATE TEMPORARY TABLE date_settings (id BIGINT PRIMARY KEY, entity_type VARCHAR(32), entity_id BIGINT);
CREATE TEMPORARY TABLE date_reminder_deliveries (id BIGINT PRIMARY KEY, date_setting_id BIGINT, status VARCHAR(32));
INSERT INTO tasks VALUES (41,NULL,2,NULL);
INSERT INTO date_settings VALUES (51,'task',41);
INSERT INTO date_reminder_deliveries VALUES (61,51,'pending'),(62,51,'displayed');`
	for _, tc := range []struct {
		name  string
		query string
		want  int64
	}{
		{"existing", softDeleteTaskWithRemindersSQL(41, 2), 1},
		{"missing", softDeleteTaskWithRemindersSQL(99, 2), 0},
		{"repeated", strings.Replace(softDeleteTaskWithRemindersSQL(41, 2), "SELECT @task_affected AS affected", "DO @task_affected", 1) + softDeleteTaskWithRemindersSQL(41, 2), 0},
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
		})
	}
	query := strings.Replace(softDeleteTaskWithRemindersSQL(41, 2), "SELECT @task_affected AS affected", "DO @task_affected", 1)
	rows, err := s.queryRows(setup + query + `SELECT (SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL) AS visible_tasks, SUM(status='pending') AS pending, SUM(status='displayed') AS displayed FROM date_reminder_deliveries;`)
	if err != nil || len(rows) != 1 || rows[0]["visible_tasks"] != "0" || rows[0]["pending"] != "0" || rows[0]["displayed"] != "1" {
		t.Fatalf("delete/reminder persistence: rows=%v err=%v", rows, err)
	}
}
