package store

import (
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestBugPlatformUpdatePreservesStatusWithExistingAssignee(t *testing.T) {
	subject := NewMemoryStore()
	actor, ok := subject.Authenticate("alice", "alice123")
	if !ok {
		t.Fatal("authenticate")
	}
	bug, err := subject.CreateBug(CreateBugInput{ProjectID: 1, Title: "platform edit", Type: "功能", Platforms: []string{"iOS", "PC"}}, actor)
	if err != nil {
		t.Fatal(err)
	}
	// Existing assigned people may remain on a bug returned to the new state.
	bug.AssigneeID = actor.ID
	bug.Status = domain.BugStatusNew
	subject.bugs[bug.ID] = bug
	updated, err := subject.UpdateBug(bug.ID, UpdateBugInput{Title: bug.Title, Type: bug.Type, Severity: bug.Severity, Priority: bug.Priority, AssigneeID: actor.ID, Platforms: []string{"PC"}}, actor)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Status != domain.BugStatusNew || updated.AssigneeID != actor.ID || len(updated.Platforms) != 1 || updated.Platforms[0] != "PC" {
		t.Fatalf("platform edit changed unrelated fields: %+v", updated)
	}
}

func TestBugUpdateStillAssignsWhenAssigneeActuallyChanges(t *testing.T) {
	subject := NewMemoryStore()
	actor, _ := subject.Authenticate("alice", "alice123")
	bug, err := subject.CreateBug(CreateBugInput{ProjectID: 1, Title: "assignment", Type: "功能", Platforms: []string{"PC"}}, actor)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := subject.UpdateBug(bug.ID, UpdateBugInput{Title: bug.Title, Type: bug.Type, Severity: bug.Severity, Priority: bug.Priority, AssigneeID: actor.ID, Platforms: bug.Platforms}, actor)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Status != domain.BugStatusAssigned {
		t.Fatalf("status = %s", updated.Status)
	}
}
