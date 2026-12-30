package store

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestGeneratedCasesScopedAcrossDashboardAndReports(t *testing.T) {
	s := NewMemoryStore()
	s.testCases = map[int64]domain.TestCase{
		1: {ID: 1, ProjectID: 1, CreatedBy: 1, Source: "ai", Status: "draft"},
		2: {ID: 2, ProjectID: 1, CreatedBy: 2, AIJobID: 32, Status: "draft"},
		3: {ID: 3, ProjectID: 1, CreatedBy: 1, Source: "manual", Status: "draft"},
		4: {ID: 4, ProjectID: 1, CreatedBy: 2, Source: "ai", Status: "pending_review"},
		5: {ID: 5, ProjectID: 1, CreatedBy: 2, Source: "ai", Status: "deprecated"},
		6: {ID: 6, ProjectID: 1, Source: "ai", Status: "draft"},
		7: {ID: 7, ProjectID: 1, CreatedBy: 2, Source: "ai", Status: "in_library"},
		8: {ID: 8, ProjectID: 2, CreatedBy: 1, Source: "ai", Status: "draft"},
	}
	s.testRuns = map[int64]domain.TestRun{1: {ID: 1, ProjectID: 1}}
	s.testRunResults = map[int64]domain.TestRunResult{
		1: {ID: 1, TestRunID: 1, TestCaseID: 2, Result: "failed"},
		2: {ID: 2, TestRunID: 1, TestCaseID: 7, Result: "passed"},
	}
	for _, test := range []struct {
		viewer int64
		want   []int64
		runs   int
	}{
		{0, []int64{3, 4, 7}, 1},
		{1, []int64{1, 3, 4, 7}, 1},
		{2, []int64{2, 3, 4, 5, 7}, 2},
	} {
		ctx := WithTestCaseViewer(context.Background(), test.viewer)
		items, err := s.InstrumentItems(ctx, 1, "test_cases")
		if err != nil {
			t.Fatal(err)
		}
		var ids []int64
		for _, item := range items {
			ids = append(ids, item.ID)
		}
		if !slices.Equal(ids, test.want) {
			t.Fatalf("viewer %d dashboard got %v, want %v", test.viewer, ids, test.want)
		}
		stats, err := s.ProjectStatsContext(ctx, 1)
		if err != nil || stats.TestCasesTotal != len(ids) || stats.TestResultsTotal != test.runs || len(s.ListTestRunResults(1, test.viewer)) != test.runs {
			t.Fatalf("viewer %d report does not match visible rows: %+v, %v", test.viewer, stats, err)
		}
		_, err = readProjectStatsForViewer(1, test.viewer, func(query string) ([]map[string]string, error) {
			if !strings.Contains(query, testCaseVisibleSQL("", test.viewer)) || !strings.Contains(query, testResultVisibleSQL(test.viewer)) || strings.Contains(query, "%!") {
				t.Fatalf("unscoped report for %d: %s", test.viewer, query)
			}
			return nil, nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}

func TestPrivateGeneratedDraftCannotBeAssignedOrAnnotatedByOthers(t *testing.T) {
	s := NewMemoryStore()
	owner, _ := s.UserByID(1)
	other, _ := s.UserByID(2)
	s.testCases[10] = domain.TestCase{ID: 10, ProjectID: 1, CreatedBy: owner.ID, Source: "ai", Status: "draft"}
	if _, err := s.AssignTestCase(10, other.ID, owner); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("owner assigned draft without review: %v", err)
	}
	if _, err := s.UpdateTestCase(10, UpdateTestCaseInput{Title: "draft", AssigneeID: other.ID}, owner); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("owner assigned draft through edit: %v", err)
	}
	if _, err := s.AssignTestCase(10, other.ID, other); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user assigned a private case: %v", err)
	}
	comment := CreateCommentInput{ProjectID: 1, TargetType: "test_case", TargetID: 10, Content: "review"}
	attachment := CreateAttachmentInput{ProjectID: 1, TargetType: "test_case", TargetID: 10, FileName: "notes.txt", FileSize: 10, StorageKey: "notes"}
	if _, err := s.CreateComment(comment, other); !errors.Is(err, ErrNotFound) {
		t.Fatalf("comment before review: %v", err)
	}
	if _, err := s.CreateAttachment(attachment, other); !errors.Is(err, ErrNotFound) {
		t.Fatalf("attachment before review: %v", err)
	}
	if _, err := s.ReviewTestCase(10, "pending_review", owner); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateComment(comment, other); err != nil {
		t.Fatalf("comment after review submission: %v", err)
	}
	if _, err := s.CreateAttachment(attachment, other); err != nil {
		t.Fatalf("attachment after review submission: %v", err)
	}
}
