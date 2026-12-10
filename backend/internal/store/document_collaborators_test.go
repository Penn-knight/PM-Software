package store

import (
	"errors"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestDocumentGrantFollowsMembershipLifetime(t *testing.T) {
	s := NewMemoryStore()
	author, _ := s.UserByID(2)
	user, _ := s.UserByID(3)
	membership := AddProjectMemberInput{ProjectID: 1, UserID: user.ID, Role: domain.ProjectRoleDeveloper}
	member, err := s.AddProjectMember(membership)
	if err != nil {
		t.Fatal(err)
	}
	doc, err := s.CreateAttachment(CreateAttachmentInput{ProjectID: 1, TargetType: "document", TargetID: 1, FileName: "计划.xlsx", FileSize: 8, StorageKey: "v1"}, author)
	if err != nil {
		t.Fatal(err)
	}
	save := func(expected, next string) error {
		return s.SaveDocumentEditor(1, doc.ID, expected, CreateAttachmentInput{StorageKey: next}, []byte("{}"), user)
	}
	grant := func(id int64, role DocumentCollaboratorRole) {
		t.Helper()
		if err := s.SetDocumentResourceGrant(1, doc.ID, "", id, DocumentGrant{Role: role}, author); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want bool) {
		t.Helper()
		users, err := s.DocumentResourceGrants(1, doc.ID, "")
		if err != nil || users[member.ID].access().CanEdit != want {
			t.Fatalf("active grants = %v, %v; want %v", users, err, want)
		}
	}
	check(false)
	if err := save("v1", "denied"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("uninvited save: %v", err)
	}
	grant(member.ID, DocumentReader)
	readers, err := s.DocumentResourceGrants(1, doc.ID, "")
	if edit, invited := readers[member.ID]; err != nil || !invited || edit.access().CanEdit {
		t.Fatalf("reader invitation missing: %v, %v", readers, err)
	}
	if err := save("v1", "denied"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("reader save: %v", err)
	}
	grant(member.ID, DocumentEditor)
	grant(member.ID, DocumentEditor)
	check(true)
	if err := save("v1", "v2"); err != nil {
		t.Fatal(err)
	}
	if err := s.RestoreDocument(1, doc.ID, "v2", "v1", CreateAttachmentInput{StorageKey: "restored"}, user); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("invitee restored the document: %v", err)
	}
	if err := s.ManageDocument(1, doc.ID, "", "改名", false, user); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("invitee renamed the document: %v", err)
	}
	grant(member.ID, DocumentReader)
	if err := save("v2", "denied"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("downgraded reader save: %v", err)
	}
	grant(member.ID, RemoveDocumentCollaborator)
	grant(member.ID, RemoveDocumentCollaborator)
	if remaining, err := s.DocumentResourceGrants(1, doc.ID, ""); err != nil || len(remaining) != 0 {
		t.Fatalf("reader invitation survived removal: %v, %v", remaining, err)
	}
	check(false)
	if err := save("v2", "denied"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("revoked save: %v", err)
	}
	grant(member.ID, DocumentEditor)
	record := s.users[user.ID]
	record.User.Status = "disabled"
	s.users[user.ID] = record
	check(false)
	if err := save("v2", "denied"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("disabled save: %v", err)
	}
	record.User.Status = "active"
	s.users[user.ID] = record
	if _, err = s.UpdateProjectMemberRole(1, member.ID, domain.ProjectRoleObserver); err != nil {
		t.Fatal(err)
	}
	check(true)
	grant(member.ID, DocumentEditor)
	if _, err = s.RemoveProjectMember(1, member.ID); err != nil {
		t.Fatal(err)
	}
	rejoined, err := s.AddProjectMember(membership)
	if err != nil {
		t.Fatal(err)
	}
	if rejoined.ID == member.ID {
		t.Fatal("membership identity reused")
	}
	check(false)
	if err := save("v2", "denied"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("rejoined member inherited a grant: %v", err)
	}
	if err := s.SetDocumentResourceGrant(1, doc.ID, "", member.ID, DocumentGrant{Role: DocumentEditor}, author); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stale member grant: %v", err)
	}
	if _, err := s.DocumentResourceGrants(2, doc.ID, ""); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-project grants: %v", err)
	}
	if err := s.SetDocumentResourceGrant(2, doc.ID, "", rejoined.ID, DocumentGrant{Role: DocumentEditor}, author); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-project invitation: %v", err)
	}
	grant(rejoined.ID, DocumentEditor)
	member = rejoined
	check(true)
	if err := save("v2", "v3"); err != nil {
		t.Fatal(err)
	}
}
