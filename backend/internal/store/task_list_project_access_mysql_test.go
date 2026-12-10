package store

import (
	"os"
	"testing"
)

// Read-only integration check against existing project membership and lists.
func TestMySQLProjectMemberListVisibility(t *testing.T) {
	dsn := os.Getenv("PM_READONLY_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_READONLY_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := s.queryRows(`SELECT m.project_id,m.user_id FROM project_members m JOIN users u ON u.id=m.user_id JOIN projects p ON p.id=m.project_id WHERE u.status='active' AND p.deleted_at IS NULL AND EXISTS(SELECT 1 FROM task_lists l WHERE l.project_id=m.project_id) ORDER BY (m.role='owner'),m.id LIMIT 1`)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) == 0 {
		t.Skip("no project member/list fixture available")
	}
	project, userID := toInt64(rows[0]["project_id"]), toInt64(rows[0]["user_id"])
	user, ok := s.UserByID(userID)
	if !ok {
		t.Fatal("member not found")
	}
	lists, err := s.ListVisibleTaskLists(project, userID)
	if err != nil {
		t.Fatal(err)
	}
	all := s.ListTaskLists(project)
	if len(lists) != len(all) {
		t.Fatalf("member sees %d of %d project lists", len(lists), len(all))
	}
	for i, list := range lists {
		if list.ID != all[i].ID {
			t.Fatal("project list mismatch")
		}
	}
	groups, err := s.ListTaskGroups(project, user)
	if err != nil {
		t.Fatal(err)
	}
	for _, group := range groups {
		if group.ProjectID != project {
			t.Fatal("cross-project group returned")
		}
	}
}
