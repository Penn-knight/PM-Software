package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	calendarimport "project-management-system/backend/internal/calendar"
	"project-management-system/backend/internal/domain"
)

type cliStore struct{ writes int }

func (*cliStore) ListWorkCalendarYear(int) ([]domain.WorkCalendarDay, error) { return nil, nil }
func (s *cliStore) UpsertOfficialWorkCalendar(days []domain.WorkCalendarDay) ([]domain.WorkCalendarDay, error) {
	s.writes++
	return days, nil
}

func TestRunDryRunDoesNotWriteAndDoesNotLeakDSN(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "calendar.json")
	if err := os.WriteFile(path, []byte(`{"year":2026,"source_url":"https://www.gov.cn/zhengce/content/202511/content_7047090.htm","notice_id":"国办发明电〔2025〕7号","holidays":["2026-01-01"],"workdays":["2026-01-04"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	store := &cliStore{}
	var output bytes.Buffer
	err := run([]string{"-file", path, "-dsn", "user:secret@tcp(localhost)/db", "-dry-run"}, &output, func(string) (calendarimport.Store, error) { return store, nil })
	if err != nil || store.writes != 0 || output.String() != "add=2 update=0 unchanged=0\n" {
		t.Fatalf("run() err=%v writes=%d output=%q", err, store.writes, output.String())
	}
	if strings.Contains(output.String(), "secret") {
		t.Fatal("DSN leaked")
	}
}
