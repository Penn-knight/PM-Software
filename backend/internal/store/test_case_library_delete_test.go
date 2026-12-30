package store

import (
	"project-management-system/backend/internal/domain"
	"strings"
	"testing"
)

func TestLibraryCaseBatchDeleteSQLIsAtomic(t *testing.T) {
	sql := buildCaseDeleteSQL(7, []int64{11, 12}, domain.User{ID: 3}, false)
	for _, part := range []string{"project_id=7", "id IN (11,12)", "deleted_at IS NULL", "FOR UPDATE", "COUNT(*)=2", "source_case_id<>0", "status NOT IN ('in_library','deprecated')"} {
		if !strings.Contains(sql, part) {
			t.Fatalf("missing batch guard %q", part)
		}
	}
	for _, part := range []string{"START TRANSACTION", "COMMIT", "UPDATE test_cases", "INSERT INTO activity_logs"} {
		if strings.Count(sql, part) != 1 {
			t.Fatalf("batch must use exactly one %s", part)
		}
	}
	for _, statement := range strings.Split(sql, ";") {
		if strings.Contains(statement, "UPDATE test_cases") || strings.Contains(statement, "INSERT INTO activity_logs") {
			if !strings.Contains(statement, "WHERE @case_delete_ok") {
				t.Fatal("mutation missing whole-selection guard")
			}
		}
	}
}

func TestGeneratedCaseBatchDeleteOnlyRemovesSelectedDrafts(t *testing.T) {
	store := NewMemoryStore()
	actor, _ := store.UserByID(1)
	for _, item := range []domain.TestCase{
		{ID: 101, ProjectID: 1, Source: "ai", Status: "draft", CreatedBy: actor.ID},
		{ID: 102, ProjectID: 1, Source: "ai", Status: "pending_review"},
		{ID: 103, ProjectID: 1, Source: "manual", Status: "draft"},
		{ID: 104, ProjectID: 2, Source: "ai", Status: "draft", CreatedBy: actor.ID},
		{ID: 105, ProjectID: 1, Source: "ai", Status: "draft", CreatedBy: 2},
		{ID: 106, ProjectID: 1, Source: "ai", Status: "deprecated", CreatedBy: 2},
		{ID: 107, ProjectID: 1, Source: "ai", Status: "draft"},
		{ID: 108, ProjectID: 1, AIJobID: 19, Status: "draft", CreatedBy: actor.ID},
	} {
		store.testCases[item.ID] = item
	}
	for _, invalid := range []int64{102, 103, 104, 105, 106, 107} {
		if _, err := store.DeleteTestCaseBatch(1, []int64{101, invalid}, actor, true); err == nil || store.testCases[101].Status != "draft" {
			t.Fatalf("invalid batch containing %d must preserve the draft", invalid)
		}
	}
	for attempt := 0; attempt < 2; attempt++ {
		result, err := store.DeleteTestCaseBatch(1, []int64{101, 108}, actor, true)
		if err != nil || len(result) != 2 || result[0].Status != "deprecated" || result[1].Status != "deprecated" {
			t.Fatalf("delete or retry failed: %v, %v", result, err)
		}
	}
	sql := buildCaseDeleteSQL(1, []int64{101}, actor, true)
	if !strings.Contains(sql, "status NOT IN ('draft','deprecated') OR (source<>'ai' AND ai_job_id=0)") || !strings.Contains(sql, testCaseVisibleSQL("", actor.ID)) {
		t.Fatal("SQL must guard both status and source")
	}
}
