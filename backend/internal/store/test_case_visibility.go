package store

import (
	"context"
	"fmt"
)

type caseViewerKey struct{}

// Dashboard projections and aggregates have no full TestCase rows on which
// the HTTP layer could check ownership. Without a viewer return shared data only.
func WithTestCaseViewer(ctx context.Context, userID int64) context.Context {
	return context.WithValue(ctx, caseViewerKey{}, userID)
}

func testCaseViewer(ctx context.Context) int64 {
	id, _ := ctx.Value(caseViewerKey{}).(int64)
	return id
}

// Match domain.TestCase.VisibleTo inside SQL reads and locked selections.
// prefix is a table alias supplied by the query builder, including its dot.
func testCaseVisibleSQL(prefix string, userID int64) string {
	published := fmt.Sprintf("(%[1]sstatus NOT IN ('draft','deprecated') OR (%[1]ssource <> 'ai' AND %[1]sai_job_id = 0))", prefix)
	if userID <= 0 {
		return published
	}
	return fmt.Sprintf("(%screated_by = %d OR %s)", prefix, userID, published)
}

// Older runs may reference a draft. Hide its results too, without removing
// unrelated historical results whose original case no longer exists.
func testResultVisibleSQL(userID int64) string {
	return "NOT EXISTS (SELECT 1 FROM test_cases tc WHERE tc.id = rr.test_case_id AND NOT " + testCaseVisibleSQL("tc.", userID) + ")"
}
