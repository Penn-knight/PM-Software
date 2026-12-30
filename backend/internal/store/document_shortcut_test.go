package store

import (
	"errors"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestImportDocumentShortcutPreservesDocumentAndHistory(t *testing.T) {
	for _, ext := range []string{".docx", ".xlsx"} {
		t.Run(ext, func(t *testing.T) {
			s := NewMemoryStore()
			owner, _ := s.UserByID(2)
			other, _ := s.UserByID(3)
			member, err := s.AddProjectMember(AddProjectMemberInput{ProjectID: 1, UserID: other.ID, Role: domain.ProjectRoleDeveloper})
			if err != nil {
				t.Fatal(err)
			}
			const folder = "project/评审"
			if err := s.CreateDocumentFolder(1, folder, owner); err != nil {
				t.Fatal(err)
			}
			doc, err := s.CreateAttachment(CreateAttachmentInput{
				ProjectID: 1, TargetType: "document", TargetID: 1, DocumentPath: folder,
				FileName: "需求.v2.URL", FileSize: 10, ContentType: "text/plain", StorageKey: "shortcut",
			}, owner)
			if err != nil {
				t.Fatal(err)
			}
			if err := s.SetDocumentResourceGrant(1, doc.ID, "", member.ID, DocumentGrant{Role: DocumentManager}, owner); err != nil {
				t.Fatal(err)
			}
			imported := CreateAttachmentInput{FileName: "不同名称" + ext, FileSize: 512, StorageKey: "office", ContentType: "application/zip"}
			if err := s.ImportDocumentShortcut(1, doc.ID, doc.StorageKey, imported, other); !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("a manager imported someone else's shortcut: %v", err)
			}
			invalid := imported
			invalid.FileName = "需求.pdf"
			if err := s.ImportDocumentShortcut(1, doc.ID, doc.StorageKey, invalid, owner); !errors.Is(err, ErrInvalidState) {
				t.Fatalf("unexpected format accepted: %v", err)
			}
			if err := s.ImportDocumentShortcut(1, doc.ID, "outdated", imported, owner); !errors.Is(err, ErrVersionConflict) {
				t.Fatalf("stale shortcut revision accepted: %v", err)
			}
			if err := s.ImportDocumentShortcut(1, doc.ID, doc.StorageKey, imported, owner); err != nil {
				t.Fatal(err)
			}
			again := imported
			again.StorageKey = "duplicate"
			for _, key := range []string{doc.StorageKey, imported.StorageKey} {
				if err := s.ImportDocumentShortcut(1, doc.ID, key, again, owner); !errors.Is(err, ErrVersionConflict) {
					t.Fatalf("accepted stale source or non-shortcut (%s): %v", key, err)
				}
			}
			if err := s.RestoreDocument(1, doc.ID, imported.StorageKey, doc.StorageKey, CreateAttachmentInput{StorageKey: "invalid"}, owner); !errors.Is(err, ErrVersionConflict) {
				t.Fatalf("restored shortcut bytes over an Office file: %v", err)
			}
			want := doc
			want.FileName, want.FileSize, want.StorageKey, want.ContentType = "需求.v2"+ext, imported.FileSize, imported.StorageKey, imported.ContentType
			if got, ok := s.AttachmentByID(doc.ID); !ok || got != want {
				t.Fatalf("unexpected document after import: %+v", got)
			}
			if access, err := s.DocumentResourceAccess(1, doc.ID, "", other.ID); err != nil || !access.CanManage {
				t.Fatalf("lost collaborator: %+v, %v", access, err)
			}
			versions, err := s.ListDocumentVersions(1, doc.ID, 0, 10)
			if err != nil || len(versions) != 1 || versions[0].FileName != doc.FileName || versions[0].StorageKey != doc.StorageKey ||
				versions[0].ContentType != doc.ContentType || versions[0].FileSize != doc.FileSize {
				t.Fatalf("unexpected shortcut archive: %+v, %v", versions, err)
			}
			if err := s.SaveDocumentEditor(1, doc.ID, imported.StorageKey, CreateAttachmentInput{StorageKey: "edited"}, []byte("{}"), other); err != nil {
				t.Fatal(err)
			}
			if err := s.RestoreDocument(1, doc.ID, "edited", imported.StorageKey, CreateAttachmentInput{StorageKey: "restored"}, owner); err != nil {
				t.Fatalf("could not restore compatible Office revision: %v", err)
			}
		})
	}
}
