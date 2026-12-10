package store

import (
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestBugUpdateDatesPreservesHistoricalValues(t *testing.T) {
	bug := domain.Bug{StartDate: "2025-11-05", DueDate: "2025-10-31"}
	text := func(value string) *string { return &value }
	for _, tc := range []struct {
		name       string
		input      UpdateBugInput
		start, due string
		invalid    bool
	}{
		{"version only", UpdateBugInput{FoundVersionID: 2}, bug.StartDate, bug.DueDate, false},
		{"unchanged dates", UpdateBugInput{StartDate: &bug.StartDate, DueDate: &bug.DueDate}, bug.StartDate, bug.DueDate, false},
		{"correct start", UpdateBugInput{StartDate: text("2025-10-30")}, "2025-10-30", bug.DueDate, false},
		{"correct deadline", UpdateBugInput{DueDate: text("2025-11-06")}, bug.StartDate, "2025-11-06", false},
		{"clear deadline", UpdateBugInput{DueDate: text("")}, bug.StartDate, "", false},
		{"changed reversed dates", UpdateBugInput{DueDate: text("2025-10-30")}, "", "", true},
		{"invalid format", UpdateBugInput{StartDate: text("invalid")}, "", "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			start, due, err := normalizeBugUpdateDates(bug, tc.input)
			if (err != nil) != tc.invalid || start != tc.start || due != tc.due {
				t.Fatalf("got %q %q %v", start, due, err)
			}
		})
	}
}

func TestBugVersionUpdateSQLDoesNotWriteDates(t *testing.T) {
	sql, err := buildUpdateBugSQL(1, UpdateBugInput{Title: "existing", FoundVersionID: 2}, domain.User{ID: 2}, "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sql, "found_version_id = 2") || strings.Contains(sql, "start_date =") || strings.Contains(sql, "due_date =") {
		t.Fatalf("version update must leave dates untouched: %s", sql)
	}
}
