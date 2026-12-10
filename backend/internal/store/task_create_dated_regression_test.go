package store

import (
	"fmt"
	"os"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestTaskInsertGuardPreservesSelectConditions(t *testing.T) {
	query := "INSERT INTO tasks (project_id, title) SELECT 3, 'regression' FROM projects WHERE id = 3 AND (TRUE)"
	got := guardTaskInsertSQL(query, "@allowed = 1")
	if strings.Contains(got, "AND (TRUE) WHERE") {
		t.Fatalf("duplicate WHERE in task insert: %s", got)
	}
	if !strings.Contains(got, "@allowed = 1") || !strings.Contains(got, "WHERE id = 3 AND (TRUE)") {
		t.Fatalf("lost creation guard: %s", got)
	}
}

// Opt-in against an already migrated MySQL database. Every write is rolled back.
func TestMySQLDatedTaskCreationRollback(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := s.queryRows("SELECT p.id AS project_id, m.user_id FROM projects p JOIN project_members m ON m.project_id = p.id WHERE p.deleted_at IS NULL AND m.role = 'owner' ORDER BY p.id LIMIT 1")
	if err != nil || len(rows) != 1 {
		t.Fatalf("test project unavailable: %v", err)
	}
	projectID, actorID := toInt64(rows[0]["project_id"]), toInt64(rows[0]["user_id"])
	actor := domain.User{ID: actorID, CompanyRole: domain.CompanyRoleMember}
	settings := map[string]domain.DateSetting{"start_date": {StartAt: "2099-09-07T00:00:00+08:00"}, "due_date": {EndAt: "2099-09-28T00:00:00+08:00"}}
	for _, allowed := range []bool{true, false} {
		t.Run(fmt.Sprint(allowed), func(t *testing.T) {
			insert := fmt.Sprintf("INSERT INTO tasks (project_id, title, type, status, priority, assignee_id, start_date, due_date, created_by, updated_by) SELECT %d, 'dated-create-rollback-check', 'other', 'new', 'P2', %d, '2099-09-07', '2099-09-28', %d, %d FROM projects WHERE id = %d AND deleted_at IS NULL AND (%t)", projectID, actorID, actorID, actorID, projectID, allowed)
			query := buildCreateTaskWithDateSettingsSQL(insert, projectID, settings, []int64{actorID}, nil, actor)
			end := strings.Index(query, "SELECT @created_task_id AS id")
			query = query[:end] + "SELECT t.id, t.status, t.created_by, t.assignee_id, t.start_date, t.due_date, (SELECT COUNT(*) FROM date_settings WHERE entity_type='task' AND entity_id=t.id) AS dates, (SELECT COUNT(*) FROM task_followers WHERE task_id=t.id) AS followers FROM tasks t WHERE t.id=@created_task_id; ROLLBACK;"
			saved, err := s.queryRows(query)
			if err != nil {
				t.Fatal(err)
			}
			if !allowed {
				if len(saved) != 0 {
					t.Fatal("rejected field condition still inserted task")
				}
				return
			}
			if len(saved) != 1 {
				t.Fatalf("created rows = %d", len(saved))
			}
			row := saved[0]
			if row["status"] != "new" || toInt64(row["created_by"]) != actorID || toInt64(row["assignee_id"]) != actorID || row["start_date"] != "2099-09-07" || row["due_date"] != "2099-09-28" || row["dates"] != "2" || row["followers"] != "1" {
				t.Fatalf("incomplete saved task: %v", row)
			}
			remaining, err := s.queryRows("SELECT id FROM tasks WHERE id=" + row["id"])
			if err != nil || len(remaining) != 0 {
				t.Fatalf("rollback failed: %v", err)
			}
		})
	}
}
