package store

import (
	"fmt"
	"sort"

	"project-management-system/backend/internal/domain"
)

type DocumentLibraryMark struct {
	DocumentID int64  `json:"document_id"`
	Kind       string `json:"kind"`
	Folder     string `json:"folder,omitempty"`
}
type documentLibraryKey struct {
	DocumentLibraryMark
	userID int64
}
type DocumentLibraryStore interface {
	DocumentMarks(projectID, userID int64) ([]DocumentLibraryMark, error)
	SetDocumentMark(projectID, userID int64, mark DocumentLibraryMark, enabled bool) error
	MoveDocument(projectID, id int64, folder string, actor domain.User) error
	SaveDocumentTemplate(file domain.Attachment) error
	DocumentTemplates(projectID, userID int64) ([]domain.Attachment, error)
}

func (s *MemoryStore) DocumentMarks(projectID, userID int64) ([]DocumentLibraryMark, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var marks []DocumentLibraryMark
	for key := range s.libraryMarks {
		if key.userID == userID && s.attachments[key.DocumentID].ProjectID == projectID {
			marks = append(marks, key.DocumentLibraryMark)
		}
	}
	return marks, nil
}
func (s *MemoryStore) SetDocumentMark(projectID, userID int64, m DocumentLibraryMark, enabled bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	item, ok := s.attachments[m.DocumentID]
	if !ok || item.ProjectID != projectID || item.TargetType != "document" {
		return ErrNotFound
	}
	key := documentLibraryKey{m, userID}
	if !enabled {
		delete(s.libraryMarks, key)
		return nil
	}
	if s.libraryMarks == nil {
		s.libraryMarks = make(map[documentLibraryKey]bool)
	}
	s.libraryMarks[key] = true
	return nil
}
func (s *MySQLCLIStore) DocumentMarks(projectID, userID int64) ([]DocumentLibraryMark, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SELECT g.attachment_id,g.kind,g.folder FROM document_library_marks g JOIN attachments a ON a.id=g.attachment_id WHERE g.user_id=%d AND a.project_id=%d AND a.target_type='document' AND a.deleted_at IS NULL`, userID, projectID))
	if err != nil {
		return nil, err
	}
	var marks []DocumentLibraryMark
	for _, r := range rows {
		marks = append(marks, DocumentLibraryMark{toInt64(r["attachment_id"]), r["kind"], r["folder"]})
	}
	return marks, nil
}
func (s *MySQLCLIStore) SetDocumentMark(projectID, userID int64, m DocumentLibraryMark, enabled bool) error {
	item, ok := s.AttachmentByID(m.DocumentID)
	if !ok || item.ProjectID != projectID || item.TargetType != "document" {
		return ErrNotFound
	}
	if !enabled {
		return s.execOnly(fmt.Sprintf("DELETE FROM document_library_marks WHERE attachment_id=%d AND user_id=%d AND kind=%s AND folder=%s", m.DocumentID, userID, sqlString(m.Kind), sqlString(m.Folder)))
	}
	return s.execOnly(fmt.Sprintf("INSERT INTO document_library_marks(attachment_id,user_id,kind,folder) VALUES(%d,%d,%s,%s) ON DUPLICATE KEY UPDATE attachment_id=%d", m.DocumentID, userID, sqlString(m.Kind), sqlString(m.Folder), m.DocumentID))
}
func (s *MemoryStore) SaveDocumentTemplate(file domain.Attachment) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.libraryTemplates == nil {
		s.libraryTemplates = make(map[int64]domain.Attachment)
	}
	s.nextTemplateID++
	file.ID = s.nextTemplateID
	s.libraryTemplates[file.ID] = file
	return nil
}
func (s *MemoryStore) DocumentTemplates(projectID, userID int64) ([]domain.Attachment, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var files []domain.Attachment
	for _, f := range s.libraryTemplates {
		if f.ProjectID == projectID && f.UploadedBy == userID {
			files = append(files, f)
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].ID > files[j].ID })
	return files, nil
}
func (s *MySQLCLIStore) SaveDocumentTemplate(f domain.Attachment) error {
	return s.execOnly(fmt.Sprintf("INSERT INTO document_library_templates(project_id,user_id,file_name,storage_key,content_type,file_size) VALUES (%d,%d,%s,%s,%s,%d)", f.ProjectID, f.UploadedBy, sqlString(f.FileName), sqlString(f.StorageKey), sqlString(f.ContentType), f.FileSize))
}
func (s *MySQLCLIStore) DocumentTemplates(projectID, userID int64) ([]domain.Attachment, error) {
	rows, err := s.queryRows(fmt.Sprintf("SELECT id,file_name,storage_key,content_type,file_size FROM document_library_templates WHERE project_id=%d AND user_id=%d ORDER BY id DESC", projectID, userID))
	if err != nil {
		return nil, err
	}
	var files []domain.Attachment
	for _, r := range rows {
		files = append(files, domain.Attachment{ID: toInt64(r["id"]), ProjectID: projectID, UploadedBy: userID, FileName: r["file_name"], StorageKey: r["storage_key"], ContentType: r["content_type"], FileSize: toInt64(r["file_size"])})
	}
	return files, nil
}
