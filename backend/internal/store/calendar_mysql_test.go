package store

import (
	"os"
	"strings"
	"testing"
)

func TestMySQLCalendarInsertsSelectLastInsertID(t *testing.T) {
	checks := []struct {
		file string
		fn   string
	}{
		{file: "project_calendars.go", fn: "func (s *MySQLCLIStore) CreateProjectCalendar("},
		{file: "calendar_events.go", fn: "func (s *MySQLCLIStore) CreateCalendarEvent("},
	}
	for _, tc := range checks {
		raw, err := os.ReadFile(tc.file)
		if err != nil {
			t.Fatalf("read %s: %v", tc.file, err)
		}
		body := sourceFunctionBody(t, string(raw), tc.fn)
		if !strings.Contains(body, "SELECT LAST_INSERT_ID() AS id;") {
			t.Fatalf("%s (%s) calls execInsert without selecting LAST_INSERT_ID() AS id, which causes MySQLCLIStore.execInsert to return ErrNotFound", tc.fn, tc.file)
		}
	}
}
