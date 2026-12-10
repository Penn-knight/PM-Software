package store

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"time"

	"project-management-system/backend/internal/domain"
)

type SheetVersionChange struct {
	SheetID string `json:"sheet_id,omitempty"`
	Sheet   string `json:"sheet"`
	Text    string `json:"text"`
}

type SheetRevisionSummary struct {
	Changes        []SheetVersionChange `json:"changes"`
	ChangeAuthorID *int64               `json:"change_author_id,omitempty"`
}

type DocumentVersion struct {
	SheetRevisionSummary
	Label       string    `json:"label,omitempty"`
	ID          int64     `json:"id"`
	FileName    string    `json:"file_name"`
	FileSize    int64     `json:"file_size"`
	ArchivedAt  time.Time `json:"archived_at"`
	ArchivedBy  int64     `json:"archived_by"`
	StorageKey  string    `json:"-"`
	ContentType string    `json:"-"`
}

type DocumentVersionStore interface {
	DocumentRevisionChanges(projectID, id int64, key string) (SheetRevisionSummary, error)
	CountNamedDocumentVersions(projectID, id int64) (int64, error)
	NameDocumentVersion(projectID, id int64, revision, label string, actor domain.User) error
	ReportDocument(projectID, id int64, input DocumentReport, actor domain.User) (int64, error)
	DocumentReportByID(id int64, actor domain.User) (DocumentReport, error)
	ListDocumentVersions(projectID, id, before int64, limit int) ([]DocumentVersion, error)
	DocumentVersionByID(projectID, id, versionID int64) (DocumentVersion, error)
	RestoreDocument(projectID, id int64, expectedKey, sourceKey string, input CreateAttachmentInput, actor domain.User) error
}

func (s *MemoryStore) archiveDocumentVersionLocked(item domain.Attachment, actorID int64) {
	if s.documentVersions == nil {
		s.documentVersions = make(map[int64][]DocumentVersion)
	}
	versions := s.documentVersions[item.ID]
	version := DocumentVersion{ID: int64(len(versions)) + 1, FileName: item.FileName, FileSize: item.FileSize,
		ContentType: item.ContentType, StorageKey: item.StorageKey, ArchivedAt: time.Now(), ArchivedBy: actorID,
		SheetRevisionSummary: s.documentSheetChanges[documentContentKey{item.ProjectID, item.ID, item.StorageKey}]}
	s.documentVersions[item.ID] = append(versions, version)
}

func (s *MemoryStore) DocumentRevisionChanges(projectID, id int64, key string) (SheetRevisionSummary, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.documentSheetChanges[documentContentKey{projectID, id, key}], nil
}

func (s *MemoryStore) saveSheetChangesLocked(projectID, id int64, input CreateAttachmentInput, actorID int64) {
	if input.SheetChanges == nil {
		return
	}
	if s.documentSheetChanges == nil {
		s.documentSheetChanges = make(map[documentContentKey]SheetRevisionSummary)
	}
	s.documentSheetChanges[documentContentKey{projectID, id, input.StorageKey}] = SheetRevisionSummary{Changes: append([]SheetVersionChange{}, input.SheetChanges...), ChangeAuthorID: &actorID}
}

func decodeSheetChanges(encoded string) (SheetRevisionSummary, error) {
	var result SheetRevisionSummary
	if encoded == "" || encoded == "NULL" {
		return result, nil
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return result, err
	}
	err = json.Unmarshal(raw, &result)
	return result, err
}

func (s *MySQLCLIStore) DocumentRevisionChanges(projectID, id int64, key string) (SheetRevisionSummary, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SELECT REPLACE(TO_BASE64(changes_json),CHAR(10),'') AS summary FROM document_sheet_version_changes WHERE project_id=%d AND attachment_id=%d AND storage_key=%s`, projectID, id, sqlString(key)))
	if err != nil || len(rows) == 0 {
		return SheetRevisionSummary{}, err
	}
	return decodeSheetChanges(rows[0]["summary"])
}

func saveSheetChangesSQL(projectID, id int64, input CreateAttachmentInput, actorID int64, condition string) string {
	if input.SheetChanges == nil {
		return ""
	}
	payload, _ := json.Marshal(SheetRevisionSummary{Changes: input.SheetChanges, ChangeAuthorID: &actorID})
	return fmt.Sprintf(`INSERT INTO document_sheet_version_changes(project_id,attachment_id,storage_key,changes_json)
		SELECT %d,%d,%s,FROM_BASE64(%s) WHERE %s;`, projectID, id, sqlString(input.StorageKey), sqlString(base64.StdEncoding.EncodeToString(payload)), condition)
}

func (s *MemoryStore) ListDocumentVersions(projectID, id, before int64, limit int) ([]DocumentVersion, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if item, ok := s.attachments[id]; !ok || item.ProjectID != projectID || item.TargetType != "document" {
		return nil, ErrNotFound
	}
	result := []DocumentVersion{}
	versions := s.documentVersions[id]
	end := len(versions)
	if before > 0 && before <= int64(end) {
		end = int(before) - 1
	}
	for i := end - 1; i >= 0 && len(result) < limit; i-- {
		result = append(result, versions[i])
	}
	return result, nil
}

func (s *MemoryStore) DocumentVersionByID(projectID, id, versionID int64) (DocumentVersion, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	item, ok := s.attachments[id]
	versions := s.documentVersions[id]
	if !ok || item.ProjectID != projectID || item.TargetType != "document" || versionID < 1 || versionID > int64(len(versions)) {
		return DocumentVersion{}, ErrNotFound
	}
	return versions[versionID-1], nil
}

// condition is an internal SQL expression evaluated under the attachment row lock.
func archiveDocumentVersionSQL(id, projectID, actorID int64, condition string) string {
	return fmt.Sprintf(`INSERT INTO document_versions
		(project_id, document_id, file_name, file_size, content_type, storage_key, archived_by)
		SELECT project_id, id, file_name, file_size, content_type, storage_key, %d
		FROM attachments WHERE project_id=%d AND id=%d AND target_type='document' AND deleted_at IS NULL AND (%s)`, actorID, projectID, id, condition)
}

func (s *MySQLCLIStore) documentVersionRows(projectID, id int64, filter string, limit int) ([]DocumentVersion, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SELECT id,file_name,file_size,content_type,storage_key,archived_at,archived_by,
        (SELECT label FROM document_version_labels WHERE version_id=document_versions.id) AS label,
        (SELECT REPLACE(TO_BASE64(changes_json),CHAR(10),'') FROM document_sheet_version_changes c
         WHERE c.project_id=document_versions.project_id AND c.attachment_id=document_versions.document_id AND c.storage_key=document_versions.storage_key) AS summary
		FROM document_versions WHERE project_id=%d AND document_id=%d %s ORDER BY id DESC LIMIT %d`, projectID, id, filter, limit))
	if err != nil {
		return nil, err
	}
	result := make([]DocumentVersion, 0, len(rows))
	for _, r := range rows {
		changes, err := decodeSheetChanges(r["summary"])
		if err != nil {
			return nil, err
		}
		result = append(result, DocumentVersion{ID: toInt64(r["id"]), SheetRevisionSummary: changes, Label: r["label"], FileName: r["file_name"], FileSize: toInt64(r["file_size"]),
			StorageKey: r["storage_key"], ContentType: r["content_type"], ArchivedBy: toInt64(r["archived_by"]), ArchivedAt: parseTime(r["archived_at"])})
	}
	return result, nil
}

func (s *MySQLCLIStore) ListDocumentVersions(projectID, id, before int64, limit int) ([]DocumentVersion, error) {
	filter := ""
	if before > 0 {
		filter = fmt.Sprintf("AND id < %d", before)
	}
	return s.documentVersionRows(projectID, id, filter, limit)
}

func (s *MySQLCLIStore) DocumentVersionByID(projectID, id, versionID int64) (DocumentVersion, error) {
	rows, err := s.documentVersionRows(projectID, id, fmt.Sprintf("AND id = %d", versionID), 1)
	if err != nil {
		return DocumentVersion{}, err
	}
	if len(rows) == 0 {
		return DocumentVersion{}, ErrNotFound
	}
	return rows[0], nil
}
