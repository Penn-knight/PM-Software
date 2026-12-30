package store

import (
	"errors"
	"fmt"
	"path"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

func validateDocumentChange(id int64, folder, name string, remove bool) error {
	if id < 0 || (id == 0 && (DocumentFolderScope(folder) == "" || !strings.Contains(folder, "/"))) {
		return errors.New("invalid document target")
	}
	if !remove && (strings.TrimSpace(name) == "" || utf8.RuneCountInString(name) > 100 || strings.ContainsAny(name, "/\\\x00\r\n")) {
		return errors.New("invalid document name")
	}
	return nil
}

type documentReplacement struct {
	CreateAttachmentInput
	restoreKey   string
	fromShortcut bool
}

func (r documentReplacement) requiresManagement() bool {
	return r.restoreKey != "" || r.fromShortcut
}

// Only shortcut imports may change the extension. Derive the stem from the
// locked row so that renaming a shortcut during export cannot undo the rename.
func (r documentReplacement) importExtension(expectedKey string) (string, error) {
	if !r.fromShortcut {
		return "", nil
	}
	ext := strings.ToLower(path.Ext(r.FileName))
	if (ext != ".docx" && ext != ".xlsx") || r.FileSize <= 0 || strings.TrimSpace(r.StorageKey) == "" || r.StorageKey == expectedKey {
		return "", ErrInvalidState
	}
	return ext, nil
}

func (store *MemoryStore) ReplaceDocument(projectID, id int64, expectedKey string, input CreateAttachmentInput, actor domain.User) error {
	return store.replaceDocument(projectID, id, expectedKey, documentReplacement{CreateAttachmentInput: input}, actor)
}

func (store *MemoryStore) ImportDocumentShortcut(projectID, id int64, expectedKey string, input CreateAttachmentInput, actor domain.User) error {
	return store.replaceDocument(projectID, id, expectedKey, documentReplacement{CreateAttachmentInput: input, fromShortcut: true}, actor)
}

func (store *MemoryStore) RestoreDocument(projectID, id int64, expectedKey, sourceKey string, input CreateAttachmentInput, actor domain.User) error {
	return store.replaceDocument(projectID, id, expectedKey, documentReplacement{CreateAttachmentInput: input, restoreKey: sourceKey}, actor)
}

func (store *MemoryStore) replaceDocument(projectID, id int64, expectedKey string, input documentReplacement, actor domain.User) error {
	ext, err := input.importExtension(expectedKey)
	if err != nil {
		return err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	item, ok := store.attachments[id]
	if !ok || item.ProjectID != projectID || item.TargetType != "document" {
		return ErrNotFound
	}
	access := store.documentAccessLocked(item, actor.ID)
	if !access.CanEdit || input.requiresManagement() && !access.CanManage || input.fromShortcut && item.UploadedBy != actor.ID {
		return ErrUnauthorized
	}
	if item.StorageKey != expectedKey {
		return ErrVersionConflict
	}
	shortcut := strings.EqualFold(path.Ext(item.FileName), ".url")
	if input.fromShortcut && (!shortcut || utf8.RuneCountInString(item.FileName) >= 255) {
		return ErrVersionConflict
	}
	if input.restoreKey != "" {
		// An archived shortcut remains downloadable, but is not Office content.
		compatible := slices.ContainsFunc(store.documentVersions[id], func(v DocumentVersion) bool {
			return v.StorageKey == input.restoreKey && strings.EqualFold(path.Ext(v.FileName), ".url") == shortcut
		})
		if !compatible {
			return ErrVersionConflict
		}
	}
	store.archiveDocumentVersionLocked(item, actor.ID)
	store.saveSheetChangesLocked(projectID, id, input.CreateAttachmentInput, actor.ID)
	if input.restoreKey != "" {
		store.copyDocumentContentLocked(projectID, id, input.restoreKey, input.StorageKey)
	}
	if input.fromShortcut {
		item.FileName = item.FileName[:len(item.FileName)-len(".url")] + ext
	}
	item.StorageKey, item.ContentType, item.FileSize = input.StorageKey, input.ContentType, input.FileSize
	store.attachments[id] = item
	store.reconcileDocumentRemindersLocked(item)
	store.notifyDocumentSubscribersLocked(item, actor.ID)
	return nil
}

func (store *MySQLCLIStore) ReplaceDocument(projectID, id int64, expectedKey string, input CreateAttachmentInput, actor domain.User) error {
	return store.replaceDocument(projectID, id, expectedKey, documentReplacement{CreateAttachmentInput: input}, actor)
}

func (store *MySQLCLIStore) ImportDocumentShortcut(projectID, id int64, expectedKey string, input CreateAttachmentInput, actor domain.User) error {
	return store.replaceDocument(projectID, id, expectedKey, documentReplacement{CreateAttachmentInput: input, fromShortcut: true}, actor)
}

func (store *MySQLCLIStore) RestoreDocument(projectID, id int64, expectedKey, sourceKey string, input CreateAttachmentInput, actor domain.User) error {
	return store.replaceDocument(projectID, id, expectedKey, documentReplacement{CreateAttachmentInput: input, restoreKey: sourceKey}, actor)
}

func (store *MySQLCLIStore) replaceDocument(projectID, id int64, expectedKey string, input documentReplacement, actor domain.User) error {
	ext, err := input.importExtension(expectedKey)
	if err != nil {
		return err
	}
	capability := "edit"
	if input.requiresManagement() {
		capability = "manage"
	}
	allowed := documentAccessSQL("a", strconv.FormatInt(actor.ID, 10), capability)
	current := "BINARY a.storage_key=" + sqlString(expectedKey)
	rename := ""
	if input.fromShortcut {
		allowed += fmt.Sprintf(" AND a.uploaded_by=%d", actor.ID)
		current += " AND BINARY LOWER(RIGHT(a.file_name,4))='.url' AND CHAR_LENGTH(a.file_name)<255"
		rename = ",file_name=CONCAT(LEFT(file_name,CHAR_LENGTH(file_name)-4)," + sqlString(ext) + ")"
	}
	if input.restoreKey != "" {
		current += fmt.Sprintf(` AND EXISTS (SELECT 1 FROM document_versions v
			WHERE v.project_id=a.project_id AND v.document_id=a.id AND BINARY v.storage_key=%s
			AND (BINARY LOWER(RIGHT(v.file_name,4))='.url')=(BINARY LOWER(RIGHT(a.file_name,4))='.url'))`, sqlString(input.restoreKey))
	}
	condition := "@version_current=1"
	statements := []string{"START TRANSACTION", documentProjectLockSQL(projectID), "SET @version_current=0,@can_replace=NULL",
		fmt.Sprintf("SELECT %s,%s INTO @can_replace,@version_current FROM attachments a WHERE a.id=%d AND a.project_id=%d AND a.target_type='document' AND a.deleted_at IS NULL FOR UPDATE", allowed, current, id, projectID),
		"SET @version_current=IFNULL(@can_replace,0) AND @version_current",
		archiveDocumentVersionSQL(id, projectID, actor.ID, condition),
	}
	if input.restoreKey != "" {
		statements = append(statements, copyDocumentContentSQL(projectID, id, input.restoreKey, input.StorageKey, condition))
	}
	if summary := saveSheetChangesSQL(projectID, id, input.CreateAttachmentInput, actor.ID, condition); summary != "" {
		statements = append(statements, strings.TrimSuffix(summary, ";"))
	}
	statements = append(statements,
		fmt.Sprintf("UPDATE attachments SET storage_key=%s,content_type=%s,file_size=%d%s WHERE id=%d AND @version_current=1", sqlString(input.StorageKey), sqlString(input.ContentType), input.FileSize, rename, id),
		reconcileDocumentRemindersSQL(id, condition),
		notifyDocumentSubscribersSQL(id, actor.ID, condition),
		"COMMIT", "SELECT @version_current AS applied, @can_replace AS allowed")
	rows, err := store.queryRows(strings.Join(statements, ";\n") + ";")
	if err == nil && len(rows) == 1 && rows[0]["allowed"] != "1" {
		if rows[0]["allowed"] == "0" {
			return ErrUnauthorized
		}
		return ErrNotFound
	}
	return documentCommitResult(projectID, id, input.StorageKey, rows, err, store.queryRows)
}

func (store *MemoryStore) ManageDocument(projectID, id int64, folder, name string, remove bool, actor domain.User) error {
	return store.manageDocument(projectID, id, folder, name, remove, actor, "")
}
func (store *MemoryStore) MoveDocument(projectID, id int64, folder string, actor domain.User) error {
	if id <= 0 || folder == "" {
		return ErrInvalidState
	}
	return store.manageDocument(projectID, id, "", "", false, actor, folder)
}
func (store *MemoryStore) manageDocument(projectID, id int64, folder, name string, remove bool, actor domain.User, destination string) error {
	if err := validateDocumentChange(id, folder, name, remove || destination != ""); err != nil {
		return err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	a, err := store.resourceAccessLocked(projectID, id, folder, actor.ID)
	if err != nil {
		return err
	}
	if (remove && !a.CanDelete) || (!remove && !a.CanManage) || destination != "" && !store.writableFolderLocked(projectID, destination, actor) {
		return ErrUnauthorized
	}
	if destination != "" && !a.CanDelete && store.moveAddsDeleteGrantLocked(store.attachments[id], destination) {
		return ErrUnauthorized
	}
	newPath := documentParent(folder) + "/" + strings.TrimSpace(name)
	inside := func(path string) bool { return path == folder || strings.HasPrefix(path, folder+"/") }
	if id == 0 {
		if !remove {
			if newPath == folder {
				return nil
			}
			if isTopDocumentFolder(folder) {
				source := store.documentFolders[documentFolderKey{projectID, folder}]
				newPath = store.rootFolderDestinationLocked(projectID, source.CreatedBy, newPath, source)
			}
			if err := validateFolderPath(newPath); err != nil {
				return err
			}
			if store.documentFolders[documentFolderKey{projectID, newPath}] != nil {
				return ErrDuplicate
			}
			for k := range store.documentFolders {
				if k.projectID == projectID && inside(k.path) && documentFolderPathLength(newPath+strings.TrimPrefix(k.path, folder)) > maxDocumentFolderPathLength {
					return ErrInvalidState
				}
			}
		}
		for k, f := range store.documentFolders {
			if k.projectID == projectID && inside(k.path) {
				delete(store.documentFolders, k)
				if !remove {
					f.Path = newPath + strings.TrimPrefix(k.path, folder)
					store.documentFolders[documentFolderKey{projectID, f.Path}] = f
				}
			}
		}
		for k := range store.libraryMarks {
			if k.Kind != "shortcut" || !inside(k.Folder) || store.attachments[k.DocumentID].ProjectID != projectID {
				continue
			}
			delete(store.libraryMarks, k)
			if !remove {
				k.Folder = newPath + strings.TrimPrefix(k.Folder, folder)
				store.libraryMarks[k] = true
			}
		}
	}
	found := id == 0
	for key, item := range store.attachments {
		if item.ProjectID != projectID || item.TargetType != "document" || (id != 0 && item.ID != id) || (id == 0 && !inside(item.DocumentPath)) {
			continue
		}
		found = true
		if remove {
			for mark := range store.libraryMarks {
				if mark.DocumentID == key {
					delete(store.libraryMarks, mark)
				}
			}
			delete(store.attachments, key)
			delete(store.documentCollaborators, key)
			delete(store.documentSubscriptions, key)
			delete(store.documentReminders, key)
			delete(store.documentReadReceipts, key)
			for poll := range store.documentPollBallots {
				if poll.documentID == key {
					delete(store.documentPollBallots, poll)
				}
			}
			continue
		}
		if destination != "" {
			item.DocumentPath = destination
			item.OwnerProjectRoot = false
		} else if id != 0 {
			item.FileName = strings.TrimSpace(name)
		} else {
			item.DocumentPath = newPath + strings.TrimPrefix(item.DocumentPath, folder)
		}
		store.attachments[key] = item
	}
	if !found {
		return ErrNotFound
	}
	return nil
}

// Moving is a management action. Changing the parent must not let a manager
// grant deletion indirectly, including by moving someone else's file into their own folder.
func (s *MemoryStore) moveAddsDeleteGrantLocked(item domain.Attachment, path string) bool {
	for ; !rootDocumentPath(path); path = documentParent(path) {
		f := s.documentFolders[documentFolderKey{item.ProjectID, path}]
		if f == nil {
			continue
		}
		if uid := f.CreatedBy; uid != 0 {
			member := int64(0)
			for id, m := range s.members {
				if m.ProjectID == item.ProjectID && m.UserID == uid {
					member = id
					break
				}
			}
			if !s.documentFileAccessLocked(item, uid, member).CanDelete {
				return true
			}
		}
		for id, g := range f.grants {
			if m, ok := s.members[id]; g.CanDelete && ok && !s.documentFileAccessLocked(item, m.UserID, id).CanDelete {
				return true
			}
		}
	}
	return false
}

func moveAddsDeleteGrantSQL(projectID, id int64, path string) string {
	return fmt.Sprintf(`EXISTS(WITH destination AS (SELECT f.id,f.created_by FROM document_folders f WHERE f.project_id=%d AND %s),
 recipients AS (SELECT created_by AS user_id FROM destination WHERE created_by>0 UNION
 SELECT m.user_id FROM destination f JOIN document_folder_collaborators g ON g.folder_id=f.id AND g.can_delete=1 JOIN project_members m ON m.id=g.member_id)
 SELECT 1 FROM recipients p JOIN attachments a ON a.id=%d LEFT JOIN project_members m ON m.project_id=a.project_id AND m.user_id=p.user_id
 WHERE a.uploaded_by<>p.user_id AND NOT EXISTS(SELECT 1 FROM document_collaborators g WHERE g.attachment_id=a.id AND g.member_id=m.id AND g.can_delete=1)
 AND (%s & 8)=0)`, projectID, folderContainsSQL("f.path", sqlString(path)), id, inheritedDocumentBitsSQL("a.project_id", "a.document_path", "p.user_id", "m.id"))
}

func (store *MySQLCLIStore) ManageDocument(projectID, id int64, folder, name string, remove bool, actor domain.User) error {
	return store.manageDocument(projectID, id, folder, name, remove, actor, "")
}
func (store *MySQLCLIStore) MoveDocument(projectID, id int64, folder string, actor domain.User) error {
	if id <= 0 || folder == "" {
		return ErrInvalidState
	}
	return store.manageDocument(projectID, id, "", "", false, actor, folder)
}
func (store *MySQLCLIStore) manageDocument(projectID, id int64, folder, name string, remove bool, actor domain.User, destination string) error {
	if err := validateDocumentChange(id, folder, name, remove || destination != ""); err != nil {
		return err
	}
	target, predicate, owner, rights := documentResourceSQL(projectID, id, folder, strconv.FormatInt(actor.ID, 10))
	required := 4
	if remove {
		required = 8
	}
	statements := []string{"START TRANSACTION", documentProjectLockSQL(projectID), "SET @rights=NULL,@owner=NULL,@too_long=0",
		fmt.Sprintf("SELECT %s,%s,r.id,r.owner_project_root INTO @rights,@owner,@resource_id,@transferred FROM %s WHERE %s FOR UPDATE", rights, owner, target, predicate), fmt.Sprintf("SET @allowed=(@rights & %d)<>0", required)}
	if destination != "" {
		statements = append(statements, "SET @allowed=@allowed AND "+writableFolderSQL(projectID, destination, actor.ID))
		if !rootDocumentPath(destination) {
			statements = append(statements, "SET @allowed=@allowed AND ((@rights & 8)<>0 OR NOT "+moveAddsDeleteGrantSQL(projectID, id, destination)+")")
		}
	}
	fileWhere := fmt.Sprintf("project_id=%d AND target_type='document' AND deleted_at IS NULL AND @allowed", projectID)
	update := "deleted_at=UTC_TIMESTAMP()"
	if id != 0 {
		fileWhere += fmt.Sprintf(" AND id=%d", id)
		if destination != "" {
			update = "document_path=" + sqlString(destination) + ",owner_project_root=0"
		} else if !remove {
			update = "file_name=" + sqlString(strings.TrimSpace(name))
		}
	} else {
		folderSQL := sqlString(folder)
		inside := func(col string) string { return folderContainsSQL(folderSQL, col) }
		fileWhere += " AND " + inside("document_path")
		folderWhere := fmt.Sprintf("project_id=%d AND @allowed AND %s", projectID, inside("path"))
		markJoin := fmt.Sprintf(" FROM document_library_marks g JOIN attachments a ON a.id=g.attachment_id WHERE a.project_id=%d AND @allowed AND g.kind='shortcut' AND %s", projectID, inside("g.folder"))
		if !remove {
			newPath := documentParent(folder) + "/" + strings.TrimSpace(name)
			if err := validateFolderPath(newPath); err != nil {
				return err
			}
			renamed := func(col string) string {
				return "CONCAT(@new_path,SUBSTRING(" + col + ",CHAR_LENGTH(" + folderSQL + ")+1))"
			}
			update = "document_path=" + renamed("document_path")
			targetPath := sqlString(folder)
			if newPath != folder {
				targetPath = folderDestinationSQL(projectID, newPath, "@owner", "@resource_id", "@transferred")
			}
			statements = append(statements,
				"SET @new_path="+targetPath,
				fmt.Sprintf("SET @path_limit=%d+CHAR_LENGTH(SUBSTRING_INDEX(@new_path,'/',1))-%d", maxDocumentFolderPathLength, len(DocumentFolderScope(newPath))),
				"SET @too_long=EXISTS(SELECT 1 FROM document_folders WHERE "+folderWhere+" AND CHAR_LENGTH("+renamed("path")+")>@path_limit)",
				"SET @allowed=@allowed AND NOT @too_long",
				"UPDATE document_folders SET path="+renamed("path")+" WHERE "+folderWhere)
			if newPath != folder {
				statements = append(statements, "INSERT IGNORE INTO document_library_marks(attachment_id,user_id,kind,folder) SELECT g.attachment_id,g.user_id,g.kind,"+renamed("g.folder")+markJoin, "DELETE g"+markJoin)
			}
		} else {
			statements = append(statements, "DELETE g"+markJoin, "DELETE FROM document_folders WHERE "+folderWhere)
		}
	}
	statements = append(statements, "UPDATE attachments SET "+update+" WHERE "+fileWhere, "COMMIT", "SELECT @allowed AS allowed,@too_long AS too_long")
	rows, err := store.queryRows(strings.Join(statements, ";\n") + ";")
	if err != nil {
		return normalizeMySQLError(err)
	}
	if len(rows) != 1 {
		return ErrInvalidState
	}
	if rows[0]["too_long"] == "1" {
		return ErrInvalidState
	}
	if rows[0]["allowed"] == "0" {
		return ErrUnauthorized
	}
	if rows[0]["allowed"] != "1" {
		return ErrNotFound
	}
	return nil
}
