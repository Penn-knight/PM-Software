package store

import "testing"

func TestBugStatusesAllowEveryTransition(t *testing.T) {
	statuses := []string{"new", "assigned", "in_progress", "fixed", "ready_for_test", "verified", "closed", "reopened", "rejected", "deferred"}
	for _, from := range statuses {
		for _, to := range statuses {
			if err := validateBugTransition(from, to); err != nil {
				t.Fatalf("%s -> %s: %v", from, to, err)
			}
		}
	}
	if validateBugTransition("new", "invalid") == nil {
		t.Fatal("unknown status accepted")
	}
}
