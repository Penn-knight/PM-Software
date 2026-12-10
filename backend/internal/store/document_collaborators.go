package store

import "project-management-system/backend/internal/domain"

type DocumentCollaboratorRole string

const (
	DocumentReader             DocumentCollaboratorRole = "reader"
	DocumentEditor             DocumentCollaboratorRole = "editor"
	DocumentManager            DocumentCollaboratorRole = "manager"
	RemoveDocumentCollaborator DocumentCollaboratorRole = "remove"
)

func (role DocumentCollaboratorRole) Valid() bool {
	return role == DocumentReader || role == DocumentEditor || role == DocumentManager || role == RemoveDocumentCollaborator
}

func (s *MemoryStore) activeDocumentMemberLocked(projectID, memberID int64) (domain.ProjectMember, bool) {
	m, exists := s.members[memberID]
	user, active := s.users[m.UserID]
	return m, exists && m.ProjectID == projectID && active && user.User.Status == "active"
}
