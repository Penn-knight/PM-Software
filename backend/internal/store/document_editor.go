package store

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"

	"project-management-system/backend/internal/domain"
)

type documentContentKey struct {
	projectID    int64
	attachmentID int64
	storageKey   string
}

func (store *MemoryStore) DocumentEditorContent(projectID, id int64, storageKey string) ([]byte, error) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	return bytes.Clone(store.documentEditorContent[documentContentKey{projectID, id, storageKey}]), nil
}

func (store *MemoryStore) copyDocumentContentLocked(projectID, id int64, sourceKey, newKey string) {
	from, to := documentContentKey{projectID, id, sourceKey}, documentContentKey{projectID, id, newKey}
	if content, exists := store.documentEditorContent[from]; exists {
		// Stored contents are immutable; reads and writes clone caller-owned buffers.
		store.documentEditorContent[to] = content
		if links, indexed := store.documentReferences[from]; indexed {
			store.documentReferences[to] = links
		}
	}
}

func (store *MemoryStore) SaveDocumentEditor(projectID, id int64, expectedKey string, input CreateAttachmentInput, content []byte, actor domain.User) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	item, found := store.attachments[id]
	if !found || item.ProjectID != projectID || item.TargetType != "document" {
		return ErrNotFound
	}
	if input.LinkToken != "" {
		link := store.documentShareLinks[id]
		if _, active := store.projects[projectID]; !active || actor.ID <= 0 || store.users[actor.ID].User.Status != domain.ProjectStatusActive || !link.Public || link.Role != "editor" || link.Token != input.LinkToken || link.PasswordHash != input.LinkPasswordHash {
			return ErrUnauthorized
		}
	} else if !store.canWriteDocumentLocked(item, actor) {
		return ErrUnauthorized
	}
	return store.commitDocumentEditLocked(item, expectedKey, input, content, actor.ID)
}

func (store *MemoryStore) canWriteDocumentLocked(item domain.Attachment, actor domain.User) bool {
	return store.documentAccessLocked(item, actor.ID).CanEdit
}

func (store *MemoryStore) commitDocumentEditLocked(item domain.Attachment, expectedKey string, input CreateAttachmentInput, content []byte, actorID int64) error {
	if item.StorageKey != expectedKey {
		return ErrVersionConflict
	}
	if store.documentEditorContent == nil {
		store.documentEditorContent = make(map[documentContentKey][]byte)
	}
	store.archiveDocumentVersionLocked(item, actorID)
	store.saveSheetChangesLocked(item.ProjectID, item.ID, input, actorID)
	item.StorageKey, item.FileSize, item.ContentType = input.StorageKey, input.FileSize, input.ContentType
	store.attachments[item.ID] = item
	key := documentContentKey{item.ProjectID, item.ID, input.StorageKey}
	store.documentEditorContent[key] = bytes.Clone(content)
	if store.documentReferences == nil {
		store.documentReferences = make(map[documentContentKey][]documentLink)
	}
	store.documentReferences[key] = indexedDocumentLinks(content, item.ProjectID)
	store.reconcileDocumentRemindersLocked(item)
	store.notifyDocumentSubscribersLocked(item, actorID)
	store.deliverDocumentCommentsLocked(item, input, actorID)
	return nil
}

func (store *MySQLCLIStore) DocumentEditorContent(projectID, id int64, storageKey string) ([]byte, error) {
	// A single base64 field round-trips arbitrary JSON through the CLI's TSV protocol.
	query := fmt.Sprintf("SELECT REPLACE(TO_BASE64(c.content),CHAR(10),'') AS data, COALESCE(OCTET_LENGTH(c.content),0) AS size, 1 AS complete FROM (SELECT 1) lookup_seed LEFT JOIN document_editor_content c ON c.project_id=%d AND c.attachment_id=%d AND c.storage_key=%s", projectID, id, sqlString(storageKey))
	for range 2 {
		rows, err := store.queryRows(query)
		if err != nil {
			return nil, err
		}
		if len(rows) != 1 || rows[0]["complete"] != "1" {
			continue
		}
		if rows[0]["size"] == "0" {
			return nil, nil
		}
		body, err := base64.StdEncoding.DecodeString(rows[0]["data"])
		if err == nil && strconv.Itoa(len(body)) == rows[0]["size"] {
			return body, nil
		}
	}
	return nil, errors.New("incomplete document content response")
}

func copyDocumentContentSQL(projectID, id int64, sourceKey, newKey, condition string) string {
	return fmt.Sprintf(`INSERT INTO document_editor_content(project_id,attachment_id,storage_key,content)
SELECT project_id,attachment_id,%[1]s,content FROM document_editor_content
WHERE project_id=%[2]d AND attachment_id=%[3]d AND storage_key=%[4]s AND (%[5]s);
INSERT INTO document_reference_edges(project_id,attachment_id,storage_key,target_id,link_host)
SELECT project_id,attachment_id,%[1]s,target_id,link_host FROM document_reference_edges
WHERE project_id=%[2]d AND attachment_id=%[3]d AND storage_key=%[4]s AND (%[5]s)`, sqlString(newKey), projectID, id, sqlString(sourceKey), condition)
}

func (store *MySQLCLIStore) SaveDocumentEditor(projectID, id int64, expectedKey string, input CreateAttachmentInput, content []byte, actor domain.User) error {
	return store.commitDocumentEdit(projectID, id, expectedKey, input, content, actor.ID)
}

func documentWriterSQL(projectID, id, userID int64) string {
	return fmt.Sprintf("SET @allowed=EXISTS(SELECT 1 FROM attachments a WHERE a.project_id=%d AND a.id=%d AND %s);",
		projectID, id, documentAccessSQL("a", strconv.FormatInt(userID, 10), "edit"))
}

func (store *MySQLCLIStore) commitDocumentEdit(projectID, id int64, expectedKey string, input CreateAttachmentInput, content []byte, actorID int64) error {
	allowed := documentWriterSQL(projectID, id, actorID)
	if input.LinkToken != "" {
		allowed = fmt.Sprintf(`SET @allowed=EXISTS(SELECT 1 FROM document_share_links l
 JOIN projects p ON p.id=%d AND p.deleted_at IS NULL JOIN users u ON u.id=%d AND u.status='active' AND u.deleted_at IS NULL
 WHERE l.attachment_id=%d AND l.public_enabled=1 AND l.access_role='editor' AND l.token=%s AND BINARY l.password_hash=BINARY %s);`, projectID, actorID, id, sqlString(input.LinkToken), sqlString(input.LinkPasswordHash))
	}
	deliver := notifyDocumentSubscribersSQL(id, actorID, "@apply_edit=1")
	comments, err := store.documentCommentSQL(id, actorID, input)
	if err != nil {
		return err
	}
	if comments != "" {
		deliver += ";\n" + comments
	}
	sql := fmt.Sprintf(`START TRANSACTION;
SELECT id INTO @office_project FROM projects WHERE id=%d FOR SHARE;
SET @current_key=NULL,@filename=NULL,@uploader=NULL,@allowed=0;
SELECT storage_key,uploaded_by,file_name INTO @current_key,@uploader,@filename FROM attachments
 WHERE id=%d AND project_id=%d AND target_type='document' AND deleted_at IS NULL FOR UPDATE;
%s
SET @apply_edit=@allowed AND COALESCE(BINARY @current_key = BINARY %s,0);
%s;
INSERT INTO document_editor_content(project_id,attachment_id,storage_key,content)
 SELECT %d,%d,%s,FROM_BASE64(%s) WHERE @apply_edit=1;
%s;
%s
UPDATE attachments SET storage_key=%s,file_size=%d,content_type=%s WHERE id=%d AND @apply_edit=1;
%s;
%s;
COMMIT;
SELECT @apply_edit AS applied, @allowed AS permitted, (@current_key IS NOT NULL) AS found;`,
		projectID, id, projectID, allowed, sqlString(expectedKey), archiveDocumentVersionSQL(id, projectID, actorID, "@apply_edit=1"),
		projectID, id, sqlString(input.StorageKey), sqlString(base64.StdEncoding.EncodeToString(content)),
		indexDocumentLinksSQL(projectID, id, input.StorageKey, indexedDocumentLinks(content, projectID), "@apply_edit=1"),
		saveSheetChangesSQL(projectID, id, input, actorID, "@apply_edit=1"),
		sqlString(input.StorageKey), input.FileSize, sqlString(input.ContentType), id, reconcileDocumentRemindersSQL(id, "@apply_edit=1"), deliver)
	rows, err := store.queryRows(sql)
	return documentCommitResult(projectID, id, input.StorageKey, rows, err, store.queryRows)
}

func documentCommitResult(projectID, id int64, key string, rows []map[string]string, operationErr error, query func(string) ([]map[string]string, error)) error {
	if operationErr == nil && len(rows) == 1 {
		switch rows[0]["applied"] {
		case "1":
			return nil
		case "0":
			if rows[0]["found"] == "0" {
				return ErrNotFound
			}
			if rows[0]["permitted"] == "0" {
				return ErrUnauthorized
			}
			return ErrVersionConflict
		}
	}
	// A dropped CLI response can follow a successful COMMIT. Check the unique
	// new key, including its archive in case a subsequent edit already replaced it.
	confirmed, err := query(fmt.Sprintf(`SELECT (
		EXISTS(SELECT 1 FROM attachments WHERE project_id=%d AND id=%d AND target_type='document' AND BINARY storage_key=%s) OR
		EXISTS(SELECT 1 FROM document_versions WHERE project_id=%d AND document_id=%d AND BINARY storage_key=%s)
	) AS committed`, projectID, id, sqlString(key), projectID, id, sqlString(key)))
	if err == nil && len(confirmed) == 1 && confirmed[0]["committed"] == "1" {
		return nil
	}
	return errors.Join(errors.New("document commit could not be confirmed"), operationErr, err)
}
