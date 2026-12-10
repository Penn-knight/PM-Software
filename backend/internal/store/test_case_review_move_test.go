package store_test

import (
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
	"testing"
)

func TestReviewCaseMoveFromRejectedToLibrary(t *testing.T) {
	subject := store.NewMemoryStore()
	actor := mustAuthenticate(t, subject, "alice", "alice123")
	item, _, err := subject.CreateTestCase(store.CreateTestCaseInput{
		ProjectID: 1, Title: "移动用例", Steps: []store.CreateTestCaseStepInput{{Action: "操作", ExpectedResult: "结果"}},
	}, actor)
	if err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{domain.TestCaseStatusPendingReview, domain.TestCaseStatusRejected, domain.TestCaseStatusPendingReview, domain.TestCaseStatusRejected, domain.TestCaseStatusApproved, domain.TestCaseStatusInLibrary} {
		updated, err := subject.ReviewTestCase(item.ID, status, actor)
		if err != nil {
			t.Fatalf("move to %s: %v", status, err)
		}
		if updated.Status != status || updated.ID != item.ID {
			t.Fatalf("unexpected result: %+v", updated)
		}
	}
	if steps := subject.ListTestCaseSteps(item.ID); len(steps) != 1 || steps[0].Action != "操作" {
		t.Fatalf("steps changed: %+v", steps)
	}
}
