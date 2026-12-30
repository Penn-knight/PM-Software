package store

import (
	"errors"
	"strings"
	"testing"
)

func TestDashboardGroupsSingleScopedQuery(t *testing.T) {
	reads := 0
	tasks, bugs, err := readDashboardGroups(42, func(sql string) ([]map[string]string, error) {
		reads++
		for _, part := range []string{
			"JOIN task_lists l ON l.id=g.task_list_id AND l.project_id=g.project_id",
			"JOIN bug_lists l ON l.id=g.bug_list_id AND l.project_id=g.project_id",
			"g.project_id=42 AND g.task_list_id>0", "g.project_id=42 AND g.bug_list_id>0",
			"ORDER BY sort_key,id",
		} {
			if !strings.Contains(sql, part) {
				t.Fatalf("missing %s in %s", part, sql)
			}
		}
		if strings.Contains(sql, "COUNT(") {
			t.Fatal("unexpected per-group count")
		}
		return []map[string]string{
			{"project_id": "42", "task_list_id": "5", "bug_list_id": "0", "id": "9", "name": "待开始"},
			{"project_id": "42", "task_list_id": "0", "bug_list_id": "6", "id": "9", "name": "已解决"},
		}, nil
	})
	if err != nil || reads != 1 || len(tasks) != 1 || tasks[0].TaskListID != 5 || tasks[0].Name != "待开始" ||
		len(bugs) != 1 || bugs[0].BugListID != 6 || bugs[0].Name != "已解决" {
		t.Fatalf("reads=%d tasks=%+v bugs=%+v err=%v", reads, tasks, bugs, err)
	}
	failure := errors.New("query failed")
	_, _, err = readDashboardGroups(42, func(string) ([]map[string]string, error) { return nil, failure })
	if !errors.Is(err, failure) {
		t.Fatalf("group query error suppressed: %v", err)
	}
}
