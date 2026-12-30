package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

const documentRevisionConflictMessage = "文档已有新版本，请重新加载后再保存"

func documentFolder(folder string) (string, bool) {
	if folder == "" {
		return "project", true
	}
	checkedPath := folder
	if relative, ok := transferredFolderRelativePath(folder); ok {
		checkedPath = "project/" + relative
	}
	parts := strings.Split(checkedPath, "/")
	maxLength := 512
	if sharedFolderAlias(folder) {
		maxLength += 24
	}
	if (parts[0] != "project" && parts[0] != "shared") || utf8.RuneCountInString(checkedPath) > maxLength || strings.ContainsAny(folder, "\x00\r\n\\") {
		return "", false
	}
	for _, part := range parts[1:] {
		if strings.TrimSpace(part) == "" || part == "." || part == ".." {
			return "", false
		}
	}
	return folder, true
}

func (app *App) projectDocumentResource(w http.ResponseWriter, r *http.Request, projectID int64, parts []string) {
	if len(parts) == 0 {
		app.projectDocuments(w, r, projectID)
		return
	}
	if len(parts) == 1 && parts[0] == "create" {
		app.createNativeDocument(w, r, projectID)
		return
	}
	if parts[0] == "folders" {
		app.documentFolders(w, r, projectID, parts[1:])
		return
	}
	if len(parts) > 0 && parts[0] == "templates" {
		app.projectDocumentTemplates(w, r, projectID, parts[1:])
		return
	}
	if len(parts) >= 2 {
		id, err := strconv.ParseInt(parts[0], 10, 64)
		if err == nil && id > 0 {
			if len(parts) == 2 && parts[1] == "notifications" {
				app.documentNotifications(w, r, projectID, id)
				return
			}
			file, allowed := app.officeFile(w, r, projectID, id)
			if !allowed {
				return
			}
			r = r.WithContext(context.WithValue(r.Context(), officeFileKey{}, file))
			switch parts[1] {
			case "import-feishu":
				if len(parts) == 2 {
					app.importStoredFeishuDocument(w, r, file)
					return
				}
			case "references":
				if len(parts) == 2 {
					app.documentReferences(w, r, projectID, id)
					return
				}
			case "info", "visits", "visit-privacy", "visitors":
				if len(parts) == 2 {
					app.documentInfo(w, r, projectID, id, parts[1])
					return
				}
			case "translate":
				if len(parts) == 2 {
					app.translateSheetCells(w, r, projectID, id)
					return
				}
			case "library":
				if len(parts) == 2 {
					app.setDocumentLibraryAction(w, r, projectID, id)
					return
				}
			case "share-link":
				if len(parts) == 2 {
					app.documentShareLink(w, r, projectID, id)
					return
				}
			case "reminders":
				if len(parts) == 3 && store.ValidDocumentReminderID(parts[2]) {
					app.documentReminder(w, r, projectID, id, parts[2])
					return
				}
			case "read-receipts":
				if len(parts) == 3 && store.ValidReadReceiptID(parts[2]) {
					app.documentReadReceipt(w, r, projectID, id, parts[2])
					return
				}
			case "polls":
				if len(parts) == 3 && store.ValidDocumentPollID(parts[2]) {
					app.documentPoll(w, r, projectID, id, parts[2])
					return
				}
			case "subscription", "comment-subscription", "notification-mute":
				if len(parts) == 2 {
					app.documentSubscription(w, r, projectID, id, parts[1])
					return
				}
			case "versions":
				app.documentVersions(w, r, projectID, id, parts[2:])
				return
			case "report":
				if len(parts) == 2 {
					app.reportDocument(w, r, projectID, id)
					return
				}
			case "collaborators":
				if len(parts) == 2 {
					app.documentCollaborators(w, r, projectID, id)
					return
				}
			case "editor":
				if len(parts) == 2 {
					app.nativeDocumentEditor(w, r, projectID, id)
					return
				}
			}
		}
	}
	writeError(w, http.StatusNotFound, "document route not found")
}

func nativeOfficeFileName(input, extension string) (string, bool) {
	name := strings.TrimSpace(input)
	if strings.HasSuffix(strings.ToLower(name), extension) {
		name = strings.TrimSpace(name[:len(name)-len(extension)])
	}
	if strings.Trim(name, ".") == "" || utf8.RuneCountInString(name) > 100 || strings.ContainsAny(name, "/\\:*?\"<>|") || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return "", false
	}
	return name + extension, true
}

func (app *App) createNativeDocument(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var input struct {
		Kind   string `json:"kind"`
		Name   string `json:"name"`
		Folder string `json:"folder"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "文档信息格式不正确")
		return
	}
	var format nativeDocumentFormat
	switch input.Kind {
	case "document":
		format = wordDocumentFormat
	case "spreadsheet":
		format = workbookDocumentFormat
	default:
		writeError(w, http.StatusBadRequest, "请选择文档或表格")
		return
	}
	folder, ok := documentFolder(input.Folder)
	if !ok {
		writeError(w, http.StatusBadRequest, "文档目录无效")
		return
	}
	displayFolder := folder
	folder, ok = app.resolveDocumentFolder(w, projectID, folder, user)
	if !ok || !app.documentDestination(w, projectID, folder, user) {
		return
	}
	name, ok := nativeOfficeFileName(input.Name, format.extension)
	if !ok {
		writeError(w, http.StatusBadRequest, "请输入有效的文件名（最多 100 个字）")
		return
	}
	body, err := format.blankFile()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "未能生成空白文件")
		return
	}
	staged, status, message := app.stageAttachmentBytes(name, body, projectID, projectID)
	if status != 0 {
		writeError(w, status, message)
		return
	}
	item, err := app.store.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: projectID, TargetType: "document", TargetID: projectID, DocumentPath: folder, FileName: staged.Input.FileName,
		ContentType: format.mime, StorageKey: staged.Input.StorageKey, FileSize: staged.Input.FileSize,
	}, user)
	if err != nil {
		staged.cleanup()
		writeStoreError(w, err)
		return
	}
	item.DocumentPath = displayFolder
	writeJSON(w, http.StatusCreated, map[string]any{"attachment": item})
}

type nativeEditorResponse struct {
	Kind       string            `json:"kind"`
	CanEdit    bool              `json:"can_edit"`
	CanShare   bool              `json:"can_share"`
	Revision   string            `json:"revision"`
	Attachment domain.Attachment `json:"attachment"`
	Content    json.RawMessage   `json:"content"`
}

func (app *App) nativeDocumentEditor(w http.ResponseWriter, r *http.Request, projectID, id int64) {
	file, ok := app.officeFile(w, r, projectID, id)
	if !ok {
		return
	}
	item := file.Item
	format, supported := editableFileFormat(item.FileName)
	if !supported {
		writeError(w, http.StatusUnsupportedMediaType, "在线编辑支持 DOCX 文档和 XLSX 表格")
		return
	}
	app.serveDocumentEditor(w, r, item, format, file.User, file.Access.CanEdit, file.Access.CanManage)
}

func editableFileFormat(name string) (nativeDocumentFormat, bool) {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".docx":
		return wordDocumentFormat, true
	case ".xlsx":
		return workbookDocumentFormat, true
	default:
		return nativeDocumentFormat{}, false
	}
}

func (app *App) serveDocumentEditor(w http.ResponseWriter, r *http.Request, item domain.Attachment, format nativeDocumentFormat, user domain.User, canEdit, canShare bool) {
	projectID, id := item.ProjectID, item.ID
	currentRevision := item.StorageKey
	// A direct collaborator can open a file without access to its parent folder.
	// Folder navigation comes from the filtered library, not editor metadata.
	item.DocumentPath = ""
	response := nativeEditorResponse{Kind: format.kind, CanEdit: canEdit, CanShare: canShare, Revision: currentRevision, Attachment: item}
	w.Header().Set("Cache-Control", "private, no-store")
	switch r.Method {
	case http.MethodGet:
		if r.URL.Query().Get("since_revision") == currentRevision && item.StorageKey != "" {
			writeJSON(w, http.StatusOK, map[string]any{
				"unchanged": true, "revision": item.StorageKey, "can_edit": canEdit, "can_share": canShare,
				"attachment": item, "kind": format.kind,
			})
			return
		}
		content, err := app.store.DocumentEditorContent(projectID, id, item.StorageKey)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		response.Content = content
	case http.MethodPut:
		if !canEdit {
			writeError(w, http.StatusForbidden, "没有编辑此文档的权限")
			return
		}
		var input struct {
			Revision       string               `json:"revision"`
			Content        json.RawMessage      `json:"content"`
			File           []byte               `json:"file_base64"`
			ImportedSheets []importedSheetState `json:"imported_sheets"`
		}
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "编辑内容或文件格式不正确")
			return
		}
		if input.Revision == "" {
			writeError(w, http.StatusBadRequest, "缺少文档版本")
			return
		}
		if input.Revision != currentRevision {
			writeError(w, http.StatusConflict, documentRevisionConflictMessage)
			return
		}
		if len(input.File) > maxMultipartUploadSize || len(input.Content) > 8<<20 {
			writeError(w, http.StatusRequestEntityTooLarge, "编辑内容过大，单个文件最大为 16 MB，编辑数据最大为 8 MB")
			return
		}
		content := bytes.TrimSpace(input.Content)
		if len(content) == 0 || content[0] != '{' || format.validateFile(input.File) != nil {
			writeError(w, http.StatusBadRequest, "请提交有效的编辑内容及相应格式的 Office 文件")
			return
		}
		var changes []store.SheetVersionChange
		newComment := false
		var commentEvents []store.DocumentCommentEvent
		if format.kind == "spreadsheet" {
			previous, err := app.store.DocumentEditorContent(projectID, id, item.StorageKey)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			if !canShare && !allowedSheetRangeChanges(previous, content) {
				writeError(w, http.StatusForbidden, "不能修改或解除受保护的选区")
				return
			}
			changes = sheetVersionChanges(previous, content, input.ImportedSheets)
		}
		if format.kind == "document" {
			indexed, err := indexDocumentBlocks(content)
			if err != nil {
				writeError(w, http.StatusBadRequest, "文档块内容格式不正确")
				return
			}
			content = indexed
			if comments := wordComments(content); len(comments) > 0 {
				previous, err := app.store.DocumentEditorContent(projectID, id, item.StorageKey)
				if err != nil {
					writeStoreError(w, err)
					return
				}
				content, newComment, commentEvents = prepareWordCommentSave(content, comments, wordComments(previous), user)
			}
		}
		staged, status, message := app.stageAttachmentBytes(item.FileName, input.File, projectID, id)
		if status != 0 {
			writeError(w, status, message)
			return
		}
		next := store.CreateAttachmentInput{StorageKey: staged.Input.StorageKey, ContentType: format.mime, FileSize: staged.Input.FileSize, SheetChanges: changes, NewDocumentComment: newComment, DocumentCommentEvents: commentEvents}
		if link, public := r.Context().Value(publicDocumentLinkKey{}).(store.DocumentShareLink); public {
			next.LinkToken, next.LinkPasswordHash = link.Token, link.PasswordHash
		}
		if err := app.store.SaveDocumentEditor(projectID, id, item.StorageKey, next, content, user); err != nil {
			if errors.Is(err, store.ErrVersionConflict) || errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrUnauthorized) {
				staged.cleanup()
			}
			if errors.Is(err, store.ErrVersionConflict) {
				writeError(w, http.StatusConflict, documentRevisionConflictMessage)
				return
			}
			// A lost DB response may follow a committed transaction; its immutable
			// file must stay available for downloading this revision or its history.
			writeStoreError(w, err)
			return
		}
		response.Revision = next.StorageKey
		response.Attachment.StorageKey, response.Attachment.FileSize, response.Attachment.ContentType = next.StorageKey, next.FileSize, next.ContentType
		response.Content = content
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	writeJSON(w, http.StatusOK, response)
}
