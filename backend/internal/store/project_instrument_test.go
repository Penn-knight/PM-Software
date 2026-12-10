package store

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestInstrumentRowsRetryTruncatedCLIOutput(t *testing.T) {
	const marker = "instrument_read_complete"
	for _, tc := range []struct {
		raw   string
		count int
	}{
		{"id\n" + marker + "\n", 0},
		{"id\ttitle\n1\ttask\nid\n" + marker + "\n", 1},
	} {
		calls := 0
		rows, err := readInstrumentRows(context.Background(), "SELECT id,title FROM tasks", func(context.Context, string) ([]map[string]string, error) {
			calls++
			if calls == 1 {
				return parseTSVRows("id\ttitle\n1\tpartial"), nil
			}
			return parseTSVRows(tc.raw), nil
		})
		if err != nil || calls != 2 || len(rows) != tc.count {
			t.Fatalf("rows=%v calls=%d err=%v", rows, calls, err)
		}
	}
	rows, err := readInstrumentRows(context.Background(), "", func(context.Context, string) ([]map[string]string, error) {
		return nil, nil
	})
	if err == nil || rows != nil {
		t.Fatalf("incomplete query reported as success: %v", rows)
	}
}

func TestInstrumentBugHistory(t *testing.T) {
	s := NewMemoryStore()
	entries := []domain.ActivityLog{
		{ID: 1, ProjectID: 1, TargetType: "document", Action: "document_uploaded"},
		{ID: 2, ProjectID: 2, TargetType: "bug", Action: "status_changed"},
		{ID: 3, ProjectID: 1, TargetType: "bug", Action: "created", NewValue: "detail"},
		{ID: 4, ProjectID: 1, TargetType: "bug", Action: "updated"},
		{ID: 5, ProjectID: 1, TargetType: "bug", TargetID: 9, Action: "group_status_changed", OldValue: "中", NewValue: "已验收"},
		{ID: 6, ProjectID: 1, TargetType: "bug", TargetID: 9, Action: "status_changed", OldValue: "fixed", NewValue: "closed"},
	}
	for _, entry := range entries {
		s.activityLogs[entry.ID] = entry
	}
	got, err := s.InstrumentBugHistory(context.Background(), 1)
	if err != nil || len(got) != 3 || got[0].ID != 3 || got[0].NewValue != "" || got[1] != entries[4] || got[2] != entries[5] {
		t.Fatalf("trend events=%v err=%v", got, err)
	}
	got, err = s.InstrumentBugHistory(context.Background(), 2)
	if err != nil || len(got) != 1 || got[0] != entries[1] {
		t.Fatalf("first status change repeated: %v err=%v", got, err)
	}
}

// Exercise the projections against installed schema versions using SELECT only.
func TestReadOnlyMySQLInstrumentViews(t *testing.T) {
	dsn := os.Getenv("PM_READONLY_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_READONLY_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	projects, err := s.queryRows("SELECT id FROM projects WHERE deleted_at IS NULL ORDER BY id LIMIT 1")
	if err != nil {
		t.Fatal(err)
	}
	if len(projects) == 0 {
		t.Skip("no active project")
	}
	pid := toInt64(projects[0]["id"])
	for _, collection := range []string{"tasks", "bugs", "test_cases"} {
		items, err := s.InstrumentItems(context.Background(), pid, collection)
		if err != nil {
			t.Fatal(err)
		}
		var original any
		switch collection {
		case "tasks":
			original = s.ListTasks(pid)
		case "bugs":
			original = s.ListBugs(pid)
		case "test_cases":
			original = s.ListTestCases(pid)
		}
		raw, err := json.Marshal(original)
		if err != nil {
			t.Fatal(err)
		}
		var full []map[string]json.RawMessage
		if err := json.Unmarshal(raw, &full); err != nil {
			t.Fatal(err)
		}
		if len(full) != len(items) {
			count, queryErr := s.queryRows(fmt.Sprintf("SELECT COUNT(*) AS total FROM %s WHERE project_id=%d AND deleted_at IS NULL", collection, pid))
			t.Fatalf("project %d %s wrong row count: %d instead of %d, current SQL count=%v err=%v", pid, collection, len(items), len(full), count, queryErr)
		}
		compact, err := json.Marshal(items)
		if err != nil {
			t.Fatal(err)
		}
		var projected []map[string]json.RawMessage
		if err := json.Unmarshal(compact, &projected); err != nil {
			t.Fatal(err)
		}
		for i, row := range projected {
			if collection != "test_cases" && fmt.Sprint(items[i].CreatedBy) != string(full[i]["created_by"]) {
				t.Fatalf("%s row %d differs on created_by", collection, i)
			}
			for key, value := range row {
				if string(value) != string(full[i][key]) {
					t.Fatalf("%s row %d differs on %s", collection, i, key)
				}
			}
		}
		t.Logf("%s: %d rows, JSON array bytes %d -> %d", collection, len(full), len(raw), len(compact))
	}
	history, err := s.InstrumentBugHistory(context.Background(), pid)
	if err != nil {
		t.Fatal(err)
	}
	// All bug events are project-visible. Only the first non-transition and
	// status transitions can affect the trend or the no-history empty state.
	bugEvents, err := s.queryRows(fmt.Sprintf("SELECT id, project_id, actor_id, target_type, target_id, action, old_value, new_value, created_at FROM activity_logs WHERE project_id=%d AND target_type='bug' ORDER BY id", pid))
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for i, row := range bugEvents {
		event := activityFromRow(row)
		if !instrumentStatusChange(event.Action) {
			if i > 0 {
				continue
			}
			event.OldValue, event.NewValue = "", ""
		}
		if n >= len(history) || history[n] != event {
			t.Fatalf("trend event %d differs from full history", event.ID)
		}
		n++
	}
	if n != len(history) {
		t.Fatalf("trend events=%d, expected %d", len(history), n)
	}
	t.Logf("bug history: %d events -> %d for the trend", len(bugEvents), n)
}
