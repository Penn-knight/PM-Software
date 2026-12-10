package store

import (
	"errors"
	"fmt"

	"project-management-system/backend/internal/domain"
)

func (s *MemoryStore) CountNamedDocumentVersions(projectID, id int64) (int64, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	item, ok := s.attachments[id]
	if !ok || item.ProjectID != projectID || item.TargetType != "document" {
		return 0, ErrNotFound
	}
	var count int64
	for _, version := range s.documentVersions[id] {
		if version.Label != "" {
			count++
		}
	}
	return count, nil
}

func (s *MySQLCLIStore) CountNamedDocumentVersions(projectID, id int64) (int64, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SELECT
		(SELECT COUNT(*) FROM document_versions v JOIN document_version_labels l ON l.version_id=v.id
		 WHERE v.project_id=a.project_id AND v.document_id=a.id) AS named_count
		FROM attachments a WHERE a.id=%d AND a.project_id=%d AND a.target_type='document' AND a.deleted_at IS NULL`, id, projectID))
	if err != nil {
		return 0, err
	}
	if len(rows) == 0 {
		return 0, ErrNotFound
	}
	return toInt64(rows[0]["named_count"]), nil
}

func (s *MemoryStore) NameDocumentVersion(projectID, id int64, revision, label string, actor domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	item, ok := s.attachments[id]
	if !ok || item.ProjectID != projectID || item.TargetType != "document" {
		return ErrNotFound
	}
	if !s.canWriteDocumentLocked(item, actor) {
		return ErrUnauthorized
	}
	if item.StorageKey != revision {
		return ErrVersionConflict
	}
	s.archiveDocumentVersionLocked(item, actor.ID)
	versions := s.documentVersions[id]
	versions[len(versions)-1].Label = label
	return nil
}

func (s *MySQLCLIStore) NameDocumentVersion(projectID, id int64, revision, label string, actor domain.User) error {
	query := fmt.Sprintf(`START TRANSACTION;
SELECT id INTO @office_project FROM projects WHERE id=%d FOR SHARE;
SET @stored=NULL,@uploader=NULL;
SELECT storage_key,uploaded_by INTO @stored,@uploader FROM attachments
 WHERE id=%d AND project_id=%d AND target_type='document' AND deleted_at IS NULL FOR UPDATE;
%s
SET @applied=@allowed AND BINARY @stored=BINARY %s;
%s;
INSERT INTO document_version_labels(version_id,label) SELECT LAST_INSERT_ID(),%s WHERE @applied=1;
COMMIT;
SELECT @stored IS NOT NULL AS found,@allowed AS permitted,@applied AS applied;`,
		projectID, id, projectID, documentWriterSQL(projectID, id, actor.ID), sqlString(revision), archiveDocumentVersionSQL(id, projectID, actor.ID, "@applied=1"), sqlString(label))
	rows, err := s.queryRows(query)
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return errors.New("incomplete version response")
	}
	if rows[0]["found"] != "1" {
		return ErrNotFound
	}
	if rows[0]["permitted"] != "1" {
		return ErrUnauthorized
	}
	if rows[0]["applied"] != "1" {
		return ErrVersionConflict
	}
	return nil
}
