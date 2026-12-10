package store

import (
	"context"
	"errors"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestWorkItemReadsRejectIncompleteResults(t *testing.T) {
	failure := errors.New("database unavailable")
	for _, kind := range []string{"task", "bug"} {
		steps := 2
		if kind == "bug" {
			steps = 3
		}
		for failAt := 1; failAt <= steps; failAt++ {
			calls := 0
			query := func(string) ([]map[string]string, error) {
				calls++
				if calls == failAt {
					return nil, failure
				}
				return []map[string]string{{"id": "1", "created_by": "2"}}, nil
			}
			if kind == "task" {
				items, err := readTasks(1, query)
				if !errors.Is(err, failure) || items != nil {
					t.Fatalf("task step %d: items=%v err=%v", failAt, items, err)
				}
			} else {
				items, err := readBugs(1, query)
				if !errors.Is(err, failure) || items != nil {
					t.Fatalf("bug step %d: items=%v err=%v", failAt, items, err)
				}
			}
		}
	}
}

func TestMySQLReadCancellationWhileWaitingForSlot(t *testing.T) {
	for i := 0; i < cap(mysqlQuerySlots); i++ {
		mysqlQuerySlots <- struct{}{}
	}
	defer func() {
		for i := 0; i < cap(mysqlQuerySlots); i++ {
			<-mysqlQuerySlots
		}
	}()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := (&MySQLCLIStore{}).queryRowsContext(ctx, "SELECT 1")
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("got %v", err)
	}
}

func TestMySQLBatchTextRoundTrip(t *testing.T) {
	for _, arg := range (&MySQLCLIStore{mysqlPath: "mysql"}).command("SELECT 1").Args {
		if arg == "--raw" {
			t.Fatal("raw output corrupts TSV text boundaries")
		}
	}
	rows := parseTSVRows("id\tdescription\n1\tfirst\\nsecond\\tcolumn\\r\\0\\\\path  \n")
	want := "first\nsecond\tcolumn\r\x00\\path  "
	if len(rows) != 1 || rows[0]["description"] != want {
		t.Fatalf("round trip: %#v", rows)
	}
	if got := splitTSVLine(`literal\\n`)[0]; strings.Contains(got, "\n") {
		t.Fatalf("literal escape changed: %q", got)
	}
}

func TestTaskDetailRelationsReadOnlyMatchingRows(t *testing.T) {
	task := domain.Task{ID: 27, ProjectID: 3}
	for _, hasRelations := range []bool{false, true} {
		var calls int
		read := &workItemRead{query: func(sql string) ([]map[string]string, error) {
			calls++
			var filter string
			switch {
			case strings.Contains(sql, "FROM attachments"):
				filter = "target_id IN (8)"
			case strings.Contains(sql, "FROM tasks"), strings.Contains(sql, "FROM task_followers"):
				filter = "parent_task_id = 27"
			case strings.Contains(sql, "FROM bugs"), strings.Contains(sql, "FROM bug_followers"):
				filter = "related_task_id = 27"
			case strings.Contains(sql, "FROM test_cases"):
				filter = "source_task_id = 27"
			default:
				t.Fatalf("unexpected query %s", sql)
			}
			if !strings.Contains(sql, filter) || !strings.Contains(sql, "deleted_at IS NULL") || (!strings.Contains(sql, "FROM attachments") && !strings.Contains(sql, "project_id = 3")) {
				t.Fatalf("unscoped query: %s", sql)
			}
			if hasRelations {
				return []map[string]string{{"id": "8", "created_by": "6"}}, nil
			}
			return nil, nil
		}}
		children, bugs, cases, err := readTaskRelations(task, read)
		want, callsWant := 0, 3
		if hasRelations {
			want, callsWant = 1, 6
		}
		if err != nil || len(children) != want || len(bugs) != want || len(cases) != want || calls != callsWant {
			t.Fatalf("data=%v counts %d/%d/%d calls %d err=%v", hasRelations, len(children), len(bugs), len(cases), calls, err)
		}
	}
}
