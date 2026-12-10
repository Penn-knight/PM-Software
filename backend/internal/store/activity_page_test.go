package store

import (
	"errors"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestActivityPageHistoryFilteringAndStableCursor(t *testing.T) {
	s := NewMemoryStore()
	zone := time.FixedZone("CST", 8*3600)
	day := time.Date(2026, 7, 14, 0, 0, 0, 0, zone)
	s.activityLogs = map[int64]domain.ActivityLog{}
	for i := int64(1); i <= 125; i++ {
		s.activityLogs[i] = domain.ActivityLog{ID: i, ProjectID: 7, TargetType: "task", CreatedAt: day.Add(time.Duration(i) * time.Minute)}
	}
	s.activityLogs[126] = domain.ActivityLog{ID: 126, ProjectID: 8, TargetType: "task", CreatedAt: day}
	s.activityLogs[127] = domain.ActivityLog{ID: 127, ProjectID: 7, TargetType: "bug", CreatedAt: day.AddDate(0, 0, 1)}
	filter := ActivityPageFilter{ProjectIDs: []int64{7}, TargetType: "task", From: day, Until: day.AddDate(0, 0, 1), Limit: 50}
	first, _ := s.ListActivityPage(filter)
	if len(first.Logs) != 50 || !first.HasMore || first.NextCursor != 76 {
		t.Fatalf("first: %+v", first)
	}
	// A new entry arriving after the first page must not duplicate or shift older pages.
	s.activityLogs[128] = domain.ActivityLog{ID: 128, ProjectID: 7, TargetType: "task", CreatedAt: day.Add(time.Hour)}
	filter.BeforeID = first.NextCursor
	second, _ := s.ListActivityPage(filter)
	if len(second.Logs) != 50 || second.Logs[0].ID != 75 || second.NextCursor != 26 {
		t.Fatalf("second: %+v", second)
	}
	filter.BeforeID = second.NextCursor
	last, _ := s.ListActivityPage(filter)
	if len(last.Logs) != 25 || last.HasMore || last.NextCursor != 0 {
		t.Fatalf("last: %+v", last)
	}
	empty, _ := s.ListActivityPage(ActivityPageFilter{})
	if len(empty.Logs) != 0 {
		t.Fatal("unscoped query exposed history")
	}
}

func TestActivityPageSQLRestrictsScopeAndBoundsRead(t *testing.T) {
	sql := activityPageSQL(ActivityPageFilter{ProjectIDs: []int64{7, 8}, TargetType: "bug", BeforeID: 100, Limit: 50})
	for _, part := range []string{"project_id IN (7,8)", "target_type = 'bug'", "id < 100", "ORDER BY id DESC LIMIT 51"} {
		if !strings.Contains(sql, part) {
			t.Fatal(fmt.Sprintf("missing %s: %s", part, sql))
		}
	}
	if activityPageSQL(ActivityPageFilter{}) != "" {
		t.Fatal("empty scope must not query")
	}
}

func TestDashboardActivityCandidatesPreserveLegacyTopItems(t *testing.T) {
	const limit = 20
	for _, tc := range []struct {
		name                                    string
		count, year, duplicateRank, wantQueries int
	}{
		{"distinct", 87, 2026, 0, 1},
		{"tie outside window", 87, 2026, 23, 1},
		{"tie within window", 87, 2026, 3, 2},
		{"tie across cutoff", 87, 2026, 20, 2},
		{"exact window with ties", 20, 2026, 2, 1},
		{"historical local times", 87, 1991, 0, 2},
		{"empty", 0, 2026, 0, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rows := make([]map[string]string, tc.count)
			base := time.Date(tc.year, 4, 14, 1, 55, 0, 0, time.UTC)
			for rank := 1; rank <= tc.count; rank++ {
				second := rank
				if rank == tc.duplicateRank+1 && tc.duplicateRank != 0 {
					second--
				}
				// Input IDs deliberately differ from time order.
				i := rank % tc.count
				rows[i] = map[string]string{"id": strconv.Itoa(i + 1), "created_at": base.Add(-time.Duration(second) * time.Second).Format("2006-01-02 15:04:05")}
			}
			legacy := make([]domain.ActivityLog, len(rows))
			for i, row := range rows {
				legacy[i] = activityFromRow(row)
			}
			queries := 0
			query := func(sql string) ([]map[string]string, error) {
				queries++
				if !strings.Contains(sql, "WHERE project_id = 7 AND "+activityVisibleSQL(9)) {
					t.Fatalf("missing original visibility filter: %s", sql)
				}
				if strings.HasSuffix(sql, "ORDER BY id") {
					return rows, nil
				}
				if !strings.HasSuffix(sql, "ORDER BY created_at DESC LIMIT 21") {
					t.Fatalf("unexpected query: %s", sql)
				}
				result := slices.Clone(rows)
				sort.Slice(result, func(i, j int) bool { return result[i]["created_at"] > result[j]["created_at"] })
				return result[:min(len(result), limit+1)], nil
			}
			actual := dashboardActivityCandidates(7, 9, limit, query)
			top := func(logs []domain.ActivityLog) []domain.ActivityLog {
				sort.Slice(logs, func(i, j int) bool { return logs[i].CreatedAt.After(logs[j].CreatedAt) })
				return logs[:min(limit, len(logs))]
			}
			sameEntry := func(a, b domain.ActivityLog) bool { return a.ID == b.ID && a.CreatedAt.Equal(b.CreatedAt) }
			if queries != tc.wantQueries || !slices.EqualFunc(top(actual), top(legacy), sameEntry) {
				t.Fatalf("queries=%d want=%d, result=%v want=%v", queries, tc.wantQueries, actual, legacy)
			}
		})
	}
}

func TestDashboardActivityReadErrorDoesNotUsePartialRows(t *testing.T) {
	for _, failOn := range []int{1, 2} {
		calls := 0
		result := dashboardActivityCandidates(7, 9, 20, func(string) ([]map[string]string, error) {
			calls++
			tied := make([]map[string]string, 21)
			if calls == failOn {
				return tied, errors.New("database read failed")
			}
			return tied, nil
		})
		if calls != failOn || result != nil {
			t.Fatalf("failed read %d: calls=%d rows=%+v", failOn, calls, result)
		}
	}
}

func TestActivityPageModuleScopeIncludesGroupsButNotOtherProjectsOrModules(t *testing.T) {
	s := NewMemoryStore()
	s.activityLogs = map[int64]domain.ActivityLog{
		1: {ID: 1, ProjectID: 7, TargetType: "task"},
		2: {ID: 2, ProjectID: 7, TargetType: "task_group"},
		3: {ID: 3, ProjectID: 7, TargetType: "bug"},
		4: {ID: 4, ProjectID: 8, TargetType: "task"},
	}
	filter := ActivityPageFilter{ProjectIDs: []int64{7}, TargetTypes: []string{"task", "task_group"}, Limit: 1}
	page, err := s.ListActivityPage(filter)
	if err != nil || len(page.Logs) != 1 || page.Logs[0].ID != 2 {
		t.Fatal(page, err)
	}
	sql := activityPageSQL(filter)
	for _, part := range []string{"project_id IN (7)", "target_type IN ('task','task_group')", "ORDER BY id DESC LIMIT 2"} {
		if !strings.Contains(sql, part) {
			t.Fatal(sql)
		}
	}
}
