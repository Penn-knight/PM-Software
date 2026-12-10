package store

import (
	"errors"
	"maps"
	"os"
	"slices"
	"testing"

	"project-management-system/backend/internal/domain"
)

// Compare against the existing reads on an unmodified database, including option order.
func TestMySQLProjectAPISettingsPageMatchesIndividualReads(t *testing.T) {
	dsn := os.Getenv("PM_READONLY_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_READONLY_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := s.queryRows(`SELECT m.project_id, m.user_id FROM project_members m
		JOIN projects p ON p.id=m.project_id AND p.deleted_at IS NULL
		JOIN users u ON u.id=m.user_id AND u.deleted_at IS NULL AND u.status='active'
		WHERE m.role='owner' ORDER BY p.id,m.id LIMIT 1`)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) == 0 {
		t.Skip("no active project owner")
	}
	projectID, actorID := toInt64(rows[0]["project_id"]), toInt64(rows[0]["user_id"])
	calls := 0
	page, err := readProjectAPISettingsPage(projectID, actorID, func(sql string) ([]map[string]string, error) {
		calls++
		return s.queryRows(sql)
	})
	if err != nil || calls != 1 {
		t.Fatalf("settings projection: calls=%d, err=%v", calls, err)
	}
	actor, ok, err := s.AuthenticationUserByID(actorID)
	if err != nil || !ok {
		t.Fatal("owner lookup failed")
	}
	tasks, err := s.ListVisibleTaskLists(projectID, actorID)
	if err != nil {
		t.Fatal(err)
	}
	bugs, err := s.ListBugLists(projectID, actor)
	if err != nil {
		t.Fatal(err)
	}
	sameList := func(a, b domain.TaskList) bool { return a.ID == b.ID && a.ParentID == b.ParentID && a.Name == b.Name }
	if !slices.EqualFunc(page.TaskLists, tasks, sameList) || !slices.EqualFunc(page.BugLists, bugs, sameList) {
		t.Fatal("list IDs, parents, names or order differ")
	}
	members := map[int64]bool{}
	for _, m := range s.ListProjectMembers(projectID) {
		members[m.UserID] = true
	}
	var submitters []domain.User
	for _, u := range s.ListUserSummaries() {
		if u.Status == "active" && members[u.ID] {
			submitters = append(submitters, u)
		}
	}
	if !slices.EqualFunc(page.Submitters, submitters, func(a, b domain.User) bool {
		return a.ID == b.ID && a.Username == b.Username && a.DisplayName == b.DisplayName
	}) {
		t.Fatal("submitter IDs, names or order differ")
	}
	values, err := s.ProjectAPISettings(projectID)
	if err != nil || !maps.Equal(page.Values, values) {
		t.Fatal("settings differ")
	}
	if _, err := s.ReadProjectAPISettingsPage(projectID, -1); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("settings projection allowed an unknown account")
	}
}
