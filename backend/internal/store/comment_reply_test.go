package store_test

import (
	"project-management-system/backend/internal/store"
	"testing"
)

func TestCommentReplyPersistenceAndPermissions(t *testing.T) {
	s := store.NewMemoryStore()
	a := mustAuthenticate(t, s, "alice", "alice123")
	b := mustAuthenticate(t, s, "bob", "bob123")
	bug, err := s.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "reply test"}, a)
	if err != nil {
		t.Fatal(err)
	}
	root, err := s.CreateComment(store.CreateCommentInput{ProjectID: 1, TargetType: "bug", TargetID: bug.ID, Content: "parent"}, a)
	if err != nil {
		t.Fatal(err)
	}
	reply, err := s.CreateComment(store.CreateCommentInput{ProjectID: 1, TargetType: "bug", TargetID: bug.ID, Content: "reply", ParentID: root.ID}, b)
	if err != nil {
		t.Fatal(err)
	}
	if reply.ParentID != root.ID {
		t.Fatal("parent not persisted")
	}
	if _, err = s.UpdateComment(reply.ID, "no", a); err == nil {
		t.Fatal("unauthorized edit allowed")
	}
	if _, err = s.UpdateComment(reply.ID, "updated", b); err != nil {
		t.Fatal(err)
	}
	if err = s.DeleteComment(root.ID, a); err == nil {
		t.Fatal("parent with reply deleted")
	}
	if err = s.DeleteComment(reply.ID, b); err != nil {
		t.Fatal(err)
	}
	if err = s.DeleteComment(root.ID, a); err != nil {
		t.Fatal(err)
	}
	if _, err = s.CreateComment(store.CreateCommentInput{ProjectID: 1, TargetType: "bug", TargetID: bug.ID, Content: "bad", ParentID: root.ID}, a); err == nil {
		t.Fatal("missing parent accepted")
	}
}
